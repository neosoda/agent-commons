import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { inspectPath, writeFileAtomicSync } from '../core/links.js';
import { OWN_PROCESS_GROUP, terminateProcessTree } from '../core/process-tree.js';
import { buildInvocation, resolveCommand } from '../mcp/health.js';
import { redactSecrets } from '../security/scrubber.js';
import {
  CHECKS, documentsForMode, isTaskId, SddError, taskChecks,
  type AuditFinding, type AuditReport, type CheckName, type ClosureProposal, type SddTask, type ValidationEvidence
} from './model.js';
import { inside, LEGACY_STORE, loadTasks, requireReady, sha256, storePath, withStoreLock, writeJson } from './store.js';
import { isModulePath, listReviews, listSpecs, readRecords, requireSpec, stamp, SUMMARY_BLOCK } from './workspace.js';

const MAX_OUTPUT = 8_000;
const MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const;
type Manager = (typeof MANAGERS)[number];

// ---------------------------------------------------------------- integrity

function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => JSON.stringify(key) + ':' + stable(item)).join(',') + '}';
  }
  return JSON.stringify(value);
}
/** Same construction as Sentinel SDD 0.3, so migrated evidence stays verifiable with its own key. */
export function evidenceTag(record: ValidationEvidence, key: Buffer): string {
  const { integrity: _integrity, integrityState: _state, ...content } = record;
  return crypto.createHmac('sha256', key).update(stable(content)).digest('hex');
}
/** Sentinel SDD 0.2 serialized an absent package-manager version as `undefined`. */
function earlyTag(record: ValidationEvidence, key: Buffer): string {
  const early = (value: unknown): string => Array.isArray(value) ? '[' + value.map(early).join(',') + ']'
    : value && typeof value === 'object' ? '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => JSON.stringify(name) + ':' + early(item)).join(',') + '}' : String(JSON.stringify(value));
  const { integrity: _integrity, integrityState: _state, ...content } = record;
  const manager = record.packageManager ? { ...record.packageManager, requestedVersion: record.packageManager.requestedVersion } : undefined;
  return crypto.createHmac('sha256', key).update(early({ ...content, packageManager: manager })).digest('hex');
}
const keyId = (key: Buffer): string => sha256(key).slice(0, 12);
/** Reading never creates a key: a clone without it reports `unverifiable`, not tampering. */
function readKey(root: string): Buffer | null {
  const file = storePath(root, 'integrity.key');
  if (inspectPath(file).state !== 'file') return null;
  const value = fs.readFileSync(file, 'utf8').trim();
  return /^[a-f0-9]{64}$/.test(value) ? Buffer.from(value, 'hex') : null;
}
function ensureKey(root: string): Buffer {
  return withStoreLock(root, () => {
    const existing = readKey(root);
    if (existing) return existing;
    const file = storePath(root, 'integrity.key');
    if (inspectPath(file).state !== 'missing') throw new SddError('The integrity key is unreadable. Move it aside before recording new evidence.');
    const key = crypto.randomBytes(32);
    writeFileAtomicSync(file, key.toString('hex') + '\n');
    return key;
  });
}
function integrityOf(record: ValidationEvidence, key: Buffer | null): ValidationEvidence['integrityState'] {
  if (record.version !== 2 || !record.integrity) return 'legacy';
  if (!key || (record.integrity.keyId && record.integrity.keyId !== keyId(key))) return 'unverifiable';
  const supplied = Buffer.from(String(record.integrity.tag), 'hex');
  const matches = (tag: string): boolean => supplied.length === 32 && crypto.timingSafeEqual(supplied, Buffer.from(tag, 'hex'));
  return matches(evidenceTag(record, key)) || matches(earlyTag(record, key)) ? 'verified' : 'invalid';
}
export function listEvidence(root: string): ValidationEvidence[] {
  const key = readKey(root);
  return readRecords(root, 'validations').map(({ name, value }): ValidationEvidence => {
    if (!value || typeof value['check'] !== 'string' || typeof value['finishedAt'] !== 'string') {
      return { version: 1, id: name.replace(/\.json$/, ''), check: 'unknown', command: [], status: 'blocked', startedAt: '', finishedAt: '', durationMs: 0, output: '', integrityState: 'invalid' };
    }
    const record = value as unknown as ValidationEvidence;
    return { ...record, integrityState: integrityOf(record, key) };
  }).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
}

// -------------------------------------------------------------- fingerprint

const SKIPPED = new Set(['.git', LEGACY_STORE, '.agent-commons', 'node_modules', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const git = (root: string, args: string[]) =>
  spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });

/**
 * Content identity of the project: HEAD, then every tracked or unignored file. SDD bookkeeping and the
 * derived task table are excluded. The algorithm and its prefix match Sentinel SDD 0.3 on purpose.
 */
export function projectFingerprint(root: string): string {
  const head = git(root, ['rev-parse', 'HEAD']);
  const listed = git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.']);
  const commit = head.status === 0 ? head.stdout.trim() : 'non-git';
  let names: string[] = [];
  if (head.status === 0 && listed.status === 0) {
    names = listed.stdout.split('\0').filter(name => name && !name.split(/[\\/]/).some(part => SKIPPED.has(part)));
  } else {
    const walk = (directory: string, prefix: string): void => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (SKIPPED.has(entry.name)) continue;
        if (entry.isDirectory()) walk(path.join(directory, entry.name), prefix + entry.name + '/');
        else names.push(prefix + entry.name);
      }
    };
    walk(root, '');
  }
  const hash = crypto.createHash('sha256').update('sentinel-fingerprint-v2\0' + commit + '\0');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  for (const name of [...new Set(names)].sort()) {
    hash.update(name + '\0');
    try {
      const file = path.join(root, name);
      const info = fs.lstatSync(file);
      if (info.isSymbolicLink()) hash.update('symlink\0' + fs.readlinkSync(file));
      else if (info.isFile()) {
        hash.update('file\0');
        if (/^specs\/[^/]+\/tasks\.md$/.test(name)) {
          hash.update(fs.readFileSync(file, 'utf8').replace(new RegExp(SUMMARY_BLOCK, 'g'), ''));
        } else {
          const handle = fs.openSync(file, 'r');
          try { for (let read; (read = fs.readSync(handle, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, read)); }
          finally { fs.closeSync(handle); }
        }
      } else hash.update('other\0');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new SddError('A project file could not be read while computing the project fingerprint.');
      hash.update('deleted\0');
    }
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** Verified, passed evidence that covers every expected check of the task. `fingerprint` null accepts older project states. */
export function taskEvidence(task: SddTask, evidence: ValidationEvidence[], fingerprint: string | null): ValidationEvidence[] {
  const checks = taskChecks(task);
  const matching = evidence.filter(item => item.taskId === task.id && item.specId === task.specId && item.status === 'passed' &&
    item.integrityState === 'verified' && (fingerprint === null || item.projectFingerprint === fingerprint) &&
    stable(item.requirements ?? []) === stable(task.requirements) && stable(item.acceptance ?? []) === stable(task.acceptance) &&
    checks.includes(item.check as CheckName));
  return checks.every(check => matching.some(item => item.check === check)) ? matching : [];
}
export const hasCurrentEvidence = (root: string, task: SddTask): boolean =>
  taskEvidence(task, listEvidence(root), projectFingerprint(root)).length > 0;

// -------------------------------------------------------------------- audit

export function packageInfo(root: string): { scripts: Record<string, string>; packageManager: string } {
  try {
    const file = inside(root, 'package.json');
    if (inspectPath(file).state !== 'file' || fs.statSync(file).size > 1_000_000) return { scripts: {}, packageManager: '' };
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as { scripts?: unknown; packageManager?: unknown };
    const scripts = value.scripts && typeof value.scripts === 'object'
      ? Object.fromEntries(Object.entries(value.scripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {};
    return { scripts, packageManager: typeof value.packageManager === 'string' ? value.packageManager : '' };
  } catch { return { scripts: {}, packageManager: '' }; }
}

export function listAudits(root: string): AuditReport[] {
  return readRecords(root, 'audits').flatMap(record => record.value && typeof record.value['createdAt'] === 'string' &&
    Array.isArray(record.value['findings']) && Array.isArray(record.value['closures']) ? [record.value as unknown as AuditReport] : [])
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Deterministic structure and traceability audit. Nothing is executed and no model is called.
 * A report identical to the latest one is not written again.
 */
export function auditProject(root: string, options: { specId?: string; record?: boolean } = {}): AuditReport {
  requireReady(root);
  if (options.specId) requireSpec(root, options.specId);
  const specs = listSpecs(root).filter(spec => !options.specId || spec.id === options.specId);
  const tasks = loadTasks(root);
  const evidence = listEvidence(root);
  const fingerprint = projectFingerprint(root);
  const { scripts } = packageInfo(root);
  const reviews = listReviews(root);
  const findings: AuditFinding[] = [];
  const add = (severity: AuditFinding['severity'], id: string, message: string, context: Partial<AuditFinding> = {}): void => { findings.push({ id, severity, message, ...context }); };

  for (const item of evidence.filter(entry => entry.integrityState === 'invalid')) {
    add('error', 'invalid-evidence', `Evidence ${item.id.slice(0, 80)} was altered or is unreadable.`, { specId: item.specId, taskId: item.taskId });
  }
  const unsigned = evidence.filter(item => item.integrityState === 'legacy').length;
  if (unsigned) add('info', 'legacy-evidence', `${unsigned} unsigned historical record(s) are kept but satisfy no gate.`);
  const foreign = evidence.filter(item => item.integrityState === 'unverifiable').length;
  if (foreign) add('warning', 'unverifiable-evidence', `${foreign} record(s) were signed with a key that is absent on this machine. Run the checks again to verify here.`);

  const known = new Set(listSpecs(root).map(spec => spec.id));
  for (const task of tasks) {
    const context = { taskId: task.id, ...(known.has(task.specId) || task.specId !== 'project' ? { specId: task.specId } : {}) };
    if (options.specId && task.specId !== options.specId) continue;
    if (!isTaskId(task.id)) add('error', 'invalid-task-id', 'A task ID does not follow the T-001 format.', context);
    if (task.specId !== 'project' && !known.has(task.specId)) add('error', 'unknown-spec', `Task ${task.id} refers to a specification that does not exist.`, context);
    if (task.status === 'blocked' && !task.blocker?.trim()) add('warning', 'unexplained-blocker', `Task ${task.id} is blocked without a reason.`, context);
    if (task.dependsOn.some(id => !tasks.some(item => item.id === id))) add('error', 'unknown-dependency', `Task ${task.id} depends on a task that does not exist.`, context);
    if (!task.requirements.length || !task.acceptance.length || !task.tests.length || !task.modules.length) {
      add('error', 'incomplete-task', `Task ${task.id} is missing traceability metadata.`, context);
    }
    if (task.specId === 'project') continue;
    for (const module of task.modules) {
      if (!isModulePath(module)) add('error', 'unsafe-module', `Task ${task.id} names a module outside the project.`, context);
      else if (!fs.existsSync(path.join(root, module))) add('error', 'missing-module', `Task ${task.id} refers to a missing path: ${module}.`, { ...context, file: module });
    }
    for (const check of taskChecks(task)) {
      if (check !== 'audit-production' && !scripts[check]) add('warning', 'missing-check', `Task ${task.id} expects "${check}", which package.json does not declare.`, context);
    }
    if (task.status === 'done' && !taskEvidence(task, evidence, fingerprint).length) {
      if (taskEvidence(task, evidence, null).length) add('warning', 'stale-evidence', `Evidence of completed task ${task.id} predates the current project state.`, context);
      else add('error', 'missing-evidence', `Completed task ${task.id} has no verified evidence on this machine. Run its checks again.`, context);
    }
  }
  for (const spec of specs) {
    if (!spec.manifest) add('error', 'missing-manifest', `Specification ${spec.id} has no valid manifest. "sdd spec new ${spec.id}" adds one without touching its documents.`, { specId: spec.id });
    for (const name of spec.missing) add('error', 'missing-document', `Specification ${spec.id} is missing ${name}.md.`, { specId: spec.id, file: `specs/${spec.id}/${name}.md` });
    const linked = tasks.filter(task => task.specId === spec.id);
    if (!linked.length) add('warning', 'no-tasks', `Specification ${spec.id} has no linked task.`, { specId: spec.id });
    const contents = documentsForMode(spec.mode).filter(name => !spec.missing.includes(name))
      .map(name => ({ name, source: fs.readFileSync(inside(root, 'specs', spec.id, name + '.md'), 'utf8') }));
    // The derived table repeats task titles: it cannot count as documentation of a requirement.
    const documented = contents.map(item => item.source.replace(SUMMARY_BLOCK, '')).join('\n');
    const table = contents.find(item => item.name === 'tasks')?.source.match(SUMMARY_BLOCK)?.[0];
    for (const task of linked) {
      const context = { specId: spec.id, taskId: task.id };
      for (const [kind, references] of [['requirement', task.requirements], ['acceptance', task.acceptance]] as const) {
        for (const reference of references.filter(item => /^[A-Z]{2,}-\d+$/.test(item))) {
          if (!new RegExp('\\b' + reference + '\\b').test(documented)) add('error', 'undocumented-' + kind, `Task ${task.id} refers to ${reference}, which its specification does not define.`, context);
        }
      }
      const line = table?.split('\n').find(item => item.startsWith(`| ${task.id} |`));
      if (table && !line?.includes(`| ${task.status} |`)) add('error', 'task-summary-drift', `The derived table of ${spec.id} disagrees with task ${task.id}.`, context);
    }
  }

  const closures: ClosureProposal[] = specs.map(spec => {
    const linked = tasks.filter(task => task.specId === spec.id);
    const reasons: string[] = [];
    if (!linked.length) reasons.push('No task is linked to this specification.');
    if (linked.some(task => task.status !== 'done')) reasons.push('Linked tasks are still open.');
    if (findings.some(item => item.severity === 'error' && item.specId === spec.id)) reasons.push('The audit has blocking findings.');
    if (linked.some(task => !taskEvidence(task, evidence, fingerprint).length)) reasons.push('A linked task lacks current verified evidence.');
    // The latest review wins: changes requested after an approval reopen the question.
    const approved = reviews.find(item => item.specId === spec.id)?.outcome === 'human_approved';
    return {
      specId: spec.id, ready: reasons.length === 0, requiresHumanApproval: !approved,
      reasons: [...reasons, approved ? 'A human approval is recorded; its author is not authenticated.' : 'Human approval is required.']
    };
  });
  const report: AuditReport = { version: 1, createdAt: new Date().toISOString(), ...(options.specId ? { specId: options.specId } : {}), findings, closures };
  if (options.record !== false) {
    const content = (item: AuditReport): string => stable([item.specId, item.findings, item.closures]);
    const latest = listAudits(root)[0];
    if (latest && content(latest) === content(report)) return latest;
    withStoreLock(root, () => writeJson(storePath(root, 'audits', stamp(report.createdAt) + '.json'), report));
  }
  return report;
}

// ------------------------------------------------------------- verification

interface RunResult { code: number; output: string; timedOut: boolean }
function run(command: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise(resolve => {
    let invocation: { file: string; args: string[]; verbatim: boolean };
    if (process.platform === 'win32') {
      const resolved = resolveCommand(command[0]!);
      if (!resolved) { resolve({ code: 127, output: command[0] + ' was not found on PATH.', timedOut: false }); return; }
      try { invocation = buildInvocation(resolved, command.slice(1)); }
      catch { resolve({ code: 127, output: command[0] + ' cannot be started safely from its location.', timedOut: false }); return; }
    } else invocation = { file: command[0]!, args: command.slice(1), verbatim: false };
    const child = spawn(invocation.file, invocation.args, {
      cwd, shell: false, windowsHide: true, detached: OWN_PROCESS_GROUP, windowsVerbatimArguments: invocation.verbatim,
      stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }
    });
    let output = '';
    let settled = false;
    const capture = (data: Buffer): void => { output = (output + data.toString('utf8')).slice(-200_000); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    const exited = new Promise<void>(done => { child.once('exit', () => done()); child.once('error', () => done()); });
    const finish = (code: number, note: string, timedOut: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output: output + note, timedOut });
    };
    let stopping = false;
    const timer = setTimeout(() => {
      stopping = true;
      void terminateProcessTree(child, exited).then(() => {
        child.stdout.destroy(); child.stderr.destroy();
        finish(124, `\nStopped after ${timeoutMs} ms.`, true);
      });
    }, timeoutMs);
    child.on('error', () => finish(127, '\n' + command[0] + ' could not be started.', false));
    child.on('close', code => { if (!stopping) finish(code ?? 1, '', false); });
  });
}

/** Evidence may still be shared or force-added: strip known secret formats, sensitive environment values and local paths. */
export function scrubOutput(output: string, root: string, env: NodeJS.ProcessEnv = process.env): string {
  let result = output;
  for (const [name, value] of Object.entries(env)) {
    if (value && value.length >= 8 && /key|token|secret|password|passwd|credential|auth/i.test(name)) result = result.replaceAll(value, '[REDACTED]');
  }
  for (const [place, label] of [[root, '<project>'], [os.homedir(), '~']] as const) {
    if (place.length < 4) continue;
    for (const form of new Set([place, place.replaceAll('\\', '/'), place.replaceAll('\\', '\\\\')])) result = result.replaceAll(form, label);
  }
  return redactSecrets(result);
}

function managerOf(root: string): { name: Manager; requested?: string } {
  const declared = /^([a-z]+)(?:@([^+]+))?/.exec(packageInfo(root).packageManager);
  if (declared && MANAGERS.includes(declared[1] as Manager)) return { name: declared[1] as Manager, ...(declared[2] ? { requested: declared[2] } : {}) };
  const has = (file: string): boolean => inspectPath(path.join(root, file)).state === 'file';
  return { name: has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm' };
}
/** A pinned version goes through Corepack first; otherwise the installed manager is preferred. */
async function resolveManager(root: string): Promise<{ name: Manager; requested?: string; resolved?: string; via: string; command: string[] }> {
  const manager = managerOf(root);
  const direct = { command: [manager.name], via: 'direct' };
  const corepack = { command: ['corepack', manager.name], via: 'corepack' };
  const candidates = manager.name === 'bun' ? [direct] : manager.requested ? [corepack, direct] : manager.name === 'npm' ? [direct] : [direct, corepack];
  for (const candidate of candidates) {
    const probe = await run([...candidate.command, '--version'], root, 60_000);
    if (probe.code === 0) return { ...manager, ...candidate, resolved: probe.output.trim().split(/\s+/).at(-1) };
  }
  return { ...manager, command: [], via: 'unavailable' };
}

export interface VerifyOptions { specId?: string; taskId?: string; checks?: string[]; run?: boolean }
export interface VerifyResult { planned: CheckName[]; commands: string[]; evidence: ValidationEvidence[]; changedFiles: boolean }

/** Preview by default. `run: true` is the explicit permission to execute the project's own scripts. */
export async function verifyProject(root: string, options: VerifyOptions): Promise<VerifyResult> {
  const task = options.taskId ? loadTasks(root).find(item => item.id === options.taskId) : undefined;
  requireReady(root);
  if (options.taskId && !task) throw new SddError('Unknown task.');
  if (options.specId) requireSpec(root, options.specId);
  if (task && options.specId && task.specId !== options.specId) throw new SddError('This task belongs to another specification.');
  const { scripts } = packageInfo(root);
  const requested = options.checks?.length ? options.checks : task ? taskChecks(task) : CHECKS.filter(check => scripts[check]);
  if (requested.some(check => !CHECKS.includes(check as CheckName))) throw new SddError('Use checks lint, typecheck, test, build or audit-production.');
  const planned = [...new Set(requested)] as CheckName[];
  if (task && planned.some(check => !taskChecks(task).includes(check))) throw new SddError('Task ' + task.id + ' does not expect this check.');
  const args = (check: CheckName): string[] => check === 'audit-production' ? ['audit', '--omit=dev', '--json'] : ['run', check];
  const manager = managerOf(root).name;
  const commands = planned.map(check => [manager, ...args(check)].join(' '));
  if (!options.run) return { planned, commands, evidence: [], changedFiles: false };

  const key = ensureKey(root);
  const runtime = await resolveManager(root);
  const evidence: ValidationEvidence[] = [];
  let changedFiles = false;
  for (const check of planned) {
    const fingerprint = projectFingerprint(root);
    const started = new Date();
    let result: RunResult;
    let status: ValidationEvidence['status'];
    if (check !== 'audit-production' && !scripts[check]) {
      result = { code: 0, output: `package.json declares no "${check}" script.`, timedOut: false };
      status = 'skipped';
    } else if (!runtime.command.length) {
      result = { code: 127, output: runtime.name + ' is not available on PATH.', timedOut: false };
      status = 'blocked';
    } else {
      result = await run([...runtime.command, ...args(check)], root, 300_000);
      status = result.timedOut ? 'timed_out' : result.code === 0 ? 'passed' : 'failed';
    }
    const finished = new Date();
    changedFiles = projectFingerprint(root) !== fingerprint || changedFiles;
    const record: ValidationEvidence = {
      version: 2, id: stamp(finished.toISOString()) + '-' + check, specId: options.specId ?? task?.specId, taskId: task?.id,
      requirements: task?.requirements, acceptance: task?.acceptance, check, command: [...runtime.command, ...args(check)], cwd: '.',
      packageManager: { name: runtime.name, requestedVersion: runtime.requested, resolvedVersion: runtime.resolved, via: runtime.via },
      status, startedAt: started.toISOString(), finishedAt: finished.toISOString(), durationMs: finished.getTime() - started.getTime(),
      exitCode: result.code, output: scrubOutput(result.output, root).slice(-MAX_OUTPUT), projectFingerprint: fingerprint, provenance: 'agent-commons'
    };
    record.integrity = { algorithm: 'hmac-sha256', tag: evidenceTag(record, key), keyId: keyId(key) };
    withStoreLock(root, () => writeJson(storePath(root, 'validations', record.id + '.json'), record));
    evidence.push({ ...record, integrityState: 'verified' });
  }
  return { planned, commands, evidence, changedFiles };
}
