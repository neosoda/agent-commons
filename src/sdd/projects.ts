import fs from 'node:fs';
import path from 'node:path';
import { arePathsEqual, inspectPath, writeFileAtomicSync } from '../core/links.js';
import type { EnvironmentContext } from '../types.js';
import { isRecord, SddError } from './model.js';
import { projectRoot, projectState, sha256, type ProjectState } from './store.js';

/** Projects the user explicitly opened in the Skill Hub. The web API reaches no other directory. */
export interface RegisteredProject { id: string; name: string; path: string; state: ProjectState | 'unavailable' }
const MAX_PROJECTS = 100;
const registry = (ctx: EnvironmentContext): string => path.join(ctx.commonsDir, 'sdd-projects.json');
const projectId = (project: string): string => sha256(project).slice(0, 16);

function parse(file: string): string[] {
  const info = inspectPath(file).state;
  if (info === 'missing') return [];
  if (info !== 'file' || fs.statSync(file).size > 256 * 1024) throw new SddError('The SDD project list is linked, oversized or invalid.');
  let value: unknown;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new SddError('The SDD project list is not valid JSON.'); }
  if (!isRecord(value) || value['version'] !== 1 || !Array.isArray(value['projects']) || !value['projects'].every(item => typeof item === 'string')) {
    throw new SddError('The SDD project list is linked, oversized or invalid.');
  }
  return value['projects'] as string[];
}
function save(ctx: EnvironmentContext, projects: string[]): void {
  writeFileAtomicSync(registry(ctx), JSON.stringify({ version: 1, projects }, null, 2) + '\n');
}
function checked(ctx: EnvironmentContext, input: string): string {
  if (typeof input !== 'string' || input.length > 450 || !path.isAbsolute(input)) throw new SddError('Give the absolute path of the project.');
  if (/^[\\/]{2}/.test(input)) throw new SddError('Network project folders are not supported here.');
  const root = projectRoot(input);
  const home = inspectPath(ctx.homeDir).state === 'directory' ? fs.realpathSync(ctx.homeDir) : ctx.homeDir;
  const commons = path.join(home, '.agents');
  const within = (parent: string, child: string): boolean => {
    const relative = path.relative(parent, child);
    return !relative || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  if (root === path.parse(root).root || within(root, home) || within(commons, root)) {
    throw new SddError('Choose a project folder, not a drive root, your home directory or Agent Commons data.');
  }
  return root;
}

export function listProjects(ctx: EnvironmentContext): RegisteredProject[] {
  return parse(registry(ctx)).map(project => {
    let state: RegisteredProject['state'] = 'unavailable';
    try { state = projectState(projectRoot(project)); } catch { /* unplugged drive, moved or linked folder */ }
    return { id: projectId(project), name: path.basename(project), path: project, state };
  });
}
export function addProject(ctx: EnvironmentContext, input: string): RegisteredProject {
  const root = checked(ctx, input);
  const projects = parse(registry(ctx));
  if (!projects.some(item => arePathsEqual(item, root, ctx.platform))) {
    if (projects.length >= MAX_PROJECTS) throw new SddError('The project list is full. Remove a project first.');
    projects.push(root);
    save(ctx, projects);
  }
  return listProjects(ctx).find(item => arePathsEqual(item.path, root, ctx.platform))!;
}
/** Forgets the entry only: project files are never touched. */
export function removeProject(ctx: EnvironmentContext, idOrPath: string): boolean {
  const projects = parse(registry(ctx));
  const kept = projects.filter(item => projectId(item) !== idOrPath && !(path.isAbsolute(idOrPath) && arePathsEqual(item, idOrPath, ctx.platform)));
  if (kept.length === projects.length) return false;
  save(ctx, kept);
  return true;
}
export function resolveProject(ctx: EnvironmentContext, id: unknown): string {
  const found = typeof id === 'string' ? listProjects(ctx).find(item => item.id === id) : undefined;
  if (!found) throw new SddError('Open this project in Specifications first.');
  if (found.state === 'unavailable') throw new SddError('This project folder is unavailable.');
  return projectRoot(found.path);
}

/** Entries of the former `~/.sentinel-sdd/projects.json` that are usable here and not listed yet. */
export function legacyProjects(ctx: EnvironmentContext): { usable: string[]; ignored: number } {
  const known = parse(registry(ctx));
  const usable: string[] = [];
  let ignored = 0;
  for (const item of parse(path.join(ctx.homeDir, '.sentinel-sdd', 'projects.json'))) {
    try {
      const root = checked(ctx, item);
      if (![...known, ...usable].some(project => arePathsEqual(project, root, ctx.platform))) usable.push(root);
    } catch { ignored += 1; }
  }
  return { usable, ignored };
}
export function importLegacyProjects(ctx: EnvironmentContext): string[] {
  const { usable } = legacyProjects(ctx);
  if (usable.length) save(ctx, [...parse(registry(ctx)), ...usable].slice(0, MAX_PROJECTS));
  return usable;
}
