import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createEnvironmentContext, readPublicCatalog, previewCatalogInstall, installCatalogSkill, verifyCatalogSkills, loadSkill } from '../index.js';
import type { FetchJson } from '../commands/skill-install.js';

const root = path.join(process.cwd(), 'skills', 'production-readiness');
const filenames = ['SKILL.md', 'references/checklist.md', 'references/report-template.md', 'references/sources.md'];
const files = new Map(filenames.map(name => [name, fs.readFileSync(path.join(root, name))]));
const sha = (bytes: Buffer): string => crypto.createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
const mock: FetchJson = async url => {
  if (url.includes('/git/trees/')) return { truncated: false, tree: [...files].map(([name, data]) => ({
    path: 'skills/production-readiness/' + name, type: 'blob', mode: '100644', sha: sha(data), size: data.length
  })) };
  if (url.includes('/git/blobs/')) {
    const bytes = [...files.values()].find(data => url.endsWith(sha(data)));
    assert.ok(bytes, 'unknown blob requested');
    return { sha: sha(bytes), size: bytes.length, encoding: 'base64', content: bytes.toString('base64') };
  }
  throw new Error('Unexpected GitHub URL');
};

describe('original Production Readiness skill', () => {
  let home: string;
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-readiness-')); });
  afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

  it('pins all four source files and covers 93 unique controls and 52 applicable gates', () => {
    const entry = readPublicCatalog().catalog.skills.find(x => x.id === 'production-readiness');
    assert.ok(entry);
    assert.equal(entry.repository, 'https://github.com/neosoda/agent-commons');
    assert.equal(entry.path, 'skills/production-readiness');
    assert.equal(entry.ref, '79711c8127752198756f997d51abd7398431699b');
    assert.equal(entry.license, 'MIT');
    assert.deepEqual(new Set(entry.installPaths), new Set(filenames));
    assert.deepEqual(entry.dependencies, []);
    // The test fixture must represent the pinned Git blobs, not a CRLF-converted checkout.
    // The scoped .gitattributes rule preserves the exact release bytes on every OS.
    const expectedHashes = [
      '7600c422fd87beed8afa273e2ed04cf4308135d0',
      '6e1307828344792c45d98c0cb6dc45a16f5517d4',
      '0632bfc43ac71de275e1cb4e55a4d3f9f57e1030',
      'd4d61aa80eaa74d819a03b70eb8d30a063c491b9'
    ];
    assert.deepEqual(filenames.map(name => sha(files.get(name)!)), expectedHashes);
    const main = files.get('SKILL.md')!.toString().replace(/\r\n/g, '\n');
    assert.match(main, /^---\nname: production-readiness\n/);
    assert.match(main, /Aucun prompt complémentaire/);
    for (const name of filenames.slice(1)) assert.ok(main.includes('](' + name + ')'));
    const matrix = files.get('references/checklist.md')!.toString();
    const rows = [...matrix.matchAll(/^\| ([A-Z0-9]+-\d{2}) \| (.*)$/gm)];
    assert.equal(rows.length, 93);
    assert.equal(new Set(rows.map(row => row[1])).size, 93);
    assert.equal(rows.filter(row => row[2]!.includes('[GATE]')).length, 52);
    const ids = new Set(rows.map(row => row[1]));
    const sources = files.get('references/sources.md')!.toString();
    const mappings = [...sources.matchAll(/^\| \d{2} [^|]+\| ([^|]+)\|/gm)];
    assert.equal(mappings.length, 38);
    for (const m of mappings) for (const id of m[1]!.trim().split(/,\s*/)) assert.ok(ids.has(id), id);
  });

  it('previews without writing, requires approval, installs all references and verifies integrity', async () => {
    const ctx = createEnvironmentContext({ homeDir: home });
    const preview = await previewCatalogInstall(ctx, 'production-readiness', mock);
    assert.deepEqual(new Set(preview.files.map(file => file.relativePath)), new Set(filenames));
    assert.equal(preview.installed, false);
    assert.equal(fs.existsSync(ctx.centralSkillsDir), false);
    assert.equal((await installCatalogSkill(ctx, 'production-readiness', { fetchJson: mock })).installed, false);
    assert.equal((await installCatalogSkill(ctx, 'production-readiness', { yes: true, fetchJson: mock })).installed, true);
    assert.match(loadSkill(ctx, 'production-readiness').content, /Activation et mandat/);
    assert.match(loadSkill(ctx, 'production-readiness', 'references/checklist.md').content, /SEC-01/);
    assert.equal(verifyCatalogSkills(ctx, 'production-readiness').healthy, true);
  });
});
