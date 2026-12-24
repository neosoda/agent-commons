import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inspectPath, writeFileAtomicSync } from '../core/links.js';
import {
  configProblem, SddError, stateProblem, tasksProblem,
  type SddConfig, type SddState, type SddTask
} from './model.js';

/** Project-relative locations. `specs/` stays the only home of specification documents. */
export const STORE = ['.agent-commons', 'sdd'] as const;
export const LEGACY_STORE = '.sentinel-sdd';
export const STORE_LABEL = STORE.join('/');
/** Key, evidence, audits and logs stay on this machine: raw outputs prove nothing without the key. */
export const STORE_GITIGNORE = ['integrity.key', 'audits/', 'validations/', 'logs/', '*.log', '.lock', '*.tmp-*', ''].join('\n');
const MAX_JSON = 8 * 1024 * 1024;

export const sha256 = (data: string | Buffer): string => crypto.createHash('sha256').update(data).digest('hex');

/** Resolves an existing physical directory; linked project roots are refused, OS aliases such as /tmp are not. */
export function projectRoot(input: string): string {
  const selected = path.resolve(input);
  if (input.includes('\0') || inspectPath(selected).state !== 'directory') {
    throw new SddError('Choose an existing physical project directory.');
  }
  return fs.realpathSync(selected);
}

/** Joins validated segments under the project and refuses any symlink or junction on the way. */
export function inside(root: string, ...segments: string[]): string {
  let current = root;
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || /[\\/:\0]/.test(segment)) throw new SddError('Unsafe project path.');
    current = path.join(current, segment);
    if (inspectPath(current).state === 'link') throw new SddError('Linked files and directories are refused in specification storage.');
  }
  return current;
}
export const storePath = (root: string, ...segments: string[]): string => inside(root, ...STORE, ...segments);

export type ProjectState = 'ready' | 'legacy' | 'uninitialized';
export function projectState(root: string): ProjectState {
  if (inspectPath(storePath(root, 'config.json')).state === 'file') return 'ready';
  return inspectPath(inside(root, LEGACY_STORE, 'config.json')).state === 'file' ? 'legacy' : 'uninitialized';
}
export function requireReady(root: string): void {
  const state = projectState(root);
  if (state === 'legacy') throw new SddError('This project still uses Sentinel SDD. Run "agent-commons sdd migrate" first.');
  if (state !== 'ready') throw new SddError('SDD is not initialized in this project. Run "agent-commons sdd init" first.');
}

export function readJson(file: string, label: string): unknown {
  if (inspectPath(file).state !== 'file') throw new SddError(label + ' is missing or is not a regular file.');
  if (fs.statSync(file).size > MAX_JSON) throw new SddError(label + ' exceeds the size limit.');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown; }
  catch { throw new SddError(label + ' is not valid JSON.'); }
}
export function writeJson(file: string, value: unknown): void {
  writeFileAtomicSync(file, JSON.stringify(value, null, 2) + '\n');
}
function load<T>(root: string, name: string, problem: (value: unknown) => string | null): T {
  requireReady(root);
  const value = readJson(storePath(root, name), name);
  const issue = problem(value);
  if (issue) throw new SddError(name + ': ' + issue + '.');
  return value as T;
}
export const loadConfig = (root: string): SddConfig => load(root, 'config.json', configProblem);
export const loadTasks = (root: string): SddTask[] => load(root, 'tasks.json', tasksProblem);
export const loadState = (root: string): SddState => load(root, 'state.json', stateProblem);

const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
function ownerIsDead(lock: string): boolean {
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs < 1500) return false;
    const pid = Number(fs.readFileSync(lock, 'utf8').trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
  } catch { return false; }
}
/**
 * One interprocess lock per project: every read-modify-write of the store and of a specification
 * document runs inside it. Only the lock of a dead process is reclaimed, never a live one.
 */
export function withStoreLock<T>(root: string, action: () => T): T {
  const directory = storePath(root);
  if (inspectPath(directory).state === 'missing') fs.mkdirSync(directory, { recursive: true });
  const lock = storePath(root, '.lock');
  let handle: number | undefined;
  for (let attempt = 0; handle === undefined; attempt += 1) {
    try { handle = fs.openSync(lock, 'wx', 0o600); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows reports EPERM/EACCES while a deleted lock is still being released.
      if (code !== 'EEXIST' && !(process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES'))) throw error;
      if (attempt >= 75) throw new SddError('Another process is writing to this SDD project. Try again.');
      if (ownerIsDead(lock)) fs.rmSync(lock, { force: true });
      pause(40);
    }
  }
  try {
    fs.writeSync(handle, String(process.pid));
    return action();
  } finally {
    fs.closeSync(handle);
    fs.rmSync(lock, { force: true });
  }
}
