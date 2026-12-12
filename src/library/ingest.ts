import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { redactSecrets } from '../security/scrubber.js';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SKILL_BYTES = 12 * 1024 * 1024;
export const MAX_SKILL_FILES = 400;
export const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;
const SHA_PATTERN = /^[a-f0-9]{40}$/;
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STREAM_CHUNK = 64 * 1024;
const SECRET_SCAN_CARRY = 4096;

const INGEST_SECRET_PATTERNS: RegExp[] = [
  /\b(sk-(?:proj-|ant-|live-|test-)?)[A-Za-z0-9_-]{12,}/,
  /\b(gh[pousr]_)[A-Za-z0-9_]{12,}/,
  /\b(github_pat_)[A-Za-z0-9_]{12,}/,
  /\b(AKIA)[0-9A-Z]{16}\b/,
  /\b(xox[baprs]-)[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z0-9]+)? PRIVATE KEY-----/
];

function containsIngestableSecret(input: string): boolean {
  if (!input) return false;
  return INGEST_SECRET_PATTERNS.some(re => re.test(input));
}

export const ALLOWED_LICENSES = new Map<string, RegExp>([
  ['MIT', /MIT License/i],
  ['MIT (bundled fonts: OFL-1.1)', /MIT License/i],
  ['Apache-2.0', /Apache License/i],
  ['BSD-2-Clause', /Redistribution and use in source and binary forms/i],
  ['BSD-3-Clause', /Redistribution and use in source and binary forms/i],
  ['ISC', /ISC License/i],
  ['CC0-1.0', /CC0 1\.0 Universal/i],
  ['Unlicense', /This is free and unencumbered software released into the public domain/i],
  ['0BSD', /Redistribution and use in source and binary forms/i],
  ['MPL-2.0', /Mozilla Public License, v\. 2\.0/i]
]);

export type ExceptionCode =
  | 'ENTRYPOINT_UNSUPPORTED' | 'LEGAL_LICENSE' | 'LICENSE_MISMATCH' | 'MISSING_SKILL_MD'
  | 'OVERSIZED' | 'SYMLINK_UNSUPPORTED' | 'SECRET_DETECTED' | 'INTEGRITY_MISMATCH'
  | 'NETWORK' | 'UNSAFE_PATH' | 'PROVENANCE';

export interface BundleFile { path: string; upstreamPath: string; sha: string; size: number; mode: string }
export interface BundleEntry {
  id: string; repository: string; ref: string; path: string;
  licenseEvidence: string; licensePath: string; files: BundleFile[];
}
export interface CatalogSkill {
  id: string; repository: string; path: string; ref: string;
  license: string; licenseEvidence: string; entrypoint?: string; lifecycle?: string; installPaths?: string[];
}

export interface IngestOptions {
  root?: string;
  cacheDir?: string;
  statePath?: string;
  limit?: number;
  ids?: string[];
  resume?: boolean;
  dryRun?: boolean;
  timeoutMs?: number;
  retries?: number;
  runner?: GitRunner;
  log?: (line: string) => void;
}
export interface SkillOutcome {
  id: string; status: 'ingested' | 'skipped' | 'exception' | 'failed';
  code?: string; reason?: string; files?: number; bytes?: number;
}
export interface IngestSummary { ingested: SkillOutcome[]; skipped: SkillOutcome[]; exceptions: SkillOutcome[]; failed: SkillOutcome[] }

interface StateFile {
  version: 1; updatedAt: string;
  skills: Record<string, { status: string; code?: string; reason?: string; files?: number; bytes?: number; at: string }>;
}

export function isSafeRelativePath(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && p.length < 500 &&
    !p.startsWith('/') && !p.endsWith('/') &&
    p.split('/').every(s => /^[A-Za-z0-9_. -]+$/.test(s) && s !== '.' && s !== '..' &&
      !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s) &&
      s.toLowerCase() !== '.agent-commons-source.json');
}

export class GitRunner {
  private chain: Promise<unknown> = Promise.resolve();
  private children = new Set<ChildProcess>();
  constructor(private defaultTimeoutMs: number, private defaultRetries: number) {}

  serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private killTree(child: ChildProcess): void {
    this.children.delete(child);
    try {
      child.stdout?.destroy();
      child.stderr?.destroy();
    } catch { /* ignore */ }
    try {
      if (process.platform === 'win32') {
        if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else if (child.pid) {
        process.kill(-child.pid, 'SIGKILL');
      }
    } catch { /* already exited */ }
  }

  private gitEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: 'true',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_NO_LAZY_FETCH: '1'
    };
  }

  private execOnce(args: string[], opts: { cwd?: string; timeoutMs: number }): Promise<{ code: number; stdout: Buffer; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, {
        cwd: opts.cwd,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: this.gitEnv()
      });
      this.children.add(child);
      const stdout: Buffer[] = [];
      let stdoutBytes = 0;
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.killTree(child);
          reject(new Error('git timed out after ' + opts.timeoutMs + 'ms: ' + args[0]));
        }
      }, opts.timeoutMs);
      child.stdout!.on('data', (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        if (stdoutBytes <= MAX_CAPTURE_BYTES) stdout.push(chunk);
      });
      child.stderr!.on('data', (chunk: Buffer) => {
        if (stderr.length < 4096) stderr += chunk.toString('utf8').slice(0, 4096 - stderr.length);
      });
      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.children.delete(child);
          reject(err);
        }
      });
      child.on('close', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.children.delete(child);
          resolve({ code: code ?? -1, stdout: Buffer.concat(stdout), stderr });
        }
      });
    });
  }

  async run(args: string[], opts: { cwd?: string; timeoutMs?: number; retries?: number; allowNonZero?: boolean } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
    return this.serialize(async () => {
      const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
      const retries = opts.retries ?? this.defaultRetries;
      let lastErr: unknown;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await this.execOnce(args, { cwd: opts.cwd, timeoutMs });
          if (res.code !== 0 && !opts.allowNonZero) throw new Error('git ' + args[0] + ' failed (' + res.code + '): ' + res.stderr.trim().slice(0, 500));
          return { code: res.code, stdout: res.stdout.toString('utf8'), stderr: res.stderr };
        } catch (err) {
          lastErr = err;
          if (attempt < retries) {
            const delay = 500 * 2 ** attempt + Math.floor(Math.random() * 250);
            await new Promise(r => setTimeout(r, delay));
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    });
  }

  withStream<T>(
    args: string[],
    opts: { cwd?: string; timeoutMs?: number },
    consumer: (stdout: NodeJS.ReadableStream) => Promise<T>
  ): Promise<T> {
    return this.serialize(async () => {
      const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
      const child = spawn('git', args, {
        cwd: opts.cwd,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: this.gitEnv()
      });
      this.children.add(child);
      let stderr = '';
      let timedOut = false;
      child.stderr!.on('data', (chunk: Buffer) => {
        if (stderr.length < 4096) stderr += chunk.toString('utf8').slice(0, 4096 - stderr.length);
      });
      const exitPromise = new Promise<{ code: number | null; err?: Error }>((resolve) => {
        child.once('error', (err) => { this.children.delete(child); resolve({ code: null, err }); });
        child.once('close', (code) => { this.children.delete(child); resolve({ code }); });
      });
      const timer = setTimeout(() => {
        timedOut = true;
        this.killTree(child);
      }, timeoutMs);
      try {
        if (!child.stdout) throw new Error('git ' + args[0] + ' produced no stream.');
        const value = await consumer(child.stdout);
        // Tar consumers stop at the first zero header block; drain trailing EOF blocks so child 'close' fires.
        child.stdout.resume();
        const exit = await exitPromise;
        if (timedOut) throw new Error('git timed out after ' + timeoutMs + 'ms: ' + args[0]);
        if (exit.err) throw exit.err;
        if (exit.code !== 0) {
          throw new Error('git ' + args[0] + ' exited ' + String(exit.code) + ': ' + stderr.trim().slice(0, 500));
        }
        return value;
      } catch (err) {
        this.killTree(child);
        await exitPromise;
        if (timedOut) throw new Error('git timed out after ' + timeoutMs + 'ms: ' + args[0]);
        throw err;
      } finally {
        clearTimeout(timer);
        this.children.delete(child);
      }
    });
  }

  kill(child: ChildProcess): void {
    this.killTree(child);
  }

  async dispose(): Promise<void> {
    for (const child of [...this.children]) this.killTree(child);
  }
}

interface TreeEntry { mode: string; type: string; sha: string; size: number; path: string; safe: boolean }

async function listTree(runner: GitRunner, mirror: string, ref: string, paths: string[]): Promise<TreeEntry[]> {
  const res = await runner.run(['-C', mirror, 'ls-tree', '-r', '-l', '-z', '--full-tree', ref, '--', ...paths]);
  const out: TreeEntry[] = [];
  for (const rec of res.stdout.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const meta = rec.slice(0, tab).trim().split(/\s+/);
    const p = rec.slice(tab + 1);
    const mode = meta[0] ?? '', type = meta[1] ?? '', sha = meta[2] ?? '';
    const size = Number(meta[3] ?? '0');
    if (!SHA_PATTERN.test(sha)) throw new Error('Unparsable upstream tree entry sha.');
    out.push({ mode, type, sha, size: type === 'blob' ? size : 0, path: p, safe: isSafeRelativePath(p) });
  }
  return out;
}

interface Extracted { name: string; size: number; mode: string; sha: string; kind: 'file' | 'dir' | 'symlink' }

function parseTarSize(field: Buffer): number {
  const text = field.toString('utf8').replace(/[\0 ]+$/, '').trim();
  if (!/^[0-7]+$/.test(text)) throw new Error('Invalid tar size field.');
  return parseInt(text, 8);
}

function cstr(field: Buffer): string {
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end < 0 ? field.length : end);
}

export async function extractTarStream(
  stream: NodeJS.ReadableStream, destDir: string, opts: { maxFileBytes?: number; maxTotalBytes?: number; maxFiles?: number } = {}
): Promise<Extracted[]> {
  const maxFileBytes = opts.maxFileBytes ?? MAX_FILE_BYTES;
  const maxTotalBytes = opts.maxTotalBytes ?? MAX_SKILL_BYTES;
  const maxFiles = opts.maxFiles ?? MAX_SKILL_FILES;
  const results: Extracted[] = [];
  const pendingWrites: Promise<void>[] = [];
  const it = (stream as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
  let buf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let totalBytes = 0;
  let fileCount = 0;
  let longName: string | null = null;
  let paxPath: string | null = null;
  let current: { name: string; size: number; mode: string; kind: 'file' | 'meta'; metaType: string; remaining: number; ws: fs.WriteStream | null; hash: crypto.Hash; scanBuf: Buffer; target: string | null } | null = null;

  const fill = async (n: number): Promise<void> => {
    while (buf.length < n) {
      const r = await it.next();
      if (r.done) throw new Error('Truncated tar stream.');
      buf = buf.length ? Buffer.concat([buf, r.value]) : r.value;
    }
  };

  const safeTarget = (name: string): string | null => {
    if (!isSafeRelativePath(name)) return null;
    const target = path.join(destDir, name);
    if (target !== destDir && !target.startsWith(destDir + path.sep)) return null;
    return target;
  };

  const processHeader = (header: Buffer): number => {
    let name = cstr(header.subarray(0, 100));
    const prefix = cstr(header.subarray(345, 500));
    if (prefix) name = prefix + '/' + name;
    const mode = cstr(header.subarray(100, 108)).trim() || '100644';
    const size = parseTarSize(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 0x30);
    if (type === 'L' || type === 'x' || type === 'g') {
      current = { name: '', size, mode, kind: 'meta', metaType: type, remaining: size, ws: null, hash: crypto.createHash('sha1'), scanBuf: Buffer.alloc(0), target: null };
      return size;
    }
    if (longName) { name = longName; longName = null; } else if (paxPath) { name = paxPath; paxPath = null; }
    if (type === '5') {
      const dirName = name.replace(/\/+$/, '');
      const target = safeTarget(dirName);
      if (target) fs.mkdirSync(target, { recursive: true });
      results.push({ name: dirName, size: 0, mode, sha: '', kind: 'dir' });
      return size;
    }
    if (type === '2') {
      results.push({ name, size, mode, sha: '', kind: 'symlink' });
      return size;
    }
    if (type !== '0' && type !== '\0') throw new Error('Unsupported tar entry type: ' + JSON.stringify(type));
    const target = safeTarget(name);
    if (!target) throw new Error('Unsafe tar entry path refused: ' + redactSecrets(name));
    if (fileCount >= maxFiles) throw new Error('Too many files in upstream archive.');
    if (size > maxFileBytes) throw new Error('Upstream file exceeds per-file byte cap: ' + name);
    if (totalBytes + size > maxTotalBytes) throw new Error('Upstream archive exceeds total byte cap.');
    fileCount++;
    totalBytes += size;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const ws = fs.createWriteStream(target, { mode: mode.endsWith('755') ? 0o755 : 0o644 });
    const hash = crypto.createHash('sha1');
    hash.update('blob ' + size + '\0');
    current = { name, size, mode, kind: 'file', metaType: type, remaining: size, ws, hash, scanBuf: Buffer.alloc(0), target };
    return size;
  };

  const processData = (chunk: Buffer): void => {
    const cur = current;
    if (!cur) return;
    let offset = 0;
    while (offset < chunk.length && cur.remaining > 0) {
      const n = Math.min(chunk.length - offset, cur.remaining);
      const piece = chunk.subarray(offset, offset + n);
      if (cur.kind === 'meta') {
        const merged = Buffer.concat([cur.scanBuf, piece]);
        const text = merged.toString('utf8');
        if (cur.metaType === 'L' && text.includes('\0')) longName = text.split('\0')[0] ?? null;
        if (cur.metaType === 'x' || cur.metaType === 'g') {
          const m = /(?:^|\n)\d+ path=([^\n]+)\n/.exec(text);
          if (m?.[1]) paxPath = m[1];
        }
        cur.scanBuf = merged.subarray(Math.max(0, merged.length - 1024));
      } else if (cur.ws && cur.target) {
        cur.hash.update(piece);
        cur.ws.write(piece);
        const scan = Buffer.concat([cur.scanBuf, piece]);
        if (containsIngestableSecret(scan.toString('utf8'))) throw new Error('Secret-like value detected in upstream file: ' + cur.name);
        cur.scanBuf = scan.subarray(Math.max(0, scan.length - SECRET_SCAN_CARRY));
      }
      cur.remaining -= n;
      offset += n;
    }
    if (cur.remaining === 0) {
      if (cur.kind === 'file') {
        const ws = cur.ws!;
        pendingWrites.push(new Promise<void>((resolve, reject) => {
          ws.once('error', reject);
          ws.end(() => resolve());
        }));
        results.push({ name: cur.name, size: cur.size, mode: cur.mode, sha: cur.hash.digest('hex'), kind: 'file' });
      }
      current = null;
    }
  };

  try {
    for (;;) {
      await fill(512);
      const header = buf.subarray(0, 512);
      buf = buf.subarray(512);
      if (header.every(b => b === 0)) break;
      const dataSize = processHeader(header);
      const blocks = Math.ceil(dataSize / 512) * 512;
      if (blocks > 0) {
        await fill(blocks);
        processData(buf.subarray(0, blocks));
        buf = buf.subarray(blocks);
      } else if (current) {
        processData(Buffer.alloc(0));
      }
    }
    if (current) throw new Error('Truncated tar stream.');
    await Promise.all(pendingWrites);
    // Drain trailing EOF padding so the producer (e.g. git archive) exits cleanly without SIGPIPE or close deadlock.
    while (!(await it.next()).done) { /* discard trailing zero blocks */ }
    return results;
  } catch (err) {
    const cur = current as unknown as { ws: fs.WriteStream | null } | null;
    if (cur?.ws) cur.ws.destroy();
    await Promise.allSettled(pendingWrites);
    throw err;
  }
}

function loadJson(file: string): unknown {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CAPTURE_BYTES) throw new Error('Invalid JSON file: ' + file);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadCatalog(root: string): CatalogSkill[] {
  const parsed = loadJson(path.join(root, 'catalog', 'skills.json')) as { skills?: unknown };
  if (!Array.isArray(parsed.skills)) throw new Error('catalog/skills.json is invalid.');
  const out: CatalogSkill[] = [];
  for (const raw of parsed.skills) {
    const s = raw as Record<string, unknown>;
    if (typeof s.id === 'string' && typeof s.repository === 'string' && typeof s.path === 'string' &&
        typeof s.ref === 'string' && typeof s.license === 'string' && typeof s.licenseEvidence === 'string') {
      out.push({ id: s.id, repository: s.repository, path: s.path, ref: s.ref, license: s.license,
        licenseEvidence: s.licenseEvidence, entrypoint: typeof s.entrypoint === 'string' ? s.entrypoint : undefined,
        lifecycle: typeof s.lifecycle === 'string' ? s.lifecycle : undefined,
        installPaths: Array.isArray(s.installPaths) ? s.installPaths.filter((p): p is string => typeof p === 'string') : undefined });
    }
  }
  return out;
}

function loadManifest(root: string): { schemaVersion: number; skills: BundleEntry[] } {
  const file = path.join(root, 'catalog', 'bundled-skills.json');
  const parsed = loadJson(file) as { schemaVersion?: number; skills?: BundleEntry[] };
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.skills)) throw new Error('catalog/bundled-skills.json is invalid.');
  return { schemaVersion: 1, skills: parsed.skills };
}

function writeJsonAtomic(file: string, value: unknown): void {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function loadState(statePath: string, resume: boolean): StateFile {
  if (resume && fs.existsSync(statePath)) {
    try {
      const parsed = loadJson(statePath) as StateFile;
      if (parsed.version === 1 && parsed.skills && typeof parsed.skills === 'object') return parsed;
    } catch { /* fall through to fresh state */ }
  }
  return { version: 1, updatedAt: new Date().toISOString(), skills: {} };
}

async function ensureMirror(runner: GitRunner, repoUrl: string, cacheDir: string): Promise<string> {
  fs.mkdirSync(cacheDir, { recursive: true });
  const key = repoUrl.replace(/[^A-Za-z0-9_.-]+/g, '_');
  const dir = path.join(cacheDir, key + '.git');
  if (fs.existsSync(path.join(dir, 'HEAD'))) {
    const promisor = await runner.run(
      ['-C', dir, 'config', '--get', 'remote.origin.promisor'],
      { allowNonZero: true, retries: 0 }
    );
    if (promisor.code === 0 && promisor.stdout.trim().toLowerCase() === 'true') {
      fs.rmSync(dir, { recursive: true, force: true });
    } else {
      await runner.run(['-C', dir, 'remote', 'set-url', 'origin', repoUrl], { retries: 1 });
      return dir;
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  await runner.run(['init', '--bare', '-q', dir], { retries: 0 });
  await runner.run(['-C', dir, 'remote', 'add', 'origin', repoUrl], { retries: 0 });
  return dir;
}

async function ensureCommit(runner: GitRunner, mirror: string, ref: string): Promise<void> {
  const probe = await runner.run(['-C', mirror, 'cat-file', '-e', ref + '^{commit}'], { allowNonZero: true, retries: 0 });
  if (probe.code === 0) return;
  try {
    await runner.run(['-C', mirror, 'fetch', '--depth', '1', '--no-tags', 'origin', ref], { timeoutMs: 300000, retries: 2 });
  } catch {
    await runner.run(['-C', mirror, 'fetch', '--no-tags', 'origin', '+refs/*:refs/*'], { timeoutMs: 300000, retries: 1 });
  }
  const again = await runner.run(['-C', mirror, 'cat-file', '-e', ref + '^{commit}'], { allowNonZero: true, retries: 0 });
  if (again.code !== 0) {
    await runner.run(['-C', mirror, 'fetch', '--no-tags', 'origin', ref], { timeoutMs: 300000, retries: 1 });
  }
}

export class IngestError extends Error {
  constructor(public code: ExceptionCode, message: string) { super(message); this.name = 'IngestError'; }
}

function validateSkillMeta(skill: CatalogSkill): { allowed: RegExp; licensePath: string; prefix: string; treePaths: string[]; entryLocal: string } {
  if (!ID_PATTERN.test(skill.id)) throw new IngestError('PROVENANCE', 'Invalid skill id.');
  if (skill.entrypoint && !isSafeRelativePath(skill.entrypoint)) throw new IngestError('UNSAFE_PATH', 'Unsafe entrypoint path.');
  const allowed = ALLOWED_LICENSES.get(skill.license);
  if (!allowed) throw new IngestError('LEGAL_LICENSE', 'License not in the redistribution allowlist: ' + skill.license);
  const evidencePrefix = skill.repository + '/blob/' + skill.ref + '/';
  if (!skill.licenseEvidence.startsWith(evidencePrefix)) throw new IngestError('PROVENANCE', 'licenseEvidence does not match repository/ref.');
  const licensePath = skill.licenseEvidence.slice(evidencePrefix.length);
  if (!isSafeRelativePath(licensePath)) throw new IngestError('UNSAFE_PATH', 'Unsafe license path.');
  if (!isSafeRelativePath(skill.path) && skill.path !== '.') throw new IngestError('UNSAFE_PATH', 'Unsafe skill path.');
  if (!SHA_PATTERN.test(skill.ref)) throw new IngestError('PROVENANCE', 'Invalid ref.');
  const prefix = skill.path === '.' ? '' : skill.path + '/';
  const entryLocal = skill.entrypoint ?? 'SKILL.md';
  let treePaths: string[];
  if (skill.installPaths?.length) {
    const resolved: string[] = [];
    for (const rel of skill.installPaths) {
      if (!isSafeRelativePath(rel)) throw new IngestError('UNSAFE_PATH', 'Unsafe installPath: ' + rel);
      resolved.push(prefix + rel);
    }
    if (!resolved.includes(licensePath)) resolved.push(licensePath);
    treePaths = [...new Set(resolved)];
  } else {
    treePaths = prefix && licensePath.startsWith(prefix) ? [skill.path] : [skill.path, licensePath];
  }
  return { allowed, licensePath, prefix, treePaths, entryLocal };
}

function matchesTreePath(entryPath: string, treePath: string): boolean {
  if (treePath === '.') return true;
  return entryPath === treePath || entryPath.startsWith(treePath + '/');
}

async function ingestOne(
  runner: GitRunner,
  root: string,
  skill: CatalogSkill,
  mirror: string,
  fullTree: TreeEntry[],
  dryRun: boolean
): Promise<{ entry: BundleEntry; bytes: number }> {
  const { allowed, licensePath, prefix, treePaths, entryLocal } = validateSkillMeta(skill);
  const tree = fullTree.filter(t => treePaths.some(tp => matchesTreePath(t.path, tp)));
  const blobs = tree.filter(t => t.type === 'blob');
  if (tree.some(t => !t.safe)) throw new IngestError('UNSAFE_PATH', 'Unsafe upstream path in skill tree.');
  if (tree.some(t => t.type === 'commit')) throw new IngestError('SYMLINK_UNSUPPORTED', 'Submodule entry in skill tree.');
  if (tree.some(t => t.mode === '120000')) throw new IngestError('SYMLINK_UNSUPPORTED', 'Symlink entry in skill tree.');
  if (blobs.length < 1 || blobs.length > MAX_SKILL_FILES) throw new IngestError('OVERSIZED', 'File count ' + blobs.length + ' outside 1..' + MAX_SKILL_FILES);
  const total = blobs.reduce((n, b) => n + b.size, 0);
  if (total > MAX_SKILL_BYTES) throw new IngestError('OVERSIZED', 'Total bytes ' + total + ' above cap.');
  if (blobs.some(b => b.size > MAX_FILE_BYTES)) throw new IngestError('OVERSIZED', 'A single upstream file exceeds the per-file cap.');
  const skillMd = blobs.find(b => b.path === prefix + entryLocal);
  if (!skillMd) throw new IngestError('MISSING_SKILL_MD', 'Upstream tree has no ' + entryLocal + ' at the skill path.');
  const licenseBlob = blobs.find(b => b.path === licensePath);
  if (!licenseBlob) throw new IngestError('LEGAL_LICENSE', 'License evidence file missing at pinned ref.');
  const byUpstream = new Map(blobs.map(b => [b.path, b]));

  const stagingRoot = path.join(path.dirname(mirror), '.staging');
  const staging = path.join(stagingRoot, skill.id + '-' + process.pid);
  const raw = staging + '-raw';
  fs.rmSync(staging, { recursive: true, force: true });
  fs.rmSync(raw, { recursive: true, force: true });
  fs.mkdirSync(raw, { recursive: true });
  try {
    let extracted: Extracted[];
    try {
      extracted = await runner.withStream(
        ['-C', mirror, 'archive', '--format=tar', skill.ref, '--', ...treePaths],
        { timeoutMs: 120000 },
        (stdout) => extractTarStream(stdout, raw)
      );
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('Secret-like value')) throw new IngestError('SECRET_DETECTED', msg);
      if (msg.includes('Unsafe tar entry path')) throw new IngestError('UNSAFE_PATH', msg);
      if (msg.includes('byte cap') || msg.includes('Too many files')) throw new IngestError('OVERSIZED', msg);
      throw err;
    }
    const files: BundleFile[] = [];
    for (const ex of extracted) {
      if (ex.kind === 'symlink') throw new IngestError('SYMLINK_UNSUPPORTED', 'Symlink in archive: ' + ex.name);
      if (ex.kind === 'dir') continue;
      const upstream = byUpstream.get(ex.name);
      if (!upstream) throw new IngestError('INTEGRITY_MISMATCH', 'Archived file not present in upstream tree: ' + ex.name);
      let local: string;
      if (ex.name === licensePath) local = licensePath.startsWith(prefix) ? licensePath.slice(prefix.length) : licensePath;
      else if (ex.name.startsWith(prefix)) local = ex.name.slice(prefix.length);
      else throw new IngestError('INTEGRITY_MISMATCH', 'Archived file outside skill path: ' + ex.name);
      if (!isSafeRelativePath(local)) throw new IngestError('UNSAFE_PATH', 'Unsafe local path derived: ' + ex.name);
      if (ex.sha !== upstream.sha || ex.size !== upstream.size) {
        throw new IngestError('INTEGRITY_MISMATCH', 'Blob hash mismatch for ' + ex.name);
      }
      const target = path.join(staging, local);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(raw, ex.name), target);
      fs.chmodSync(target, upstream.mode === '100755' ? 0o755 : 0o644);
      files.push({ path: local, upstreamPath: ex.name, sha: ex.sha, size: ex.size, mode: upstream.mode });
    }
    if (files.length !== blobs.length) throw new IngestError('INTEGRITY_MISMATCH', 'Archived file count differs from upstream tree.');
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const licenseLocal = licensePath.startsWith(prefix) ? licensePath.slice(prefix.length) : licensePath;
    if (!files.some(f => f.path === entryLocal) || !files.some(f => f.path === licenseLocal)) {
      throw new IngestError('MISSING_SKILL_MD', entryLocal + ' or license file missing after extraction.');
    }
    const licenseText = fs.readFileSync(path.join(staging, licenseLocal), 'utf8');
    if (!allowed.test(licenseText)) throw new IngestError('LICENSE_MISMATCH', 'License file content does not match declared license ' + skill.license);
    const entry: BundleEntry = {
      id: skill.id, repository: skill.repository, ref: skill.ref, path: skill.path,
      licenseEvidence: skill.licenseEvidence, licensePath: licenseLocal, files
    };
    if (!dryRun) {
      const dest = path.join(root, 'skills', skill.id);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.renameSync(staging, dest);
    }
    return { entry, bytes: total };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(raw, { recursive: true, force: true });
  }
}

export async function runIngest(opts: IngestOptions = {}): Promise<IngestSummary> {
  const root = opts.root ?? fileURLToPath(new URL('../../', import.meta.url));
  const cacheDir = opts.cacheDir ?? path.join(root, '.agents', 'library-ingest-cache');
  const statePath = opts.statePath ?? path.join(root, '.agents', 'library-ingest-state.json');
  const limit = opts.limit ?? Infinity;
  const log = opts.log ?? (() => undefined);
  const ownsRunner = !opts.runner;
  const runner = opts.runner ?? new GitRunner(opts.timeoutMs ?? 180000, opts.retries ?? 3);
  const summary: IngestSummary = { ingested: [], skipped: [], exceptions: [], failed: [] };
  const recordOutcome = (state: StateFile, skillId: string, outcome: SkillOutcome): void => {
    if (!opts.dryRun) {
      state.skills[skillId] = {
        status: outcome.status,
        ...(outcome.code ? { code: outcome.code } : {}),
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        ...(outcome.files !== undefined ? { files: outcome.files } : {}),
        ...(outcome.bytes !== undefined ? { bytes: outcome.bytes } : {}),
        at: new Date().toISOString()
      };
      state.updatedAt = new Date().toISOString();
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      writeJsonAtomic(statePath, state);
    }
  };
  try {
    const catalog = loadCatalog(root);
    const manifest = loadManifest(root);
    const state = loadState(statePath, opts.resume ?? false);
    const bundledIds = new Set(manifest.skills.map(s => s.id));
    const wanted = opts.ids ? new Set(opts.ids) : null;
    const ordered = catalog
      .filter(s => !wanted || wanted.has(s.id))
      .sort((a, b) => (a.repository + '@' + a.ref + '/' + a.path + '/' + a.id).localeCompare(b.repository + '@' + b.ref + '/' + b.path + '/' + b.id, 'en'));

    const candidates: CatalogSkill[] = [];
    for (const skill of ordered) {
      if (bundledIds.has(skill.id)) {
        summary.skipped.push({ id: skill.id, status: 'skipped' });
        continue;
      }
      const prior = state.skills[skill.id];
      if (opts.resume && prior?.status === 'ingested' && bundledIds.has(skill.id)) {
        summary.skipped.push({ id: skill.id, status: 'skipped' });
        continue;
      }
      if (opts.resume && !wanted && prior?.status === 'exception') {
        summary.skipped.push({ id: skill.id, status: 'skipped', code: prior.code, reason: prior.reason });
        continue;
      }
      if (candidates.length < limit) candidates.push(skill);
    }

    // Group candidates by (repository, ref) so each repo is mirrored once, each ref fetched once, and ls-tree run once per group.
    const groups = new Map<string, CatalogSkill[]>();
    for (const skill of candidates) {
      const key = skill.repository + '\0' + skill.ref;
      const list = groups.get(key) ?? [];
      list.push(skill);
      groups.set(key, list);
    }

    const mirrors = new Map<string, string>();
    for (const [, group] of groups) {
      const repo = group[0]!.repository;
      const ref = group[0]!.ref;
      const valid: Array<{ skill: CatalogSkill; treePaths: string[] }> = [];
      for (const skill of group) {
        try {
          const meta = validateSkillMeta(skill);
          valid.push({ skill, treePaths: meta.treePaths });
        } catch (err) {
          const code = err instanceof IngestError ? err.code : 'PROVENANCE';
          const reason = redactSecrets((err as Error).message).slice(0, 300);
          const outcome: SkillOutcome = { id: skill.id, status: 'exception', code, reason };
          recordOutcome(state, skill.id, outcome);
          summary.exceptions.push(outcome);
          log('skip ' + skill.id + ' [' + code + '] ' + reason);
        }
      }
      if (!valid.length) continue;

      let mirror: string;
      let fullTree: TreeEntry[];
      try {
        mirror = mirrors.get(repo) ?? '';
        if (!mirror) {
          log('mirror ' + repo);
          mirror = await ensureMirror(runner, repo, cacheDir);
          mirrors.set(repo, mirror);
        }
        log('fetch ' + repo + '@' + ref.slice(0, 8) + ' (' + valid.length + ' skills)');
        await ensureCommit(runner, mirror, ref);
        const uniquePaths = [...new Set(valid.flatMap(v => v.treePaths))];
        fullTree = uniquePaths.includes('.')
          ? await listTree(runner, mirror, ref, ['.'])
          : await listTree(runner, mirror, ref, uniquePaths);
      } catch (err) {
        const reason = redactSecrets((err as Error).message).slice(0, 300);
        for (const { skill } of valid) {
          const outcome: SkillOutcome = { id: skill.id, status: 'failed', code: 'NETWORK', reason };
          recordOutcome(state, skill.id, outcome);
          summary.failed.push(outcome);
          log('fail ' + skill.id + ' [NETWORK] ' + reason);
        }
        continue;
      }

      for (const { skill } of valid) {
        try {
          log('ingesting ' + skill.id + ' <- ' + skill.repository + '@' + skill.ref.slice(0, 8) + ':' + skill.path);
          const { entry, bytes } = await ingestOne(runner, root, skill, mirror, fullTree, opts.dryRun ?? false);
          if (!opts.dryRun) {
            manifest.skills.push(entry);
            manifest.skills.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
            writeJsonAtomic(path.join(root, 'catalog', 'bundled-skills.json'), manifest);
          }
          const outcome: SkillOutcome = { id: skill.id, status: 'ingested', files: entry.files.length, bytes };
          recordOutcome(state, skill.id, outcome);
          summary.ingested.push(outcome);
          log('ok ' + skill.id + ' (' + entry.files.length + ' files, ' + bytes + ' bytes)');
        } catch (err) {
          const code = err instanceof IngestError ? err.code : 'NETWORK';
          const reason = redactSecrets((err as Error).message).slice(0, 300);
          const outcome: SkillOutcome = { id: skill.id, status: code === 'NETWORK' ? 'failed' : 'exception', code, reason };
          recordOutcome(state, skill.id, outcome);
          (code === 'NETWORK' ? summary.failed : summary.exceptions).push(outcome);
          log('skip ' + skill.id + ' [' + code + '] ' + reason);
        }
      }
    }
    return summary;
  } finally {
    if (ownsRunner) await runner.dispose();
  }
}

function parseArgs(argv: string[]): IngestOptions & { help: boolean } {
  const opts: IngestOptions & { help: boolean } = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error('Missing value for ' + a);
      return v;
    };
    if (a === '--limit') opts.limit = Number(next());
    else if (a === '--ids') opts.ids = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--resume') opts.resume = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--root') opts.root = path.resolve(next());
    else if (a === '--cache-dir') opts.cacheDir = path.resolve(next());
    else if (a === '--state') opts.statePath = path.resolve(next());
    else if (a === '--timeout-ms') opts.timeoutMs = Number(next());
    else if (a === '--retries') opts.retries = Number(next());
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error('Unknown argument: ' + a);
  }
  return opts;
}

async function main(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log('Usage: node dist/library/ingest.js [--limit N] [--ids a,b] [--resume] [--dry-run] [--root DIR] [--cache-dir DIR] [--state FILE]');
    return 0;
  }
  const runner = new GitRunner(opts.timeoutMs ?? 180000, opts.retries ?? 3);
  const stop = async (): Promise<void> => { await runner.dispose(); process.exit(130); };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
  const summary = await runIngest({ ...opts, runner, log: line => console.log(line) });
  console.log(JSON.stringify({
    ingested: summary.ingested.length, skipped: summary.skipped.length,
    exceptions: summary.exceptions.length, failed: summary.failed.length
  }));
  for (const e of [...summary.exceptions, ...summary.failed]) console.log(e.status + ' ' + e.id + ' [' + e.code + '] ' + e.reason);
  return summary.failed.length > 0 ? 1 : 0;
}

const invokedAs = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedAs && import.meta.url === invokedAs) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; })
    .catch(err => { console.error('Error: ' + redactSecrets((err as Error).message)); process.exitCode = 1; });
}
