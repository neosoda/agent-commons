import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { extractTarStream, runIngest, type CatalogSkill } from '../library/ingest.js';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

const MIT_LICENSE = 'MIT License\n\nCopyright (c) 2026 Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction.\n';

interface FakeUpstream { dir: string; ref: string }

function makeUpstream(files: Record<string, string>, extra?: (dir: string) => void): FakeUpstream {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-upstream-'));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'LICENSE'), MIT_LICENSE);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  if (extra) extra(dir);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init']);
  return { dir, ref: git(dir, ['rev-parse', 'HEAD']) };
}

interface FakeRoot { root: string; cacheDir: string; statePath: string }

function makeRoot(upstream: FakeUpstream, skills: CatalogSkill[]): FakeRoot {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-root-'));
  fs.mkdirSync(path.join(root, 'catalog'), { recursive: true });
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(root, 'catalog', 'skills.json'), JSON.stringify({ schemaVersion: 1, generatedAt: '2026-12-12', skills }));
  fs.writeFileSync(path.join(root, 'catalog', 'bundled-skills.json'), JSON.stringify({ schemaVersion: 1, skills: [] }, null, 2) + '\n');
  const cacheDir = path.join(root, 'cache');
  const statePath = path.join(root, 'state.json');
  return { root, cacheDir, statePath };
}

function entryFor(up: FakeUpstream, id: string, license = 'MIT'): CatalogSkill {
  return {
    id, repository: up.dir, path: 'skills/' + id, ref: up.ref,
    license, licenseEvidence: up.dir + '/blob/' + up.ref + '/LICENSE'
  };
}

test('ingests a skill end-to-end with verified blob hashes and persists checkpoint state', async () => {
  const up = makeUpstream({
    'skills/demo/SKILL.md': '# Demo\n\nDo the thing.\n',
    'skills/demo/references/guide.md': '# Guide\n\nDetails here.\n'
  });
  const skill = entryFor(up, 'demo');
  const env = makeRoot(up, [skill]);
  try {
    const summary = await runIngest({ root: env.root, cacheDir: env.cacheDir, statePath: env.statePath, limit: 5 });
    assert.equal(summary.ingested.length, 1, JSON.stringify(summary));
    assert.equal(summary.ingested[0]!.id, 'demo');
    assert.equal(summary.ingested[0]!.files, 3);
    const manifest = JSON.parse(fs.readFileSync(path.join(env.root, 'catalog', 'bundled-skills.json'), 'utf8'));
    assert.equal(manifest.skills.length, 1);
    const entry = manifest.skills[0];
    assert.equal(entry.id, 'demo');
    assert.equal(entry.licensePath, 'LICENSE');
    for (const f of entry.files) {
      const local = path.join(env.root, 'skills', 'demo', f.path);
      assert.ok(fs.existsSync(local), 'missing ' + f.path);
      const sha = git(env.root, ['hash-object', local]);
      assert.equal(sha, f.sha);
      assert.equal(fs.statSync(local).size, f.size);
    }
    assert.ok(entry.files.some((f: { path: string }) => f.path === 'SKILL.md'));
    const state = JSON.parse(fs.readFileSync(env.statePath, 'utf8'));
    assert.equal(state.skills.demo.status, 'ingested');
    const again = await runIngest({ root: env.root, cacheDir: env.cacheDir, statePath: env.statePath, limit: 5, resume: true });
    assert.equal(again.ingested.length, 0);
    assert.equal(again.skipped.length, 1);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
    fs.rmSync(up.dir, { recursive: true, force: true });
  }
});

test('rejects licenses outside the redistribution allowlist without writing files', async () => {
  const up = makeUpstream({ 'skills/nc/SKILL.md': '# NC\n' });
  const env = makeRoot(up, [entryFor(up, 'nc', 'CC-BY-NC-4.0')]);
  try {
    const summary = await runIngest({ root: env.root, cacheDir: env.cacheDir, statePath: env.statePath });
    assert.equal(summary.ingested.length, 0);
    assert.equal(summary.exceptions.length, 1);
    assert.equal(summary.exceptions[0]!.code, 'LEGAL_LICENSE');
    assert.ok(!fs.existsSync(path.join(env.root, 'skills', 'nc')));
    const manifest = JSON.parse(fs.readFileSync(path.join(env.root, 'catalog', 'bundled-skills.json'), 'utf8'));
    assert.equal(manifest.skills.length, 0);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
    fs.rmSync(up.dir, { recursive: true, force: true });
  }
});

test('rejects upstream content containing secret-like values', async () => {
  const up = makeUpstream({ 'skills/leaky/SKILL.md': '# Leaky\n\nkey = ghp_' + 'a'.repeat(36) + '\n' });
  const env = makeRoot(up, [entryFor(up, 'leaky')]);
  try {
    const summary = await runIngest({ root: env.root, cacheDir: env.cacheDir, statePath: env.statePath });
    assert.equal(summary.ingested.length, 0);
    assert.ok(summary.exceptions.some(e => e.code === 'SECRET_DETECTED'), JSON.stringify(summary.exceptions));
    assert.ok(!fs.existsSync(path.join(env.root, 'skills', 'leaky')));
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
    fs.rmSync(up.dir, { recursive: true, force: true });
  }
});

test('rejects files above the per-file byte cap', async () => {
  const up = makeUpstream({ 'skills/big/SKILL.md': '# Big\n', 'skills/big/blob.bin': 'x'.repeat(2 * 1024 * 1024 + 1) });
  const env = makeRoot(up, [entryFor(up, 'big')]);
  try {
    const summary = await runIngest({ root: env.root, cacheDir: env.cacheDir, statePath: env.statePath });
    assert.equal(summary.ingested.length, 0);
    assert.equal(summary.exceptions[0]!.code, 'OVERSIZED');
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
    fs.rmSync(up.dir, { recursive: true, force: true });
  }
});

function tarEntry(name: string, content: Buffer, type = '0'): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100);
  header.write(content.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write(type, 156);
  header.write('ustar\0', 257);
  const blocks = [header];
  if (content.length) {
    const data = Buffer.alloc(Math.ceil(content.length / 512) * 512);
    content.copy(data);
    blocks.push(data);
  }
  return Buffer.concat(blocks);
}

test('tar extractor refuses path traversal and symlinks', async () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-tar-'));
  try {
    const evil = Buffer.concat([tarEntry('../evil.txt', Buffer.from('x')), Buffer.alloc(1024)]);
    await assert.rejects(extractTarStream(Readable.from(evil), dest), /Unsafe tar entry path/);
    assert.ok(!fs.existsSync(path.join(dest, '..', 'evil.txt')));
    const link = Buffer.concat([tarEntry('skills/x/link', Buffer.from('/etc/passwd'), '2'), Buffer.alloc(1024)]);
    const res = await extractTarStream(Readable.from(link), dest);
    assert.equal(res[0]!.kind, 'symlink');
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test('git runner serializes concurrent invocations', async () => {
  const { GitRunner } = await import('../library/ingest.js');
  const runner = new GitRunner(5000, 0);
  const order: string[] = [];
  await Promise.all([
    runner.serialize(async () => { order.push('a-start'); await new Promise(r => setTimeout(r, 50)); order.push('a-end'); return 1; }),
    runner.serialize(async () => { order.push('b-start'); order.push('b-end'); return 2; })
  ]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);
});
