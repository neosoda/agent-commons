/** Specification domain: pure types, constants and validators. No I/O and no runtime (mission) import. */

export const DISCIPLINES = ['prd', 'trd', 'appflow', 'ui-ux', 'backend-schema', 'tasks', 'tests'] as const;
export type Discipline = (typeof DISCIPLINES)[number];
export const MODES = ['quick', 'standard', 'full'] as const;
export type SddMode = (typeof MODES)[number];
export const TASK_STATUSES = ['planned', 'in_progress', 'blocked', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const CHECKS = ['lint', 'typecheck', 'test', 'build', 'audit-production'] as const;
export type CheckName = (typeof CHECKS)[number];

export interface SddConfig { schemaVersion: 1; mode: SddMode; createdAt: string }
export interface SpecManifest { version: 1; id: string; mode: SddMode; createdAt: string }
export interface SddTask {
  id: string;
  /** Specification ID, or `project` for general work. Sentinel SDD also allowed a real `specs/project`. */
  specId: string;
  title: string;
  status: TaskStatus;
  dependsOn: string[];
  requirements: string[];
  acceptance: string[];
  tests: string[];
  modules: string[];
  priority?: TaskPriority;
  blocker?: string;
}
export interface Handoff {
  at: string;
  summary: string;
  decisions?: string;
  remaining?: string;
  blockers?: string;
  restrictions?: string;
  taskState?: Array<{ id: string; status: TaskStatus }>;
  validEvidence?: string[];
}
export interface SddState { version: 1; updatedAt: string; sessions: Handoff[] }
export interface ReviewRecord {
  specId: string;
  outcome: 'proposed' | 'changes_requested' | 'human_approved' | 'approved';
  summary: string;
  reviewedAt: string;
  actor?: 'agent' | 'human';
  approver?: string;
  /** Always false: a local CLI cannot authenticate who approved. */
  identityVerified?: boolean;
}
export interface AuditFinding {
  id: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  specId?: string;
  taskId?: string;
  file?: string;
}
export interface ClosureProposal {
  specId: string;
  /** Objective criteria only. It never means that a human approved the change. */
  ready: boolean;
  requiresHumanApproval: boolean;
  reasons: string[];
}
export interface AuditReport {
  version: 1;
  createdAt: string;
  specId?: string;
  findings: AuditFinding[];
  closures: ClosureProposal[];
}
/**
 * `unverifiable`: signed with a key that is absent here (another machine, or a key left out of Git).
 * `legacy`: unsigned history. Only `verified` evidence can satisfy a gate.
 */
export type IntegrityState = 'verified' | 'legacy' | 'invalid' | 'unverifiable';
export interface ValidationEvidence {
  version: 1 | 2;
  id: string;
  specId?: string;
  taskId?: string;
  requirements?: string[];
  acceptance?: string[];
  check: string;
  command: string[];
  cwd?: string;
  packageManager?: { name: string; requestedVersion?: string; resolvedVersion?: string; via: string };
  status: 'passed' | 'failed' | 'skipped' | 'blocked' | 'timed_out';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  output: string;
  exitCode?: number;
  projectFingerprint?: string;
  integrity?: { algorithm: 'hmac-sha256'; tag: string; keyId?: string };
  provenance?: string;
  integrityState?: IntegrityState;
}

/** Messages are fixed text plus validated identifiers: never absolute paths, file contents or OS errors. */
export class SddError extends Error {}

export const documentsForMode = (mode: SddMode): Discipline[] =>
  mode === 'quick' ? ['tasks', 'tests'] : mode === 'standard' ? ['prd', 'trd', 'tasks', 'tests'] : [...DISCIPLINES];

const SPEC_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
export const isSpecId = (value: unknown): value is string =>
  typeof value === 'string' && SPEC_ID.test(value) && !RESERVED.test(value);
export function specId(value: unknown): string {
  if (!isSpecId(value)) throw new SddError('Use a lowercase specification ID such as account-recovery.');
  return value;
}
export const isTaskId = (value: unknown): value is string => typeof value === 'string' && /^T-\d{3,9}$/.test(value);
export const isMode = (value: unknown): value is SddMode => MODES.includes(value as SddMode);
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

/** Validators return the first problem, or null. They are shared by daily reads and by the migration. */
export function configProblem(value: unknown): string | null {
  return isRecord(value) && value['schemaVersion'] === 1 && isMode(value['mode']) && filled(value['createdAt'])
    ? null : 'unsupported or malformed configuration';
}
export function stateProblem(value: unknown): string | null {
  return isRecord(value) && value['version'] === 1 && filled(value['updatedAt']) && Array.isArray(value['sessions']) &&
    value['sessions'].every(entry => isRecord(entry) && filled(entry['at']) && typeof entry['summary'] === 'string')
    ? null : 'expected a version 1 handoff history';
}
export function tasksProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'expected a task array';
  const ids = new Set<string>();
  for (const task of value) {
    if (!isRecord(task) || !filled(task['id']) || !filled(task['specId']) || !filled(task['title']) ||
        !TASK_STATUSES.includes(task['status'] as TaskStatus) ||
        !['dependsOn', 'requirements', 'acceptance', 'tests', 'modules'].every(key => strings(task[key]))) {
      return 'a task has missing or malformed fields';
    }
    if (task['priority'] !== undefined && !TASK_PRIORITIES.includes(task['priority'] as TaskPriority)) return 'a task has an invalid priority';
    if (ids.has(task['id'])) return 'duplicate task IDs';
    ids.add(task['id']);
  }
  return null;
}

export function recommendMode(scope: string): { mode: SddMode; reason: string } {
  const table: Record<string, { mode: SddMode; reason: string }> = {
    fix: { mode: 'quick', reason: 'An isolated fix needs a task, its acceptance criterion and a proportionate test.' },
    feature: { mode: 'standard', reason: 'A bounded feature needs requirements, a technical approach, tasks and tests.' },
    product: { mode: 'full', reason: 'A new product needs all seven documents before implementation.' }
  };
  const alias: Record<string, string> = { bug: 'fix', redesign: 'product', migration: 'product' };
  const found = table[alias[scope] ?? scope];
  if (!found) throw new SddError('Use --scope fix|feature|product|redesign|migration.');
  return found;
}

const priorityRank = (task: SddTask): number => TASK_PRIORITIES.indexOf(task.priority ?? 'medium');
/** Next planned task whose dependencies are all done; highest priority first, then lowest ID. */
export function nextTask(tasks: SddTask[], spec?: string): SddTask | undefined {
  const done = new Set(tasks.filter(task => task.status === 'done').map(task => task.id));
  return tasks.filter(task => task.status === 'planned' && (!spec || task.specId === spec) && task.dependsOn.every(id => done.has(id)))
    .sort((a, b) => priorityRank(a) - priorityRank(b) || a.id.localeCompare(b.id, 'en', { numeric: true }))[0];
}
/** Checks that a task's expected tests name; `test` when none is named. */
export function taskChecks(task: SddTask): CheckName[] {
  const found = task.tests.flatMap(item => [...item.matchAll(/\b(audit-production|lint|typecheck|test|build)\b/g)].map(match => match[1] as CheckName));
  return [...new Set(found.length ? found : ['test' as const])];
}
