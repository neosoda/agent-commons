import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PublicSkill } from './public-catalog.js';
import type { FetchJson } from './skill-install.js';

interface BundleFile {
  path: string;
  upstreamPath: string;
  sha: string;
  size: number;
  mode: string;
}
interface BundleEntry {
  id: string;
  repository: string;
  ref: string;
  path: string;
  licenseEvidence: string;
  licensePath: string;
  files: BundleFile[];
}

const root = fileURLToPath(new URL('../../skills/', import.meta.url));
const manifest = fileURLToPath(new URL('../../catalog/bundled-skills.json', import.meta.url));
const shaPattern = /^[a-f0-9]{40}$/;
const safePath = (p: string): boolean => typeof p === 'string' && p.length > 0 && p.length < 500 &&
  p.split('/').every(s => /^[A-Za-z0-9_. -]+$/.test(s) && s !== '.' && s !== '..' &&
    !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s) &&
    s.toLowerCase() !== '.agent-commons-source.json');

export function readBundledManifest(): BundleEntry[] {
  const stat = fs.lstatSync(manifest);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) {
    throw new Error('Invalid bundled skill manifest.');
  }
  const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { schemaVersion: number; skills: BundleEntry[] };
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.skills) ||
      parsed.skills.some(s => !s || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.id)) ||
      new Set(parsed.skills.map(s => s.id)).size !== parsed.skills.length) {
    throw new Error('Invalid bundled skill manifest.');
  }
  return parsed.skills;
}

/** Reuse the pinned installer with verified local bytes.
 * Missing entries retain the explicit network installer during migration.
 * An invalid bundled entry never falls back to the network.
 */
export function readBundledSkill(skill: PublicSkill): { fetchJson: FetchJson; licensePath: string } | null {
  const entry = readBundledManifest().find(s => s.id === skill.id);
  if (!entry) return null;
  const entryPoint = skill.entrypoint ?? 'SKILL.md';
  if (entry.repository !== skill.repository || entry.ref !== skill.ref || entry.path !== skill.path ||
      entry.licenseEvidence !== skill.licenseEvidence || !safePath(entryPoint) ||
      !safePath(entry.licensePath) || !Array.isArray(entry.files) ||
      entry.files.length < 1 || entry.files.length > 400) {
    throw new Error('Bundled skill provenance mismatch: ' + skill.id);
  }
  const prefix = skill.path === '.' ? '' : skill.path + '/';
  const upstreamLicense = skill.licenseEvidence.slice((skill.repository + '/blob/' + skill.ref + '/').length);
  const bytes = new Map<string, Buffer>();
  const names = new Set<string>();
  const expectedFiles = new Set<string>();
  const expectedDirs = new Set<string>();
  let total = 0;
  const dir = path.join(root, skill.id);
  for (const p of [root, dir]) {
    const stat = fs.lstatSync(p);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Linked bundled skill directory.');
  }
  for (const f of entry.files) {
    if (!f || !safePath(f.path) || !safePath(f.upstreamPath) || !shaPattern.test(f.sha) ||
        !Number.isSafeInteger(f.size) || f.size < 0 || f.size > 2 * 1024 * 1024 ||
        !['100644', '100755'].includes(f.mode) || names.has(f.path.toLowerCase()) ||
        (f.path === entry.licensePath ? f.upstreamPath !== upstreamLicense : f.upstreamPath !== prefix + f.path)) {
      throw new Error('Unsafe or unpinned bundled skill entry: ' + skill.id);
    }
    names.add(f.path.toLowerCase());
    expectedFiles.add(f.path);
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const relative = parts.slice(0, i).join('/');
      expectedDirs.add(relative);
      const stat = fs.lstatSync(path.join(dir, ...parts.slice(0, i)));
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Linked bundled skill resource.');
    }
    const filename = path.join(dir, ...parts);
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== f.size) {
      throw new Error('Bundled skill file missing or size mismatch: ' + f.path);
    }
    total += f.size;
    if (total > 12 * 1024 * 1024) throw new Error('Bundled skill exceeds safe byte limit.');
    const data = fs.readFileSync(filename);
    const hash = crypto.createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
    if (hash !== f.sha) throw new Error('Bundled skill blob hash mismatch: ' + f.path);
    bytes.set(f.sha, data);
  }
  if (!expectedFiles.has(entryPoint) || !expectedFiles.has(entry.licensePath)) {
    throw new Error('Bundled skill entrypoint or license missing.');
  }
  const walk = (folder: string, relative = ''): void => {
    for (const name of fs.readdirSync(folder)) {
      const rel = relative ? relative + '/' + name : name;
      const child = path.join(folder, name);
      const stat = fs.lstatSync(child);
      if (stat.isSymbolicLink()) throw new Error('Linked bundled skill resource.');
      if (stat.isDirectory() && expectedDirs.has(rel)) walk(child, rel);
      else if (!stat.isFile() || !expectedFiles.has(rel)) throw new Error('Unexpected bundled skill resource: ' + rel);
    }
  };
  walk(dir);
  const api = 'https://api.github.com/repos/' + skill.repository.slice('https://github.com/'.length);
  const fetchJson: FetchJson = async url => {
    if (url === api + '/git/trees/' + skill.ref + '?recursive=1') {
      return { truncated: false, tree: entry.files.map(f => ({
        path: prefix + f.path, type: 'blob', mode: f.mode, sha: f.sha, size: f.size
      })) };
    }
    const blobPrefix = api + '/git/blobs/';
    if (url.startsWith(blobPrefix)) {
      const sha = url.slice(blobPrefix.length);
      const data = bytes.get(sha);
      if (data) return { sha, size: data.length, encoding: 'base64', content: data.toString('base64') };
    }
    throw new Error('Bundled skill transport refused unexpected request.');
  };
  return { fetchJson, licensePath: entry.licensePath };
}
