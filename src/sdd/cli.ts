import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { createEnvironmentContext } from '../core/context.js';
import { discoverCentralSkills } from '../sync/skills.js';
import { redactSecrets } from '../security/scrubber.js';
import { agentBrief, inspectProject } from './brief.js';
import { auditProject, hasCurrentEvidence, listAudits, listEvidence, verifyProject } from './evidence.js';
import { applyMigration, backupSddData, legacyLeftovers, previewMigration, type MigrationPlan } from './migrate.js';
import { documentsForMode, isMode, nextTask, recommendMode, SddError, type SddMode, type TaskPriority, type TaskStatus } from './model.js';
import { addProject, importLegacyProjects, legacyProjects, listProjects, removeProject } from './projects.js';
import { loadConfig, loadState, loadTasks, projectRoot, projectState } from './store.js';
import {
  addTask, createSpec, initProject, listSpecs, MAX_DOCUMENT_BYTES, readDocument, recordHandoff, recordReview,
  requireSpec, saveDocument, setProjectMode, updateTask
} from './workspace.js';

export const SDD_SKILL_ID = 'spec-driven-development';

export const SDD_HELP = `
Usage: agent-commons sdd <command> [options]

Optional, local Spec-Driven Development for one project. Documents live in specs/,
task state, handoffs and evidence in .agent-commons/sdd/. No network, no model call.

START
  recommend --scope <fix|feature|product|redesign|migration>
  init [--mode quick|standard|full]      Initialize this project (default: standard)
  mode <quick|standard|full>             Default mode of future specifications
  migrate [--yes]                        Preview, then import a Sentinel SDD project
  status                                 Progress, last audit and evidence

SPECIFICATIONS
  spec list | spec new <id> [--mode <mode>]
  spec show <id> [document]              Print a document and its SHA-256
  spec save <id> <document> --expected-sha256 <hash> < file.md

TASKS
  task list [--spec <id>] | task next [--spec <id>]
  task add --spec <id> --title <text> --acceptance <text> [--requirement <id>]
           [--test <check>] [--module <path>] [--depends-on <id>] [--priority <level>] [--id T-002]
  task set <id> [--status planned|in_progress|blocked|done] [--blocker <reason>]
           [--priority critical|high|medium|low] [--depends-on <id> | --no-depends]

EVIDENCE
  audit [--spec <id>] [--dry-run]        Structure and traceability; --dry-run records nothing
  verify [--task <id>] [--spec <id>] [--check <name>]   Preview only
  verify ... --run                       Execute package.json scripts and record evidence
  review <spec> --outcome proposed|changes_requested --summary <text>
  approve <spec> --approver <name> --summary <text>     Unauthenticated assertion

ASSISTANTS
  inspect                                Read-only project overview
  brief [--task <id>] [--spec <id>] [--agent <agent-id>]
  handoff --summary <text> [--decisions|--remaining|--blockers|--restrictions <text>]

MAINTENANCE
  projects [list|add <dir>|remove <dir>|import [--yes]]   Projects shown in the Skill Hub
  backup                                 Verified copy under ~/.agents/backups/sdd/
  doctor                                 Shared skill and Sentinel SDD leftovers (read-only)

Options: --project <dir> (default: current directory), --json, --home <path>
Repeat --requirement, --acceptance, --test, --module, --depends-on and --check as needed.
`.trim();

const OPTIONS = {
  help: { type: 'boolean', short: 'h' }, home: { type: 'string' }, project: { type: 'string' }, json: { type: 'boolean' }, yes: { type: 'boolean' },
  'dry-run': { type: 'boolean' }, run: { type: 'boolean' }, mode: { type: 'string' }, scope: { type: 'string' }, spec: { type: 'string' },
  id: { type: 'string' }, title: { type: 'string' }, requirement: { type: 'string', multiple: true }, acceptance: { type: 'string', multiple: true },
  test: { type: 'string', multiple: true }, module: { type: 'string', multiple: true }, 'depends-on': { type: 'string', multiple: true },
  'no-depends': { type: 'boolean' }, priority: { type: 'string' }, status: { type: 'string' }, blocker: { type: 'string' }, task: { type: 'string' },
  check: { type: 'string', multiple: true }, 'expected-sha256': { type: 'string' }, outcome: { type: 'string' }, approver: { type: 'string' },
  agent: { type: 'string' }, summary: { type: 'string' }, decisions: { type: 'string' }, remaining: { type: 'string' }, blockers: { type: 'string' },
  restrictions: { type: 'string' }
} as const;
const COMMON = ['help', 'home', 'project', 'json'];
/** An option that a command would ignore is an error, not a silent surprise. */
const ALLOWED: Record<string, string[]> = {
  recommend: ['scope'], init: ['mode'], mode: [], migrate: ['yes', 'dry-run'], status: [], 'spec list': [], 'spec new': ['mode'], 'spec show': [],
  'spec save': ['expected-sha256'], 'task list': ['spec'], 'task next': ['spec'],
  'task add': ['id', 'spec', 'title', 'requirement', 'acceptance', 'test', 'module', 'depends-on', 'priority'],
  'task set': ['status', 'blocker', 'priority', 'depends-on', 'no-depends'], audit: ['spec', 'dry-run'], verify: ['spec', 'task', 'check', 'run'],
  review: ['outcome', 'summary'], approve: ['approver', 'summary'], inspect: [], brief: ['spec', 'task', 'agent'],
  handoff: ['summary', 'decisions', 'remaining', 'blockers', 'restrictions'], projects: ['yes'], backup: [], doctor: []
};

/** `FR-001,FR-002` is a list of identifiers; free text keeps its commas. */
const items = (values: string[] | undefined): string[] | undefined => values?.flatMap(value => {
  const parts = value.split(',').map(part => part.trim());
  return parts.length > 1 && parts.every(part => /^[\w./-]+$/.test(part)) ? parts : [value];
});
const asMode = (value: string | undefined): SddMode | undefined => {
  if (value !== undefined && !isMode(value)) throw new SddError('Use mode quick, standard or full.');
  return value;
};
async function stdin(): Promise<string> {
  if (process.stdin.isTTY) throw new SddError('Provide the Markdown document on standard input.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const data = Buffer.from(chunk as Uint8Array);
    size += data.length;
    if (size > MAX_DOCUMENT_BYTES) throw new SddError('Specification documents are limited to 128 KB.');
    chunks.push(data);
  }
  return Buffer.concat(chunks).toString('utf8');
}
const describeMigration = (plan: MigrationPlan & { backup?: string }): string[] => [
  plan.message,
  ...(plan.sourceVersion ? [`Source: Sentinel SDD ${plan.sourceVersion}, mode ${plan.mode}`,
    `Data: ${plan.counts.tasks} task(s), ${plan.counts.handoffs} handoff(s), ${plan.counts.validations} validation(s), ${plan.counts.audits} audit(s), ${plan.counts.reviews} review(s)`,
    `Unchanged in place: specs/ (${plan.counts.specs} specification(s))`] : []),
  ...(plan.leftOut.length ? ['Not carried over: ' + plan.leftOut.join(', ')] : []),
  ...plan.notes.map(note => 'Note: ' + note),
  ...(plan.backup ? ['Backup: ' + plan.backup + ' (in ~/.agents/backups/sdd/)'] : [])
];

export async function runSddCli(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, strict: true, allowPositionals: true, options: OPTIONS });
  const [first, second, ...others] = positionals;
  if (values.help || !first || first === 'help') { console.log(SDD_HELP); return first || values.help ? 0 : 1; }
  const grouped = first === 'spec' || first === 'task';
  const command = grouped ? `${first} ${second ?? 'list'}` : first;
  const rest = grouped ? others : positionals.slice(1);
  const allowed = ALLOWED[command];
  if (!allowed) throw new SddError(`Unknown command: sdd ${redactSecrets(command)}. See "agent-commons sdd --help".`);
  const unknown = Object.keys(values).find(key => !COMMON.includes(key) && !allowed.includes(key));
  if (unknown) throw new SddError(`"sdd ${command}" does not accept --${unknown}.`);
  const arity: Record<string, number> = { mode: 1, 'spec new': 1, 'spec show': 2, 'spec save': 2, 'task set': 1, review: 1, approve: 1, projects: 2 };
  if (rest.length > (arity[command] ?? 0)) throw new SddError(`Too many arguments for "sdd ${command}".`);

  const out = (value: unknown, lines: string[]): void => { console.log(values.json ? JSON.stringify(value, null, 2) : lines.join('\n')); };
  const ctx = createEnvironmentContext({ homeDir: values.home });

  if (command === 'recommend') {
    const advice = recommendMode(values.scope ?? 'feature');
    out(advice, [`Recommended mode: ${advice.mode}`, advice.reason]);
    return 0;
  }
  if (command === 'projects') {
    const [action = 'list', target] = rest;
    if ((action === 'add' || action === 'remove') && target) {
      if (action === 'add') addProject(ctx, projectRoot(target));
      else if (!removeProject(ctx, fs.existsSync(target) ? projectRoot(target) : target)) throw new SddError('This project is not in the list.');
    } else if (action === 'import') {
      const plan = legacyProjects(ctx);
      if (values.yes) importLegacyProjects(ctx);
      out({ applied: Boolean(values.yes), ...plan }, [...plan.usable.map(item => (values.yes ? 'Added ' : 'Would add ') + item),
        `${plan.usable.length} project(s) to import, ${plan.ignored} unavailable.` + (values.yes || !plan.usable.length ? '' : ' Pass --yes to apply.')]);
      return 0;
    } else if (action !== 'list') throw new SddError('Use projects list, add <dir>, remove <dir> or import.');
    const projects = listProjects(ctx);
    out(projects, projects.length ? projects.map(item => `${item.state.padEnd(13)} ${item.path}`) : ['No project is listed in the Skill Hub.']);
    return 0;
  }
  if (command === 'doctor') {
    const skill = discoverCentralSkills(ctx).some(item => item.name === SDD_SKILL_ID);
    const leftovers = legacyLeftovers(ctx);
    out({ sharedSkill: skill, leftovers }, [
      skill ? `OK   Shared skill "${SDD_SKILL_ID}" is installed.` : `INFO Shared skill "${SDD_SKILL_ID}" is not installed: agent-commons catalog install ${SDD_SKILL_ID} --yes`,
      ...(leftovers.length ? ['INFO Sentinel SDD leftovers, removable once every project is migrated:', ...leftovers.map(item => '     ' + item)] : ['OK   No Sentinel SDD leftover was found.'])
    ]);
    return 0;
  }

  const root = projectRoot(values.project ?? process.cwd());
  switch (command) {
    case 'init': {
      const { mode } = initProject(root, asMode(values.mode) ?? 'standard');
      out({ initialized: true, mode }, [`Initialized SDD in ${mode} mode.`, 'Next: agent-commons sdd spec new <id>']);
      return 0;
    }
    case 'mode': {
      const mode = asMode(rest[0]);
      if (mode) setProjectMode(root, mode);
      out({ mode: loadConfig(root).mode }, [`Default mode: ${loadConfig(root).mode}`]);
      return 0;
    }
    case 'migrate': {
      const preview = previewMigration(root);
      const apply = values.yes && !values['dry-run'] && preview.status === 'ready';
      const plan = apply ? applyMigration(ctx, root, preview.revision) : preview;
      out({ applied: Boolean(apply), ...plan }, [...describeMigration(plan), ...(plan.status === 'ready' ? ['Preview only. Pass --yes to back up and migrate.'] : [])]);
      return plan.status === 'diverged' ? 1 : 0;
    }
    case 'status': {
      const state = projectState(root);
      if (state !== 'ready') {
        out({ state }, [state === 'legacy' ? 'Sentinel SDD project. Preview its import with: agent-commons sdd migrate' : 'SDD is not initialized here. It is optional: agent-commons sdd init']);
        return 0;
      }
      const { taskCounts } = inspectProject(root);
      const total = Object.values(taskCounts).reduce((sum, count) => sum + count, 0);
      const audit = listAudits(root)[0];
      const evidence = listEvidence(root)[0];
      const last = loadState(root).sessions.at(-1);
      const next = nextTask(loadTasks(root));
      const report = { state, mode: loadConfig(root).mode, specs: listSpecs(root).length, tasks: { total, ...taskCounts }, next: next ?? null,
        lastAudit: audit ? { at: audit.createdAt, errors: audit.findings.filter(item => item.severity === 'error').length, warnings: audit.findings.filter(item => item.severity === 'warning').length } : null,
        lastEvidence: evidence ? { at: evidence.finishedAt, check: evidence.check, status: evidence.status, integrity: evidence.integrityState } : null,
        lastHandoff: last ? { at: last.at, summary: last.summary } : null };
      out(report, [`Mode      : ${report.mode}`, `Specs     : ${report.specs}`,
        `Tasks     : ${taskCounts.done}/${total} done, ${taskCounts.in_progress} in progress, ${taskCounts.blocked} blocked`,
        `Next      : ${next ? `${next.id} [${next.priority ?? 'medium'}] ${next.title}` : 'no unblocked planned task'}`,
        `Audit     : ${report.lastAudit ? `${report.lastAudit.errors} error(s), ${report.lastAudit.warnings} warning(s), ${report.lastAudit.at}` : 'not run'}`,
        `Evidence  : ${evidence ? `${evidence.check} ${evidence.status} (${evidence.integrityState}), ${evidence.finishedAt}` : 'none'}`,
        `Handoff   : ${last ? last.summary : 'none'}`]);
      return 0;
    }
    case 'spec list': {
      loadConfig(root);
      const specs = listSpecs(root);
      out(specs, specs.length ? specs.map(spec => `${spec.id.padEnd(28)} ${spec.mode.padEnd(9)}${spec.missing.length ? ' missing: ' + spec.missing.join(', ') : ''}`) : ['No specification yet.']);
      return 0;
    }
    case 'spec new': {
      const spec = createSpec(root, rest[0] ?? '', asMode(values.mode));
      out(spec, [spec.created.length ? `Created specs/${spec.id}/ (${spec.mode}): ${spec.created.join(', ')}` : `specs/${spec.id}/ is complete. Nothing was overwritten.`]);
      return 0;
    }
    case 'spec show': {
      const spec = requireSpec(root, rest[0] ?? '');
      if (!rest[1]) {
        const documents = documentsForMode(spec.mode).map(name => ({ name, present: !spec.missing.includes(name) }));
        out({ ...spec, documents }, [`${spec.id} (${spec.mode})`, ...documents.map(item => `  ${item.present ? ' ' : '!'} specs/${spec.id}/${item.name}.md`)]);
      } else {
        const document = readDocument(root, spec.id, rest[1]);
        if (values.json) console.log(JSON.stringify(document, null, 2));
        else { process.stdout.write(document.content); console.error('sha256: ' + document.sha256); }
      }
      return 0;
    }
    case 'spec save': {
      const result = saveDocument(root, rest[0] ?? '', rest[1] ?? '', values['expected-sha256'] ?? '', await stdin());
      out(result, [(result.changed ? 'Saved' : 'Unchanged') + '. sha256: ' + result.sha256]);
      return 0;
    }
    case 'task list': case 'task next': {
      const spec = values.spec === undefined || values.spec === 'project' ? values.spec : requireSpec(root, values.spec).id;
      const tasks = loadTasks(root).filter(task => !spec || task.specId === spec);
      if (command === 'task next') {
        const next = nextTask(loadTasks(root), spec);
        out(next ?? null, [next ? `${next.id} [${next.priority ?? 'medium'}] ${next.title}` : 'No unblocked planned task.']);
      } else out(tasks, tasks.length ? tasks.map(task => `${task.id} ${task.status.padEnd(11)} ${(task.priority ?? 'medium').padEnd(8)} ${task.specId}: ${task.title}${task.blocker ? ' (blocked: ' + task.blocker + ')' : ''}`) : ['No task.']);
      return 0;
    }
    case 'task add': {
      const task = addTask(root, { ...(values.id ? { id: values.id } : {}), specId: values.spec ?? '', title: values.title ?? '',
        requirements: items(values.requirement), acceptance: items(values.acceptance), tests: items(values.test), modules: items(values.module),
        dependsOn: items(values['depends-on']), ...(values.priority ? { priority: values.priority as TaskPriority } : {}) });
      out(task, [`Added ${task.id}: ${task.title}`]);
      return 0;
    }
    case 'task set': {
      const task = updateTask(root, rest[0] ?? '', {
        status: values.status as TaskStatus | undefined, blocker: values.blocker, priority: values.priority as TaskPriority | undefined,
        dependsOn: values['no-depends'] ? [] : items(values['depends-on'])
      }, item => hasCurrentEvidence(root, item));
      out(task, [`${task.id}: ${task.status}, ${task.priority ?? 'medium'}${task.dependsOn.length ? ', depends on ' + task.dependsOn.join(', ') : ''}`]);
      return 0;
    }
    case 'audit': {
      const report = auditProject(root, { ...(values.spec ? { specId: values.spec } : {}), record: !values['dry-run'] });
      const count = (severity: string): number => report.findings.filter(item => item.severity === severity).length;
      out(report, [...report.findings.map(item => `${item.severity.toUpperCase().padEnd(7)} ${item.message}`),
        ...report.closures.map(item => `${item.ready ? 'READY  ' : 'OPEN   '} ${item.specId}: ${item.reasons.join(' ')}`),
        `${count('error')} error(s), ${count('warning')} warning(s).`]);
      return count('error') ? 1 : 0;
    }
    case 'verify': {
      const result = await verifyProject(root, { specId: values.spec, taskId: values.task, checks: items(values.check), run: values.run });
      if (!values.run) out(result, [...result.commands.map(item => 'Would run: ' + item), result.planned.length ? 'Preview only. Pass --run to execute these project scripts.' : 'No supported package.json script was found.']);
      else out(result, [...result.evidence.map(item => `${item.status.toUpperCase().padEnd(9)} ${item.check} (${item.durationMs} ms) ${item.id}`),
        ...(result.changedFiles ? ['Note: a check changed project files, so this evidence is already outdated. Ignore or commit its output, then run it again.'] : [])]);
      return result.evidence.some(item => !['passed', 'skipped'].includes(item.status)) ? 1 : 0;
    }
    case 'review': case 'approve': {
      if (command === 'review' && values.outcome !== 'proposed' && values.outcome !== 'changes_requested') throw new SddError('Use --outcome proposed|changes_requested.');
      const record = recordReview(root, rest[0] ?? '', command === 'approve' ? 'human_approved' : values.outcome as 'proposed', values.summary ?? '', values.approver);
      out(record, [command === 'approve' ? `Recorded an approval assertion for ${record.specId}. The approver is not authenticated.` : `Recorded review: ${record.outcome}.`]);
      return 0;
    }
    case 'inspect': {
      const report = inspectProject(root);
      out(report, [`Stack  : ${report.stack.join(', ') || 'unknown'}`, `Checks : ${report.checks.join(', ') || 'none'}`,
        ...report.suggestions.map(item => `[${item.priority}] ${item.title} — ${item.reason}`)]);
      return 0;
    }
    case 'brief': {
      const brief = agentBrief(root, { specId: values.spec, taskId: values.task, agent: values.agent });
      if (values.json) console.log(JSON.stringify({ brief }, null, 2)); else process.stdout.write(brief);
      return 0;
    }
    case 'handoff': {
      const valid = listEvidence(root).filter(item => item.integrityState === 'verified' && item.status === 'passed').slice(0, 20).map(item => item.id);
      const entry = recordHandoff(root, { summary: values.summary ?? '', decisions: values.decisions, remaining: values.remaining, blockers: values.blockers, restrictions: values.restrictions }, valid);
      out(entry, ['Handoff saved.']);
      return 0;
    }
    default: {
      const backup = backupSddData(ctx, root);
      out(backup, [`Backup ${backup.id}: ${backup.files} file(s) verified in ${backup.directory}`]);
      return 0;
    }
  }
}
