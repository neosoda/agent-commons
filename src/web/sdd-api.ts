import { agentBrief, inspectProject } from '../sdd/brief.js';
import { auditProject, hasCurrentEvidence, listAudits, listEvidence, taskEvidence, verifyProject } from '../sdd/evidence.js';
import { applyMigration, previewMigration } from '../sdd/migrate.js';
import { documentsForMode, isMode, SddError, type SddMode, type TaskPriority, type TaskStatus } from '../sdd/model.js';
import { addProject, listProjects, removeProject, resolveProject } from '../sdd/projects.js';
import { loadConfig, loadState, loadTasks, projectState } from '../sdd/store.js';
import { addTask, createSpec, initProject, listSpecs, readDocument, recordHandoff, recordReview, saveDocument, updateTask } from '../sdd/workspace.js';
import type { EnvironmentContext } from '../types.js';

/**
 * HTTP view of the specification module. server.ts keeps the loopback, Origin, CSRF and single-writer
 * checks. Only projects the user added are reachable; check output and evidence files stay local.
 */
function projectView(ctx: EnvironmentContext, id: string) {
  const root = resolveProject(ctx, id);
  const project = listProjects(ctx).find(item => item.id === id)!;
  const state = projectState(root);
  const inspection = inspectProject(root);
  if (state !== 'ready') return { project, state, inspection, ...(state === 'legacy' ? { migration: previewMigration(root) } : {}) };
  const evidence = listEvidence(root);
  const audit = listAudits(root)[0] ?? null;
  return {
    project, state, inspection, mode: loadConfig(root).mode,
    specs: listSpecs(root).map(spec => ({ ...spec, documents: documentsForMode(spec.mode).filter(name => !spec.missing.includes(name)) })),
    tasks: loadTasks(root).map(task => ({ ...task, verified: taskEvidence(task, evidence, null).length > 0 })),
    audit,
    evidence: evidence.slice(0, 12).map(item => ({ id: item.id.slice(0, 80), check: item.check, taskId: item.taskId ?? null, status: item.status, integrity: item.integrityState, finishedAt: item.finishedAt, durationMs: item.durationMs })),
    handoffs: loadState(root).sessions.slice(-5).reverse().map(({ at, summary, decisions, remaining, blockers }) => ({ at, summary, decisions, remaining, blockers }))
  };
}

export function readSdd(ctx: EnvironmentContext, route: string, query: URLSearchParams): unknown {
  if (route === '/api/sdd') return { projects: listProjects(ctx) };
  const id = query.get('id') ?? '';
  if (route === '/api/sdd/project') return projectView(ctx, id);
  const root = resolveProject(ctx, id);
  if (route === '/api/sdd/document') return readDocument(root, query.get('spec') ?? '', query.get('document') ?? '');
  if (route === '/api/sdd/brief') {
    return { brief: agentBrief(root, { specId: query.get('spec') || undefined, taskId: query.get('task') || undefined, agent: query.get('agent') || undefined }) };
  }
  throw new SddError('Unknown specification request.');
}

const string = (value: unknown): string => typeof value === 'string' ? value : '';
const optional = (value: unknown): string | undefined => string(value).trim() ? string(value) : undefined;
/** The form sends one entry per line. */
const lines = (value: unknown): string[] => string(value).split('\n').map(item => item.trim()).filter(Boolean);
const modeOf = (value: unknown): SddMode => {
  if (!isMode(value)) throw new SddError('Use mode quick, standard or full.');
  return value;
};

export const isSddAction = (action: unknown): action is string => typeof action === 'string' && action.startsWith('sdd-');

export async function applySddAction(ctx: EnvironmentContext, body: Record<string, unknown>): Promise<unknown> {
  const action = string(body['action']);
  if (action === 'sdd-project-add') return { project: addProject(ctx, string(body['path'])) };
  if (action === 'sdd-project-remove') return { removed: removeProject(ctx, string(body['project'])) };
  const root = resolveProject(ctx, body['project']);
  // Everything that executes code or creates a store asks for explicit approval, like the rest of the Skill Hub.
  const approved = (): void => { if (body['approved'] !== true) throw new Error('Explicit approval is required.'); };
  switch (action) {
    case 'sdd-init': approved(); return initProject(root, modeOf(body['mode']));
    case 'sdd-migrate': {
      approved();
      const { status, backup } = applyMigration(ctx, root, string(body['expectedRevision']));
      return { status, backup };
    }
    case 'sdd-spec-new': return createSpec(root, string(body['spec']), modeOf(body['mode']));
    case 'sdd-document-save': return saveDocument(root, string(body['spec']), string(body['document']), string(body['expectedSha256']), string(body['content']));
    case 'sdd-task-add': return addTask(root, {
      specId: string(body['spec']), title: string(body['title']), requirements: lines(body['requirements']), acceptance: lines(body['acceptance']),
      tests: lines(body['tests']), modules: lines(body['modules']), dependsOn: lines(body['dependsOn']), priority: optional(body['priority']) as TaskPriority | undefined
    });
    case 'sdd-task-set': return updateTask(root, string(body['task']), {
      status: optional(body['status']) as TaskStatus | undefined, blocker: optional(body['blocker']), priority: optional(body['priority']) as TaskPriority | undefined
    }, task => hasCurrentEvidence(root, task));
    case 'sdd-audit': return auditProject(root);
    case 'sdd-verify-preview': return verifyProject(root, { taskId: optional(body['task']) });
    case 'sdd-verify': {
      approved();
      const result = await verifyProject(root, { taskId: optional(body['task']), run: true });
      return { changedFiles: result.changedFiles, results: result.evidence.map(({ check, status, durationMs }) => ({ check, status, durationMs })) };
    }
    case 'sdd-review': return recordReview(root, string(body['spec']), string(body['outcome']) as 'proposed', string(body['summary']), optional(body['approver']));
    case 'sdd-handoff': {
      const valid = listEvidence(root).filter(item => item.integrityState === 'verified' && item.status === 'passed').slice(0, 20).map(item => item.id);
      return recordHandoff(root, { summary: string(body['summary']), decisions: optional(body['decisions']), remaining: optional(body['remaining']), blockers: optional(body['blockers']) }, valid);
    }
    default: throw new SddError('Unknown specification request.');
  }
}
