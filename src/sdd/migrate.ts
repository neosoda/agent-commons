import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inspectPath, removePhysicalDirectorySafe, writeFileAtomicSync } from '../core/links.js';
import { resolveCommand } from '../mcp/health.js';
import type { EnvironmentContext } from '../types.js';
import { isMode, isRecord, SddError, stateProblem, tasksProblem, type SddMode, type SddState, type SddTask } from './model.js';
import { inside, LEGACY_STORE, projectState, readJson, sha256, STORE, STORE_GITIGNORE, storePath, writeJson } from './store.js';

const HISTORY = ['validations', 'audits', 'reviews'] as const;
const GENERATED = ['agents', 'adapters', 'skills', 'README.md', '.gitignore'];
const MAX_FILES = 20_000;
interface SourceFile { path: string; sha256: string; bytes: number }

/** Physical files only: a link inside the source stops the operation instead of being followed or skipped. */
function collect(base: string, prefix = '', skip: (name: string) => boolean = () => false): SourceFile[] {
  const files: SourceFile[] = [];
  for (const entry of fs.readdirSync(path.join(base, prefix), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    if (skip(name)) continue;
    if (entry.isSymbolicLink()) throw new SddError('A link was found in the SDD data. Replace it with a real file first.');
    if (entry.isDirectory()) files.push(...collect(base, name, skip));
    else if (entry.isFile()) {
      const data = fs.readFileSync(path.join(base, name));
      files.push({ path: name, sha256: sha256(data), bytes: data.length });
    }
    if (files.length > MAX_FILES) throw new SddError('There are too many files in the SDD data.');
  }
  return files;
}
const transient = (name: string): boolean => name === 'backups' || name === 'cache' || /(?:^|\/)\.lock$|\.lock$|\.tmp(?:$|-)/.test(name);
const digest = (files: SourceFile[]): string => sha256(files.map(file => file.path + '\0' + file.sha256).join('\n'));

/**
 * Verified copy under ~/.agents/backups/sdd/. A dedicated folder keeps project data out of
 * `agent-commons restore latest`, which restores agent configurations only.
 */
export function backupSddData(ctx: EnvironmentContext, root: string, source: typeof LEGACY_STORE | 'native' = 'native'): { id: string; directory: string; files: number } {
  const base = source === LEGACY_STORE ? inside(root, LEGACY_STORE) : storePath(root);
  if (inspectPath(base).state !== 'directory') throw new SddError('There is no SDD data to back up.');
  for (const parent of [ctx.commonsDir, ctx.backupsDir, path.join(ctx.backupsDir, 'sdd')]) {
    if (!['missing', 'directory'].includes(inspectPath(parent).state)) throw new SddError('The backup directory is linked or invalid.');
  }
  const files = collect(base, '', transient);
  const name = path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';
  const id = name + '-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
  const final = path.join(ctx.backupsDir, 'sdd', id);
  const staging = path.join(ctx.backupsDir, 'sdd', '.pending-' + id);
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    copyVerified(base, staging, files);
    writeJson(path.join(staging, 'backup.json'), { format: 1, createdAt: new Date().toISOString(), project: root, source: source === LEGACY_STORE ? LEGACY_STORE : STORE.join('/'), files });
    fs.renameSync(staging, final);
  } catch (error) {
    if (inspectPath(staging).state === 'directory') removePhysicalDirectorySafe(staging);
    throw error;
  }
  return { id, directory: final, files: files.length };
}
function copyVerified(from: string, to: string, files: SourceFile[]): void {
  for (const file of files) {
    const target = path.join(to, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(from, file.path), target, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(target, 0o600);
    if (sha256(fs.readFileSync(target)) !== file.sha256) throw new SddError('The SDD data changed while it was being copied. Try again.');
  }
}

export interface MigrationPlan {
  status: 'ready' | 'migrated' | 'diverged' | 'nothing';
  message: string;
  sourceVersion?: string;
  mode?: SddMode;
  counts: { specs: number; tasks: number; handoffs: number; validations: number; audits: number; reviews: number };
  /** Files of the former folder that are deliberately not carried over. */
  leftOut: string[];
  notes: string[];
  revision: string;
}
interface Loaded { plan: MigrationPlan; files: SourceFile[]; createdAt: string }

function load(root: string): Loaded {
  const counts = { specs: 0, tasks: 0, handoffs: 0, validations: 0, audits: 0, reviews: 0 };
  const plan = (status: MigrationPlan['status'], message: string, revision = ''): MigrationPlan => ({ status, message, counts, leftOut: [], notes: [], revision });
  const legacy = inside(root, LEGACY_STORE);
  const present = inspectPath(inside(root, LEGACY_STORE, 'config.json')).state === 'file';
  if (projectState(root) === 'ready') {
    const receipt = storePath(root, 'migration.json');
    const value = inspectPath(receipt).state === 'file' ? readJson(receipt, 'migration.json') : null;
    if (!isRecord(value)) return { plan: plan(present ? 'diverged' : 'nothing', present ? 'This project has native SDD data and an unrelated .sentinel-sdd folder. Nothing is merged.' : 'This project already uses the native SDD module.'), files: [], createdAt: '' };
    if (!present) return { plan: plan('migrated', 'Already migrated. The former .sentinel-sdd folder is gone.'), files: [], createdAt: '' };
    const same = digest(collect(legacy, '', transient)) === value['sourceDigest'];
    return { plan: plan(same ? 'migrated' : 'diverged', same ? 'Already migrated. Nothing to do.' :
      'The former .sentinel-sdd folder changed after the migration, probably through the old CLI. Nothing is merged.'), files: [], createdAt: '' };
  }
  if (!present) return { plan: plan('nothing', 'No .sentinel-sdd folder was found in this project.'), files: [], createdAt: '' };

  const config = readJson(inside(root, LEGACY_STORE, 'config.json'), 'config.json');
  if (!isRecord(config) || !isMode(config['mode']) || typeof config['version'] !== 'string' || !/^0\.\d+\.\d+$/.test(config['version'])) {
    throw new SddError('The former config.json is malformed or comes from an unsupported version.');
  }
  const tasks = readJson(inside(root, LEGACY_STORE, 'tasks.json'), 'tasks.json');
  const state = readJson(inside(root, LEGACY_STORE, 'state.json'), 'state.json');
  for (const [name, problem] of [['tasks.json', tasksProblem(tasks)], ['state.json', stateProblem(state)]] as const) {
    if (problem) throw new SddError(`The former ${name} cannot be migrated: ${problem}.`);
  }
  const files = collect(legacy, '', transient);
  const kept = (file: SourceFile): boolean => ['tasks.json', 'state.json', 'integrity.key'].includes(file.path) || HISTORY.some(folder => file.path.startsWith(folder + '/'));
  const specs = inside(root, 'specs');
  if (inspectPath(specs).state === 'directory') counts.specs = fs.readdirSync(specs, { withFileTypes: true }).filter(entry => entry.isDirectory()).length;
  counts.tasks = (tasks as SddTask[]).length;
  counts.handoffs = (state as SddState).sessions.length;
  for (const folder of HISTORY) counts[folder] = files.filter(file => file.path.startsWith(folder + '/')).length;
  const result = plan('ready', 'Ready to migrate.', digest(files));
  result.sourceVersion = config['version'];
  result.mode = config['mode'];
  result.leftOut = [...new Set(files.filter(file => !kept(file) && file.path !== 'config.json').map(file => file.path.split('/')[0]!))];
  if (result.leftOut.some(name => GENERATED.includes(name))) result.notes.push('Generated roles, adapters and skill are replaced by the shared "spec-driven-development" skill. Customized copies stay in .sentinel-sdd and in the backup.');
  if (counts.validations && !files.some(file => file.path === 'integrity.key')) result.notes.push('No integrity.key was found: past validations are kept as history but cannot be verified here.');
  const natives = ['AGENTS.md', 'CLAUDE.md'].filter(name => {
    const file = path.join(root, name);
    return inspectPath(file).state === 'file' && fs.statSync(file).size < 1_000_000 && /Sentinel SDD/.test(fs.readFileSync(file, 'utf8'));
  });
  for (const folder of ['.claude/skills/sentinel-sdd', '.agents/skills/sentinel-sdd', '.agents/agents/sentinel-sdd']) {
    if (inspectPath(path.join(root, folder)).state === 'directory') natives.push(folder);
  }
  if (natives.length) result.notes.push('Update these files yourself, they still mention Sentinel SDD: ' + natives.join(', ') + '.');
  return { plan: result, files: files.filter(kept), createdAt: typeof config['createdAt'] === 'string' ? config['createdAt'] : new Date().toISOString() };
}
export const previewMigration = (root: string): MigrationPlan => load(root).plan;

/**
 * Backs up, copies into a staging folder, verifies, then renames it into place. The former folder and
 * `specs/` are never modified, so removing `.agent-commons/sdd` is a complete rollback.
 */
export function applyMigration(ctx: EnvironmentContext, root: string, expectedRevision: string): MigrationPlan & { backup?: string } {
  const { plan, files, createdAt } = load(root);
  if (plan.status === 'migrated' || plan.status === 'nothing') return plan;
  if (plan.status !== 'ready') throw new SddError(plan.message);
  if (expectedRevision !== plan.revision) throw new SddError('The SDD data changed since the preview. Preview the migration again.');
  const backup = backupSddData(ctx, root, LEGACY_STORE);
  const target = storePath(root);
  if (inspectPath(target).state !== 'missing') throw new SddError('An incomplete .agent-commons/sdd folder exists. Move it aside and try again.');
  const staging = inside(root, STORE[0], '.sdd-staging-' + crypto.randomBytes(4).toString('hex'));
  fs.mkdirSync(staging, { recursive: true });
  try {
    copyVerified(inside(root, LEGACY_STORE), staging, files);
    writeFileAtomicSync(path.join(staging, '.gitignore'), STORE_GITIGNORE);
    writeJson(path.join(staging, 'config.json'), { schemaVersion: 1, mode: plan.mode, createdAt });
    writeJson(path.join(staging, 'migration.json'), { version: 1, source: LEGACY_STORE, sourceVersion: plan.sourceVersion, sourceDigest: plan.revision, migratedAt: new Date().toISOString(), backup: backup.id });
    if (load(root).plan.revision !== plan.revision) throw new SddError('The SDD data changed since the preview. Preview the migration again.');
    fs.renameSync(staging, target);
  } catch (error) {
    if (inspectPath(staging).state === 'directory') removePhysicalDirectorySafe(staging);
    throw error;
  }
  return { ...plan, status: 'migrated', message: 'Migration completed. The former .sentinel-sdd folder was not modified.', backup: backup.id };
}

/** Read-only inventory of what the former tool may have left on this machine. Nothing is removed. */
export function legacyLeftovers(ctx: EnvironmentContext, env: NodeJS.ProcessEnv = process.env): string[] {
  const found: string[] = [];
  const codex = env['CODEX_HOME'] && !env['AGENT_COMMONS_HOME'] ? env['CODEX_HOME'] : path.join(ctx.homeDir, '.codex');
  for (const folder of [path.join(codex, 'skills', 'sentinel-sdd'), path.join(ctx.homeDir, '.claude', 'skills', 'sentinel-sdd'),
    path.join(ctx.homeDir, '.gemini', 'config', 'skills', 'sentinel-sdd'), path.join(ctx.homeDir, '.sentinel-sdd')]) {
    if (inspectPath(folder).state !== 'missing') found.push(folder);
  }
  for (const name of ['sentinel-sdd', 'sdd']) {
    // npm installs POSIX commands as links, which the MCP launcher resolution ignores by design.
    const command = ctx.platform === 'win32' ? resolveCommand(name, env, ctx.platform) :
      (env['PATH'] ?? '').split(path.delimiter).filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, name)).find(file => fs.existsSync(file));
    if (command) found.push(command);
  }
  return found;
}
