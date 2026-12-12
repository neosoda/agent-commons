import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createEnvironmentContext, installCatalogSkill, previewCatalogUninstall, readPublicCatalog } from '../index.js';
import { readBundledManifest, readBundledSkill } from '../commands/bundled-skills.js';

test('each bundled skill has valid provenance and installs with all network requests forbidden', async t => {
  const entries = readBundledManifest();
  const catalog = readPublicCatalog().catalog;
  assert.ok(entries.length >= 5);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Network forbidden'); });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-bundle-'));
  try {
    const ctx = createEnvironmentContext({ homeDir: home });
    for (const entry of entries) {
      const skill = catalog.skills.find(s => s.id === entry.id);
      assert.ok(skill);
      assert.ok(readBundledSkill(skill));
      if (skill.lifecycle === 'archived') {
        await assert.rejects(installCatalogSkill(ctx, entry.id), /Archived skill: installation disabled/);
        continue;
      }
      const preview = await installCatalogSkill(ctx, entry.id);
      assert.equal(preview.installed, false);
      assert.equal(fs.existsSync(path.join(ctx.centralSkillsDir, entry.id)), false);
      const result = await installCatalogSkill(ctx, entry.id, { yes: true });
      assert.equal(result.installed, true);
      const selected = skill.installPaths?.length
        ? entry.files.filter(f => f.path === entry.licensePath || skill.installPaths!.some(part => f.path === part || f.path.startsWith(part + '/')))
        : entry.files;
      const expectedFiles = skill.entrypoint && !selected.some(f => f.path === 'SKILL.md')
        ? selected.length + 1
        : selected.length;
      assert.equal(result.preview.files.length, expectedFiles, entry.id);
      assert.ok(fs.existsSync(path.join(result.preview.target, entry.licensePath)));
      assert.equal(previewCatalogUninstall(ctx, entry.id).clean, true);
      fs.rmSync(result.preview.target, { recursive: true, force: true });
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('rejects a stale catalog pin instead of silently falling back to GitHub', () => {
  const id = readBundledManifest()[0]!.id;
  const skill = readPublicCatalog().catalog.skills.find(s => s.id === id)!;
  assert.throws(() => readBundledSkill({ ...skill, ref: '0'.repeat(40) }), /provenance mismatch/);
});
