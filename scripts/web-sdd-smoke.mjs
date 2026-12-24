/**
 * Real Chromium check of the Specifications tab, on synthetic projects in a temporary folder.
 * Same prerequisites as web-visual-smoke.mjs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startWebServer } from '../dist/web/server.js';
import { createEnvironmentContext } from '../dist/core/context.js';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-commons-sdd-')));
const artifacts = path.resolve('artifacts/web-qa');
fs.mkdirSync(artifacts, { recursive: true });
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const fresh = path.join(base, 'demo-app');
write(path.join(fresh, 'package.json'), { name: 'demo-app', scripts: { test: 'node -e "process.exit(0)"' } });
write(path.join(fresh, 'src', 'index.js'), 'export {};\n');
const legacy = path.join(base, 'former-app');
write(path.join(legacy, '.sentinel-sdd', 'config.json'), { version: '0.3.0', mode: 'quick', createdAt: '2026-10-10T08:00:00.000Z', adapters: ['codex'], detectedStack: ['Node.js'] });
write(path.join(legacy, '.sentinel-sdd', 'state.json'), { version: 1, updatedAt: '2026-10-10T08:00:00.000Z', sessions: [{ at: '2026-10-10T08:00:00.000Z', summary: 'Former handoff' }] });
write(path.join(legacy, '.sentinel-sdd', 'tasks.json'), [{ id: 'T-001', specId: 'project', title: 'Former task', status: 'planned', dependsOn: [], requirements: ['Planning'], acceptance: ['Reviewed'], tests: ['Review'], modules: ['specs'] }]);

let browser, server;
const errors = [];
try {
  server = await startWebServer({ context: createEnvironmentContext({ homeDir: path.join(base, 'home') }), port: 0 });
  browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', error => errors.push('JavaScript: ' + error.message));
  page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused to/i.test(message.text())) errors.push(message.text()); });
  const body = page.locator('#sdd-body');
  const shot = name => page.screenshot({ path: path.join(artifacts, 'sdd-' + name + '.png'), fullPage: true });
  const noOverflow = async name => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 2, name + ': horizontal overflow');
  const tab = id => page.locator('[data-sdd-tab="' + id + '"]').click();
  const add = async folder => {
    await page.locator('#sdd-add-box').evaluate(element => { element.open = true; });
    await page.locator('#sdd-path').fill(folder); await page.locator('#sdd-add button').click(); };

  await page.goto(server.url, { waitUntil: 'networkidle' });
  await page.locator('[data-page="sdd"]').click();
  await body.getByText('No project yet. Add its folder to start.').waitFor();
  await add(path.join(base, 'missing'));
  await page.locator('#toast').getByText('Choose an existing physical project directory.').waitFor();

  await add(fresh);
  await body.getByText('Choose the level of detail').waitFor();
  await shot('init');
  await body.getByRole('button', { name: 'Initialize' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Initialize' }).click();
  await body.getByText('Tasks done: 0 / 0').waitFor();

  await page.locator('#sdd-spec-id').fill('account-recovery');
  await body.getByRole('button', { name: 'Create' }).click();
  const editor = page.locator('#sdd-editor');
  await editor.waitFor();
  const save = body.getByRole('button', { name: 'Save', exact: true });
  assert.ok(await save.isDisabled(), 'nothing to save yet');
  await editor.fill('# PRD\n\n- FR-001: reset a password\n- AC-001: the link expires\n');
  await save.click();
  await body.getByText('Saved version').waitFor();
  const prd = path.join(fresh, 'specs', 'account-recovery', 'prd.md');
  assert.match(fs.readFileSync(prd, 'utf8'), /reset a password/);
  // An external edit must win over a stale browser copy, and the draft must survive the refusal.
  fs.appendFileSync(prd, '- FR-002: added elsewhere\n');
  await editor.fill('# Overwrite\n');
  await save.click();
  await page.locator('#toast').getByText('The document changed since it was opened. Reload it before saving.').waitFor();
  assert.equal(await editor.inputValue(), '# Overwrite\n');
  assert.match(fs.readFileSync(prd, 'utf8'), /added elsewhere/);
  page.once('dialog', dialog => dialog.accept());
  await body.getByRole('button', { name: 'Reload' }).click();
  await page.waitForFunction(() => document.querySelector('#sdd-editor').value.includes('added elsewhere'));
  await shot('specs');

  await tab('tasks');
  await body.getByText('Add a task').first().click();
  await body.getByLabel('Title').fill('Create the recovery endpoint');
  await body.getByLabel('Requirements, one per line').fill('FR-001');
  await body.getByLabel('Acceptance criteria, one per line').fill('AC-001');
  await body.getByLabel('Expected checks, one per line').fill('test');
  await body.getByLabel('Affected modules, one per line').fill('src');
  await body.getByRole('button', { name: 'Add a task' }).click();
  const row = page.locator('[data-sdd-task="T-001"]');
  await row.waitFor();
  await row.getByLabel('T-001 status').selectOption('done');
  await page.locator('#toast').getByText('needs current verified evidence').waitFor();
  assert.equal(await row.getByLabel('T-001 status').inputValue(), 'planned', 'a refused status is rolled back');
  await row.getByLabel('T-001 status').selectOption('blocked');
  await row.getByLabel('Blocking reason').fill('Waiting for the mail server');
  await row.getByRole('button', { name: 'Confirm' }).click();
  await row.getByText('Waiting for the mail server').waitFor();
  await shot('tasks');

  await row.getByRole('button', { name: 'Check' }).click();
  await page.getByRole('dialog').getByText('npm run test').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Run checks' }).click();
  await body.getByText('test · T-001').waitFor({ timeout: 60_000 });
  await tab('tasks');
  await row.getByLabel('T-001 status').selectOption('done');
  await body.getByText('Tasks done: 1 / 1').waitFor();
  await tab('audit');
  await body.getByRole('button', { name: 'Run audit' }).click();
  await body.getByText('ready for approval').waitFor();
  await shot('audit');

  await tab('brief');
  await body.getByLabel('Task', { exact: true }).selectOption('T-001');
  await body.getByRole('button', { name: 'Generate' }).click();
  const brief = await page.locator('#sdd-brief').innerText();
  assert.match(brief, /T-001/);
  assert.ok(!brief.includes(base), 'the brief contains no local path');
  await shot('brief');
  await body.getByRole('button', { name: 'Prepare in Mission Control' }).click();
  assert.match(await page.locator('#mission-goal').inputValue(), /Implement T-001/);
  assert.equal(await page.locator('#mission-allow-write').isChecked(), false);

  await page.locator('[data-page="sdd"]').click();
  await body.getByText('Brief for an assistant').waitFor();
  await page.locator('#sdd-add-box summary').click();
  await page.waitForLoadState('networkidle');
  assert.ok(await page.locator('#sdd-path').isVisible(), 'a reload keeps the opened form');
  await add(legacy);
  await body.getByText('Import this Sentinel SDD project').waitFor();
  await shot('migration');
  const before = fs.readFileSync(path.join(legacy, '.sentinel-sdd', 'tasks.json'), 'utf8');
  await body.getByRole('button', { name: 'Migrate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Migrate' }).click();
  await body.getByText('Tasks done: 0 / 1').waitFor();
  assert.equal(fs.readFileSync(path.join(legacy, '.sentinel-sdd', 'tasks.json'), 'utf8'), before);

  // French, dark theme and small screens on the populated project.
  await page.locator('#sdd-project').selectOption({ label: 'demo-app' });
  await body.getByText('Tasks done: 1 / 1').waitFor();
  await page.locator('#language-select').selectOption('fr');
  await page.locator('#theme-toggle').click();
  for (const [name, width, height] of [['desktop', 1440, 900], ['tablet', 768, 1024], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const id of ['specs', 'tasks', 'audit', 'brief']) {
      await tab(id);
      await noOverflow(name + ' ' + id);
      await shot(name + '-' + id + '-fr');
    }
  }
  assert.ok(await body.getByText('Brief pour un assistant').isVisible());
  await page.locator('#sdd-forget').click();
  await page.locator('#toast').getByText('Projet retiré de la liste').waitFor();
  assert.ok(fs.existsSync(path.join(fresh, '.agent-commons', 'sdd', 'tasks.json')), 'forgetting a project keeps its files');
  assert.deepEqual(errors, []);
  console.log('PASS: Specifications tab, conflict-safe editing, evidence gate, audit, brief, migration, French and responsive layouts.');
} finally {
  if (browser) await browser.close();
  if (server) await server.close();
  fs.rmSync(base, { recursive: true, force: true });
}
