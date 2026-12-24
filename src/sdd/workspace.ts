import fs from 'node:fs';
import path from 'node:path';
import { inspectPath, writeFileAtomicSync } from '../core/links.js';
import {
  DISCIPLINES, documentsForMode, isMode, isRecord, isSpecId, isTaskId, SddError, specId, TASK_PRIORITIES, TASK_STATUSES,
  type Discipline, type Handoff, type ReviewRecord, type SddMode, type SddTask, type SpecManifest, type TaskPriority, type TaskStatus
} from './model.js';
import {
  inside, loadConfig, loadState, loadTasks, projectState, readJson, requireReady, sha256, storePath,
  STORE_GITIGNORE, STORE_LABEL, withStoreLock, writeJson
} from './store.js';

export const MAX_DOCUMENT_BYTES = 128_000;
/** Markers kept from Sentinel SDD: migrated documents and their evidence fingerprints stay valid. */
export const SUMMARY_BLOCK = /<!-- sentinel:task-summary:start -->[\s\S]*?<!-- sentinel:task-summary:end -->/;

const summaryBlock = (rows: string): string =>
  '<!-- sentinel:task-summary:start -->\n\n## Derived task status\n\n| Task | Title | Status | Blocker |\n| --- | --- | --- | --- |\n' +
  (rows || '| — | No linked tasks | — | — |') + '\n\n<!-- sentinel:task-summary:end -->';

const BODIES: Record<Discipline, string> = {
  prd: '## Problem\n\nWho is affected, and what outcome is expected.\n\n## Scope\n\n- In scope:\n- Out of scope:\n\n## Requirements\n\n- FR-001: \n\n## Acceptance criteria\n\n- AC-001: \n\n## Risks and assumptions\n\n- \n',
  trd: '## Context\n\n## Approach\n\n## Interfaces and dependencies\n\n## Security, performance, observability\n\n## Decisions\n\n- \n',
  appflow: '## Entry points\n\n## Primary flow\n\n1. \n\n## Loading, empty, error and permission states\n\n| Scenario | Expected behavior |\n| --- | --- |\n| Loading | |\n| Empty | |\n| Error | |\n',
  'ui-ux': '## Intent\n\n## Components and behavior\n\n## Responsive and accessibility requirements\n\n- Keyboard and focus:\n- Contrast and semantics:\n',
  'backend-schema': '## Data model\n\n## APIs and contracts\n\n## Authentication and authorization\n\n## Validation, migrations and integrity\n',
  tasks: '## Planning notes\n\nTask state lives in `' + STORE_LABEL + '/tasks.json`; the table below is derived from it.\n\n' + summaryBlock('') + '\n',
  tests: '## Test strategy\n\n| Requirement | Test level | Check |\n| --- | --- | --- |\n| FR-001 | unit | test |\n'
};
/** A quick change has no PRD: its requirement and acceptance criterion sit with the tests. */
const QUICK_TESTS = '## Expected result\n\n- FR-001: \n- AC-001: \n\n## Check\n\n- test\n';

const template = (document: Discipline, id: string, mode: SddMode): string =>
  `# ${document.toUpperCase()} — ${id}\n\n` + (mode === 'quick' && document === 'tests' ? QUICK_TESTS : BODIES[document]);

export function initProject(root: string, mode: SddMode): { mode: SddMode } {
  if (!isMode(mode)) throw new SddError('Use --mode quick|standard|full.');
  if (projectState(root) === 'legacy') throw new SddError('This project uses Sentinel SDD. Run "agent-commons sdd migrate" to keep its history.');
  return withStoreLock(root, () => {
    if (projectState(root) === 'ready') throw new SddError('SDD is already initialized in this project.');
    const now = new Date().toISOString();
    writeFileAtomicSync(storePath(root, '.gitignore'), STORE_GITIGNORE);
    writeJson(storePath(root, 'tasks.json'), []);
    writeJson(storePath(root, 'state.json'), { version: 1, updatedAt: now, sessions: [] });
    // Written last: its presence is what marks the project as initialized.
    writeJson(storePath(root, 'config.json'), { schemaVersion: 1, mode, createdAt: now });
    return { mode };
  });
}

export function setProjectMode(root: string, mode: SddMode): void {
  if (!isMode(mode)) throw new SddError('Use --mode quick|standard|full.');
  withStoreLock(root, () => writeJson(storePath(root, 'config.json'), { ...loadConfig(root), mode }));
}

export interface SpecSummary { id: string; mode: SddMode; createdAt: string; manifest: boolean; missing: Discipline[] }

function readManifest(root: string, id: string): SpecManifest | null {
  const file = inside(root, 'specs', id, 'sentinel.json');
  if (inspectPath(file).state === 'missing') return null;
  const value = readJson(file, 'specs/' + id + '/sentinel.json');
  if (!isRecord(value) || value['version'] !== 1 || value['id'] !== id || !isMode(value['mode'])) {
    throw new SddError('specs/' + id + '/sentinel.json is not a valid specification manifest.');
  }
  return value as unknown as SpecManifest;
}

/** Other folders under `specs/`, such as archived notes, are not specifications: a manifest or a known document is required. */
export function specFolders(root: string): string[] {
  const directory = inside(root, 'specs');
  if (inspectPath(directory).state !== 'directory') return [];
  return fs.readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory() && isSpecId(entry.name) &&
    ['sentinel.json', ...DISCIPLINES.map(name => name + '.md')].some(name => inspectPath(path.join(directory, entry.name, name)).state !== 'missing'))
    .map(entry => entry.name).sort();
}

export function listSpecs(root: string): SpecSummary[] {
  const fallback = loadConfig(root).mode;
  return specFolders(root).map(id => {
      let manifest: SpecManifest | null = null;
      try { manifest = readManifest(root, id); } catch { /* reported by the audit as a missing manifest */ }
      const mode = manifest?.mode ?? fallback;
      return {
        id, mode, createdAt: manifest?.createdAt ?? '', manifest: Boolean(manifest),
        missing: documentsForMode(mode).filter(name => inspectPath(inside(root, 'specs', id, name + '.md')).state !== 'file')
      };
    });
}
export function requireSpec(root: string, id: string): SpecSummary {
  const found = listSpecs(root).find(spec => spec.id === specId(id));
  if (!found) throw new SddError('Unknown specification: ' + id + '.');
  return found;
}

/** Creates what is missing and never overwrites a document. */
export function createSpec(root: string, id: string, requested?: SddMode): { id: string; mode: SddMode; created: string[] } {
  specId(id);
  if (requested !== undefined && !isMode(requested)) throw new SddError('Use --mode quick|standard|full.');
  requireReady(root);
  return withStoreLock(root, () => {
    const existing = readManifest(root, id);
    if (id === 'project' && !existing) throw new SddError('The name "project" is kept for tasks without a specification. Choose another ID.');
    const manifest = existing ?? { version: 1 as const, id, mode: requested ?? loadConfig(root).mode, createdAt: new Date().toISOString() };
    fs.mkdirSync(inside(root, 'specs', id), { recursive: true });
    if (!existing) writeJson(inside(root, 'specs', id, 'sentinel.json'), manifest);
    const created: string[] = [];
    for (const name of documentsForMode(manifest.mode)) {
      const file = inside(root, 'specs', id, name + '.md');
      if (inspectPath(file).state !== 'missing') continue;
      writeFileAtomicSync(file, template(name, id, manifest.mode));
      created.push(name + '.md');
    }
    return { id, mode: manifest.mode, created };
  });
}

function documentFile(root: string, id: string, name: string): string {
  const spec = requireSpec(root, id);
  if (!DISCIPLINES.includes(name as Discipline) || !documentsForMode(spec.mode).includes(name as Discipline)) {
    throw new SddError('This document is not part of a ' + spec.mode + ' specification.');
  }
  const file = inside(root, 'specs', id, name + '.md');
  if (inspectPath(file).state !== 'file') throw new SddError('This specification document is missing.');
  if (fs.statSync(file).size > MAX_DOCUMENT_BYTES) throw new SddError('Specification documents are limited to 128 KB.');
  return file;
}
export function readDocument(root: string, id: string, name: string): { content: string; sha256: string } {
  const content = fs.readFileSync(documentFile(root, id, name), 'utf8');
  return { content, sha256: sha256(content) };
}
/** Compare-and-swap save: refuses to overwrite a version the editor has not seen. */
export function saveDocument(root: string, id: string, name: string, expectedSha256: string, content: string): { sha256: string; changed: boolean } {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw new SddError('The SHA-256 of the version you opened is required.');
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) throw new SddError('Specification documents are limited to 128 KB.');
  if (!content.trim()) throw new SddError('An empty document cannot replace a specification.');
  requireReady(root);
  return withStoreLock(root, () => {
    const file = documentFile(root, id, name);
    const current = fs.readFileSync(file, 'utf8');
    if (sha256(current) !== expectedSha256) throw new SddError('The document changed since it was opened. Reload it before saving.');
    if (current === content) return { sha256: expectedSha256, changed: false };
    writeFileAtomicSync(file, content);
    return { sha256: sha256(content), changed: true };
  });
}

const cell = (value: string): string => value.replace(/\s+/g, ' ').replace(/\|/g, '\\|');
function refreshSummary(root: string, tasks: SddTask[], id: string): void {
  if (!isSpecId(id)) return;
  const file = inside(root, 'specs', id, 'tasks.md');
  if (inspectPath(file).state !== 'file') return;
  const block = summaryBlock(tasks.filter(task => task.specId === id)
    .map(task => `| ${task.id} | ${cell(task.title)} | ${task.status} | ${cell(task.blocker ?? '')} |`).join('\n'));
  const source = fs.readFileSync(file, 'utf8');
  const updated = SUMMARY_BLOCK.test(source) ? source.replace(SUMMARY_BLOCK, () => block) : source.trimEnd() + '\n\n' + block + '\n';
  if (updated !== source) writeFileAtomicSync(file, updated);
}

function text(value: unknown, label: string, max = 300): string {
  if (typeof value !== 'string' || !value.trim()) throw new SddError(label + ' is required.');
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (clean.length > max) throw new SddError(label + ' is too long.');
  return clean;
}
const list = (values: string[] | undefined, label: string): string[] => {
  const clean = [...new Set((values ?? []).filter(item => item.trim()).map(item => text(item, label)))];
  if (clean.length > 30) throw new SddError(label + ' has too many entries.');
  return clean;
};
/** Affected modules are paths inside the project; `..` or an absolute path would probe the machine. */
export const isModulePath = (value: string): boolean =>
  !/[:\0]/.test(value) && !/^[\\/]/.test(value) && !value.split(/[\\/]/).includes('..');

export interface NewTask {
  id?: string; specId: string; title: string; requirements?: string[]; acceptance?: string[];
  tests?: string[]; modules?: string[]; dependsOn?: string[]; priority?: TaskPriority;
}
export function addTask(root: string, input: NewTask): SddTask {
  const spec = requireSpec(root, input.specId);
  const title = text(input.title, 'Task title', 200);
  const quick = spec.mode === 'quick';
  const requirements = list(input.requirements, 'Requirement');
  const acceptance = list(input.acceptance, 'Acceptance criterion');
  const tests = list(input.tests, 'Expected test');
  const modules = list(input.modules, 'Affected module');
  if (!acceptance.length) throw new SddError('Add at least one acceptance criterion.');
  if (!quick && (!requirements.length || !tests.length || !modules.length)) {
    throw new SddError('Standard and full tasks need a requirement, an acceptance criterion, an expected test and an affected module.');
  }
  if (modules.some(module => !isModulePath(module))) throw new SddError('Affected modules must be relative project paths.');
  if (input.id !== undefined && !isTaskId(input.id)) throw new SddError('Use a task ID such as T-002.');
  if (input.priority !== undefined && !TASK_PRIORITIES.includes(input.priority)) throw new SddError('Use priority critical|high|medium|low.');
  return withStoreLock(root, () => {
    const tasks = loadTasks(root);
    const highest = Math.max(0, ...tasks.filter(task => isTaskId(task.id)).map(task => Number(task.id.slice(2))));
    const id = input.id ?? 'T-' + String(highest + 1).padStart(3, '0');
    if (tasks.some(task => task.id === id)) throw new SddError('Task ' + id + ' already exists.');
    const task: SddTask = {
      id, specId: spec.id, title, status: 'planned', dependsOn: list(input.dependsOn, 'Dependency'),
      requirements: requirements.length ? requirements : [title], acceptance,
      tests: tests.length ? tests : ['test'], modules: modules.length ? modules : ['.'], priority: input.priority ?? 'medium'
    };
    for (const dependency of task.dependsOn) {
      if (!tasks.some(item => item.id === dependency)) throw new SddError('A dependency does not exist.');
    }
    writeJson(storePath(root, 'tasks.json'), [...tasks, task]);
    refreshSummary(root, [...tasks, task], spec.id);
    return task;
  });
}

export interface TaskChange { status?: TaskStatus; blocker?: string; priority?: TaskPriority; dependsOn?: string[] }
/** `hasEvidence` is injected so that this module never executes anything. */
export function updateTask(root: string, id: string, change: TaskChange, hasEvidence: (task: SddTask) => boolean): SddTask {
  if (!Object.values(change).some(value => value !== undefined)) throw new SddError('Nothing to change: give a status, a priority or dependencies.');
  requireReady(root);
  return withStoreLock(root, () => {
    const tasks = loadTasks(root);
    const task = tasks.find(item => item.id === id);
    if (!task) throw new SddError('Unknown task.');
    if (change.priority !== undefined) {
      if (!TASK_PRIORITIES.includes(change.priority)) throw new SddError('Use priority critical|high|medium|low.');
      task.priority = change.priority;
    }
    if (change.dependsOn !== undefined) {
      const byId = new Map(tasks.map(item => [item.id, item]));
      const dependencies = list(change.dependsOn, 'Dependency');
      if (dependencies.some(item => !byId.has(item))) throw new SddError('A dependency does not exist.');
      const seen = new Set<string>();
      const reaches = (from: string): boolean => from === id ||
        (!seen.has(from) && Boolean(seen.add(from)) && (byId.get(from)?.dependsOn ?? []).some(reaches));
      if (dependencies.some(reaches)) throw new SddError('These dependencies would create a cycle.');
      task.dependsOn = dependencies;
    }
    if (change.status !== undefined) {
      if (!TASK_STATUSES.includes(change.status)) throw new SddError('Use status planned|in_progress|blocked|done.');
      const open = task.dependsOn.some(dependency => tasks.find(item => item.id === dependency)?.status !== 'done');
      if (open && (change.status === 'in_progress' || change.status === 'done')) throw new SddError('Task ' + id + ' has incomplete dependencies.');
      if (change.status === 'done' && task.specId !== 'project' && !hasEvidence(task)) {
        throw new SddError('Task ' + id + ' needs current verified evidence. Run its checks first.');
      }
      if (change.status === 'blocked') task.blocker = text(change.blocker, 'The blocking reason');
      else delete task.blocker;
      task.status = change.status;
    }
    writeJson(storePath(root, 'tasks.json'), tasks);
    refreshSummary(root, tasks, task.specId);
    return task;
  });
}

/** Unreadable history files are skipped here and reported by the audit. */
export function readRecords(root: string, directory: 'reviews' | 'audits' | 'validations'): Array<{ name: string; value: Record<string, unknown> | null }> {
  const folder = storePath(root, directory);
  if (inspectPath(folder).state !== 'directory') return [];
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort().reverse()
    .map(name => {
      try {
        const value = readJson(storePath(root, directory, name), name);
        return { name, value: isRecord(value) ? value : null };
      } catch { return { name, value: null }; }
    });
}
export const stamp = (iso: string): string => iso.replace(/[:.]/g, '-');

export function listReviews(root: string): ReviewRecord[] {
  return readRecords(root, 'reviews').flatMap(record =>
    record.value && typeof record.value['reviewedAt'] === 'string' && typeof record.value['specId'] === 'string' ? [record.value as unknown as ReviewRecord] : [])
    .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));
}
export function recordReview(root: string, id: string, outcome: 'proposed' | 'changes_requested' | 'human_approved', summary: string, approver?: string): ReviewRecord {
  if (!['proposed', 'changes_requested', 'human_approved'].includes(outcome)) throw new SddError('Use --outcome proposed|changes_requested.');
  requireSpec(root, id);
  const human = outcome === 'human_approved';
  const record: ReviewRecord = {
    specId: id, outcome, summary: text(summary, 'A factual summary', 2000), reviewedAt: new Date().toISOString(),
    actor: human ? 'human' : 'agent', ...(human ? { approver: text(approver, 'The approver', 120), identityVerified: false } : {})
  };
  withStoreLock(root, () => writeJson(storePath(root, 'reviews', stamp(record.reviewedAt) + '-' + id + '.json'), record));
  return record;
}

export function recordHandoff(root: string, input: Pick<Handoff, 'summary' | 'decisions' | 'remaining' | 'blockers' | 'restrictions'>, validEvidence: string[]): Handoff {
  const optional = (key: 'decisions' | 'remaining' | 'blockers' | 'restrictions') =>
    input[key]?.trim() ? { [key]: text(input[key], 'Handoff ' + key, 2000) } : {};
  const summary = text(input.summary, 'A factual handoff summary', 2000);
  requireReady(root);
  return withStoreLock(root, () => {
    const state = loadState(root);
    const entry: Handoff = {
      at: new Date().toISOString(), summary, ...optional('decisions'), ...optional('remaining'), ...optional('blockers'), ...optional('restrictions'),
      taskState: loadTasks(root).map(task => ({ id: task.id, status: task.status })), validEvidence
    };
    writeJson(storePath(root, 'state.json'), { version: 1, updatedAt: entry.at, sessions: [...state.sessions, entry] });
    return entry;
  });
}
