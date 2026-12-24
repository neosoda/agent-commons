import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createEnvironmentContext, createFullBackup, restoreBackup } from '../index.js';
import { agentBrief, inspectProject } from '../sdd/brief.js';
import { auditProject, hasCurrentEvidence, listEvidence, projectFingerprint, scrubOutput, verifyProject } from '../sdd/evidence.js';
import { applyMigration, backupSddData, legacyLeftovers, previewMigration } from '../sdd/migrate.js';
import { nextTask, recommendMode, type SddTask, type ValidationEvidence } from '../sdd/model.js';
import { addProject, importLegacyProjects, listProjects, removeProject, resolveProject } from '../sdd/projects.js';
import { inside, loadState, loadTasks, projectRoot, projectState, sha256, withStoreLock } from '../sdd/store.js';
import { addTask, createSpec, initProject, listSpecs, readDocument, recordHandoff, recordReview, saveDocument, updateTask } from '../sdd/workspace.js';

const cli = fileURLToPath(new URL('../cli/index.js', import.meta.url));
const link = (target: string, at: string): void => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
let base: string;
let root: string;
let home: string;
const put = (relative: string, value: unknown, from = root): void => {
  const file = path.join(from, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
};
const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'ignore' }); };
const tree = (directory: string): Record<string, string> => Object.fromEntries(fs.readdirSync(directory, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => { const file = path.join(entry.parentPath, entry.name); return [path.relative(directory, file), sha256(fs.readFileSync(file))]; }));
/** Files Git would add: what a commit of the project really publishes. */
const publishable = (): string[] => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', '.agent-commons'], { cwd: root, encoding: 'utf8' }).trim().split('\n').sort();
const never = (): boolean => { throw new Error('evidence must not be consulted'); };

/** A documented specification with one task, in a committed checkout. */
function project(script = 'node -e "process.exit(0)"'): SddTask {
  put('package.json', { name: 'demo', scripts: { test: script } });
  put('src/index.js', 'export {};\n');
  initProject(root, 'standard');
  createSpec(root, 'login');
  const prd = readDocument(root, 'login', 'prd');
  saveDocument(root, 'login', 'prd', prd.sha256, '# PRD\n\n- FR-001: sign in\n- AC-001: works\n');
  const task = addTask(root, { specId: 'login', title: 'Add | sign-in', requirements: ['FR-001'], acceptance: ['AC-001'], tests: ['test'], modules: ['src'] });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'start');
  return task;
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'commons-sdd-')));
  root = path.join(base, 'app');
  home = path.join(base, 'home');
  fs.mkdirSync(root); fs.mkdirSync(home);
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe('SDD workspace', () => {
  it('stays proportionate: documents follow the mode, and a quick task needs one criterion', () => {
    initProject(root, 'quick');
    assert.deepEqual(createSpec(root, 'fix-label').created, ['tasks.md', 'tests.md']);
    assert.equal(createSpec(root, 'new-flow', 'standard').created.length, 4);
    assert.equal(createSpec(root, 'new-product', 'full').created.length, 7);
    assert.equal(addTask(root, { specId: 'fix-label', title: 'Fix it', acceptance: ['Label is readable'] }).id, 'T-001');
    assert.throws(() => addTask(root, { specId: 'new-flow', title: 'Too vague', acceptance: ['AC-001'] }), /need a requirement/);
    assert.equal(recommendMode('fix').mode, 'quick');
    assert.equal(recommendMode('migration').mode, 'full');
    assert.throws(() => initProject(root, 'quick'), /already initialized/);
  });

  it('never overwrites documents and repairs a missing manifest', () => {
    initProject(root, 'standard');
    put('specs/login/prd.md', 'mine\n');
    assert.deepEqual(createSpec(root, 'login').created, ['trd.md', 'tasks.md', 'tests.md']);
    assert.equal(fs.readFileSync(path.join(root, 'specs/login/prd.md'), 'utf8'), 'mine\n');
    assert.equal(listSpecs(root)[0]!.manifest, true);
  });

  it('ignores archived folders and keeps a "project" specification from Sentinel SDD visible', () => {
    initProject(root, 'standard');
    assert.throws(() => createSpec(root, 'project'), /kept for tasks/);
    put('specs/archive/notes.md', '# Archive\n');
    put('specs/draft/prd.md', '# No manifest\n');
    put('specs/project/sentinel.json', { version: 1, id: 'project', mode: 'standard', createdAt: '2026-10-10T08:00:00.000Z' });
    for (const name of ['prd', 'trd', 'tasks', 'tests']) put(`specs/project/${name}.md`, 'FR-001 AC-001\n');
    put('.agent-commons/sdd/tasks.json', [{ id: 'T-001', specId: 'project', title: 'Former', status: 'done', dependsOn: [], requirements: ['FR-001'], acceptance: ['AC-001'], tests: ['Review'], modules: ['specs'] }]);
    assert.deepEqual(listSpecs(root).map(spec => spec.id), ['draft', 'project']);
    assert.equal(readDocument(root, 'project', 'prd').content, 'FR-001 AC-001\n');
    assert.match(agentBrief(root, { taskId: 'T-001' }), /specs\/project\/prd\.md/);
    const { findings, closures } = auditProject(root, { record: false });
    assert.ok(findings.length > 0 && findings.every(item => item.specId === 'draft'));
    assert.ok(closures.some(item => item.specId === 'project' && !item.ready));
  });

  it('refuses stale, empty, oversized and unknown document writes', () => {
    initProject(root, 'standard'); createSpec(root, 'login');
    const opened = readDocument(root, 'login', 'prd');
    fs.appendFileSync(path.join(root, 'specs/login/prd.md'), 'edited elsewhere\n');
    assert.throws(() => saveDocument(root, 'login', 'prd', opened.sha256, 'mine'), /changed since it was opened/);
    const fresh = readDocument(root, 'login', 'prd').sha256;
    assert.throws(() => saveDocument(root, 'login', 'prd', fresh, ' \n'), /empty document/);
    assert.throws(() => saveDocument(root, 'login', 'prd', fresh, 'x'.repeat(128_001)), /128 KB/);
    assert.throws(() => readDocument(root, 'login', 'appflow'), /not part of a standard/);
    assert.throws(() => readDocument(root, 'login', '../../package'), /not part of a standard/);
    assert.throws(() => readDocument(root, '../login', 'prd'), /lowercase specification ID/);
    assert.equal(saveDocument(root, 'login', 'prd', fresh, 'ok').changed, true);
  });

  it('refuses links anywhere in its storage', () => {
    const outside = path.join(base, 'outside');
    fs.mkdirSync(outside);
    link(outside, path.join(root, '.agent-commons'));
    assert.throws(() => initProject(root, 'quick'), /Linked files/);
    fs.unlinkSync(path.join(root, '.agent-commons'));
    initProject(root, 'quick');
    link(outside, path.join(root, 'specs'));
    assert.throws(() => createSpec(root, 'login'), /Linked files/);
    assert.deepEqual(fs.readdirSync(outside), []);
    link(root, path.join(base, 'alias'));
    assert.throws(() => projectRoot(path.join(base, 'alias')), /physical project directory/);
    for (const segment of ['..', 'a/b', 'a\\b', 'c:', '']) assert.throws(() => inside(root, segment), /Unsafe/);
  });

  it('guards task transitions, dependencies and module paths', () => {
    initProject(root, 'quick'); createSpec(root, 'one');
    const make = (title: string, dependsOn: string[] = []): string => addTask(root, { specId: 'one', title, acceptance: ['ok'], dependsOn }).id;
    const [first, second] = [make('First'), make('Second', ['T-001'])];
    assert.throws(() => updateTask(root, second, { status: 'in_progress' }, never), /incomplete dependencies/);
    assert.throws(() => updateTask(root, first, { dependsOn: [second] }, never), /cycle/);
    assert.throws(() => updateTask(root, first, { status: 'blocked' }, never), /blocking reason/);
    assert.throws(() => updateTask(root, first, { status: 'done' }, () => false), /needs current verified evidence/);
    assert.throws(() => addTask(root, { specId: 'one', title: 'x', acceptance: ['ok'], modules: ['../secret'] }), /relative project paths/);
    updateTask(root, first, { status: 'blocked', blocker: 'waiting | for\nkey' }, never);
    assert.match(fs.readFileSync(path.join(root, 'specs/one/tasks.md'), 'utf8'), /\| T-001 \| First \| blocked \| waiting \\\| for key \|/);
    updateTask(root, first, { status: 'done' }, () => true);
    assert.equal(loadTasks(root)[0]!.blocker, undefined);
    assert.equal(nextTask(loadTasks(root))!.id, second);
  });

  it('serializes writers, reclaims a dead lock and respects a live one', async () => {
    initProject(root, 'quick'); createSpec(root, 'one');
    const { spawn } = await import('node:child_process');
    const codes = await Promise.all(Array.from({ length: 5 }, (_, index) => new Promise<number | null>(done => {
      spawn(process.execPath, [cli, 'sdd', 'task', 'add', '--project', root, '--spec', 'one', '--title', 'T' + index, '--acceptance', 'ok'], { stdio: 'ignore' }).on('close', done);
    })));
    assert.deepEqual(codes, [0, 0, 0, 0, 0]);
    assert.equal(new Set(loadTasks(root).map(task => task.id)).size, 5);
    const lock = path.join(root, '.agent-commons/sdd/.lock');
    const old = new Date(Date.now() - 60_000);
    fs.writeFileSync(lock, String(spawnSync(process.execPath, ['-e', '']).pid)); fs.utimesSync(lock, old, old);
    assert.equal(withStoreLock(root, () => 'ran'), 'ran');
    fs.writeFileSync(lock, String(process.pid)); fs.utimesSync(lock, old, old);
    assert.throws(() => withStoreLock(root, () => 'ran'), /Another process/);
  });
});

describe('SDD evidence and audit', () => {
  it('previews without executing, then gates completion on current signed evidence', async () => {
    const task = project('node -e "require(\'fs\').writeFileSync(\'node_modules.ran\',\'1\')"');
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules.ran\n');
    const preview = await verifyProject(root, { taskId: task.id });
    assert.deepEqual([preview.commands, preview.evidence.length], [['npm run test'], 0]);
    assert.equal(fs.existsSync(path.join(root, 'node_modules.ran')), false);
    assert.equal(fs.existsSync(path.join(root, '.agent-commons/sdd/integrity.key')), false);
    assert.throws(() => updateTask(root, task.id, { status: 'done' }, item => hasCurrentEvidence(root, item)), /verified evidence/);

    const result = await verifyProject(root, { taskId: task.id, run: true });
    assert.equal(result.evidence[0]!.status, 'passed', result.evidence[0]!.output);
    assert.equal(result.changedFiles, false);
    const stored = fs.readFileSync(path.join(root, '.agent-commons/sdd/validations', result.evidence[0]!.id + '.json'), 'utf8');
    assert.ok(!stored.includes(base) && !stored.includes(JSON.stringify(base).slice(1, -1)), 'no local path in evidence');
    updateTask(root, task.id, { status: 'done' }, item => hasCurrentEvidence(root, item));

    const clean = auditProject(root);
    assert.deepEqual(clean.findings, []);
    assert.equal(clean.closures[0]!.ready, true);
    assert.equal(clean.closures[0]!.requiresHumanApproval, true);
    assert.equal(auditProject(root).createdAt, clean.createdAt, 'an identical audit is not recorded twice');

    recordReview(root, 'login', 'human_approved', 'Looks right', 'Neo');
    assert.equal(auditProject(root).closures[0]!.requiresHumanApproval, false);
    recordReview(root, 'login', 'changes_requested', 'Not yet');
    assert.equal(auditProject(root).closures[0]!.requiresHumanApproval, true, 'the latest review wins');

    fs.appendFileSync(path.join(root, 'src/index.js'), '// changed\n');
    const stale = auditProject(root, { record: false });
    assert.deepEqual(stale.findings.map(item => [item.severity, item.id]), [['warning', 'stale-evidence']]);
    assert.equal(stale.closures[0]!.ready, false);
  });

  it('keeps the key, evidence, audits and logs out of Git, and the shared state in it', async () => {
    const task = project();
    await verifyProject(root, { taskId: task.id, run: true });
    updateTask(root, task.id, { status: 'done' }, item => hasCurrentEvidence(root, item));
    auditProject(root);
    recordReview(root, 'login', 'proposed', 'Looks right');
    const store = path.join(root, '.agent-commons/sdd');
    put('.agent-commons/sdd/logs/run.txt', 'x'); put('.agent-commons/sdd/debug.log', 'x');
    const review = fs.readdirSync(path.join(store, 'reviews'))[0]!;
    assert.deepEqual(publishable(), ['.gitignore', 'config.json', 'reviews/' + review, 'state.json', 'tasks.json'].map(name => '.agent-commons/sdd/' + name));
    for (const kept of ['integrity.key', 'audits', 'validations']) assert.ok(fs.existsSync(path.join(store, kept)), kept + ' stays on disk');

    // A clone receives tasks without their evidence: the audit asks for the checks again.
    for (const local of ['integrity.key', 'audits', 'validations']) fs.rmSync(path.join(store, local), { recursive: true });
    assert.deepEqual(auditProject(root, { record: false }).findings.map(item => item.id), ['missing-evidence']);
    await verifyProject(root, { taskId: task.id, run: true });
    assert.deepEqual(auditProject(root, { record: false }).findings, []);
  });

  it('separates tampering from a clone that has no key', async () => {
    const task = project();
    await verifyProject(root, { taskId: task.id, run: true });
    const key = path.join(root, '.agent-commons/sdd/integrity.key');
    const saved = fs.readFileSync(key, 'utf8');
    fs.rmSync(key);
    assert.equal(listEvidence(root)[0]!.integrityState, 'unverifiable');
    assert.equal(fs.existsSync(key), false, 'reading never creates a key');
    fs.writeFileSync(key, crypto.randomBytes(32).toString('hex'));
    assert.equal(listEvidence(root)[0]!.integrityState, 'unverifiable');
    assert.equal(hasCurrentEvidence(root, task), false);
    fs.writeFileSync(key, saved);
    const file = path.join(root, '.agent-commons/sdd/validations', listEvidence(root)[0]!.id + '.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"exitCode": 0', '"exitCode": 1'));
    assert.equal(listEvidence(root)[0]!.integrityState, 'invalid');
    assert.ok(auditProject(root, { record: false }).findings.some(item => item.id === 'invalid-evidence'));
    assert.match(execFileSync('git', ['status', '--short', '--ignored', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }), /!! \.agent-commons\/sdd\/integrity\.key/);
  });

  it('records failures and never accepts them as evidence', async () => {
    const task = project('node -e "process.exit(3)"');
    const { evidence } = await verifyProject(root, { taskId: task.id, run: true });
    assert.equal(evidence[0]!.status, 'failed');
    assert.equal(hasCurrentEvidence(root, task), false);
    await assert.rejects(verifyProject(root, { checks: ['deploy'] }), /Use checks/);
    await assert.rejects(verifyProject(root, { taskId: task.id, checks: ['lint'] }), /does not expect/);
  });

  it('reports structure and traceability problems without executing anything', () => {
    project();
    const tasks = loadTasks(root);
    tasks[0]!.requirements = ['FR-404']; tasks[0]!.modules = ['gone', '../outside']; tasks[0]!.status = 'done';
    put('.agent-commons/sdd/tasks.json', tasks);
    fs.rmSync(path.join(root, 'specs/login/trd.md'));
    const ids = auditProject(root, { record: false }).findings.map(item => item.id);
    for (const expected of ['undocumented-requirement', 'missing-module', 'unsafe-module', 'missing-evidence', 'missing-document', 'task-summary-drift']) assert.ok(ids.includes(expected), expected);
    assert.equal(fs.existsSync(path.join(root, '.agent-commons/sdd/audits')), false);
  });

  it('scrubs secrets, sensitive environment values and local paths', () => {
    const text = scrubOutput(`at ${root}/a.js ghp_${'a'.repeat(30)} value-from-env`, root, { MY_TOKEN: 'value-from-env', PATH: '/usr/bin' });
    assert.equal(text, 'at <project>/a.js [REDACTED] [REDACTED]');
  });

  it('writes a bounded brief for any registered assistant, without paths or document contents', () => {
    const task = project();
    recordHandoff(root, { summary: 'Half done', remaining: 'token=abcdef123456' }, []);
    const brief = agentBrief(root, { taskId: task.id, agent: 'gemini-cli' });
    assert.match(brief, /T-001 — Add \| sign-in/);
    assert.match(brief, /specs\/login\/prd\.md/);
    assert.match(brief, /Half done/);
    assert.ok(!brief.includes(base) && !brief.includes('abcdef123456') && !brief.includes('sign in\n'));
    assert.ok(brief.length < 4000);
    assert.match(agentBrief(root), /## Discovery/);
    assert.throws(() => agentBrief(root, { agent: 'nobody' }), /Unknown assistant/);
    assert.deepEqual(inspectProject(root).stack, ['Node.js']);
  });
});

/** Layout and signature written by Sentinel SDD 0.3, reproduced here independently of the module under test. */
function legacyProject(): void {
  put('package.json', { name: 'former', scripts: { test: 'node -e "process.exit(0)"' } });
  put('src/index.js', 'export {};\n');
  put('AGENTS.md', '# Sentinel SDD\n');
  put('specs/login/sentinel.json', { version: 1, id: 'login', mode: 'standard', createdAt: '2026-10-10T08:00:00.000Z' });
  for (const name of ['prd', 'trd', 'tests']) put(`specs/login/${name}.md`, '# ' + name + '\n\nFR-001 AC-001\n');
  put('specs/login/tasks.md', '# TASKS\n\n<!-- sentinel:task-summary:start -->\n\n| Task | Title | Status | Blocker |\n| --- | --- | --- | --- |\n| T-002 | Sign in | done |  |\n\n<!-- sentinel:task-summary:end -->\n');
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'former');
  const task = { id: 'T-002', specId: 'login', title: 'Sign in', status: 'done', dependsOn: [], requirements: ['FR-001'], acceptance: ['AC-001'], tests: ['test'], modules: ['src'], priority: 'high' };
  const store = (name: string, value: unknown): void => put('.sentinel-sdd/' + name, value);
  store('config.json', { version: '0.3.0', mode: 'standard', createdAt: '2026-10-10T08:00:00.000Z', adapters: ['codex'], detectedStack: ['Node.js'] });
  store('tasks.json', [task]);
  store('state.json', { version: 1, updatedAt: '2026-10-10T09:00:00.000Z', sessions: [{ at: '2026-10-10T09:00:00.000Z', summary: 'Former handoff', decisions: 'Keep it' }] });
  store('audits/2026-10-10T09-00-00-000Z.json', { version: 1, createdAt: '2026-10-10T09:00:00.000Z', findings: [], closures: [] });
  store('reviews/2026-10-10T09-00-00-000Z-login.json', { specId: 'login', outcome: 'proposed', summary: 'ok', reviewedAt: '2026-10-10T09:00:00.000Z' });
  store('agents/qa-engineer.md', '# customized\n'); store('README.md', 'generated\n'); store('.gitignore', 'backups/\nintegrity.key\n'); store('backups/snapshot-x/old.json', {});
  const key = crypto.randomBytes(32);
  store('integrity.key', key.toString('hex') + '\n');
  const record: Record<string, unknown> = { version: 2, id: '2026-10-10T09-00-00-000Z-test', specId: 'login', taskId: 'T-002', requirements: ['FR-001'], acceptance: ['AC-001'], check: 'test',
    command: ['npm', 'run', 'test'], cwd: 'C:\\old', packageManager: { name: 'npm', resolvedVersion: '11.0.0', via: 'fallback' }, status: 'passed', startedAt: '2026-10-10T08:59:59.000Z',
    finishedAt: '2026-10-10T09:00:00.000Z', durationMs: 1000, exitCode: 0, output: 'ok', projectFingerprint: projectFingerprint(root), provenance: 'sentinel-engine' };
  const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object'
    ? `{${Object.keys(value).sort((a, b) => a.localeCompare(b)).map(name => `${JSON.stringify(name)}:${canonical((value as Record<string, unknown>)[name])}`).join(',')}}` : JSON.stringify(value);
  store('validations/2026-10-10T09-00-00-000Z-test.json', { ...record, integrity: { algorithm: 'hmac-sha256', tag: crypto.createHmac('sha256', key).update(canonical(record)).digest('hex') } });
  store('validations/2026-10-10T08-00-00-000Z-test.json', { version: 1, id: 'v1', check: 'test', command: [], status: 'passed', startedAt: '', finishedAt: '2026-10-10T08:00:00.000Z', durationMs: 1, output: '' });
}

describe('Sentinel SDD migration', () => {
  it('previews, backs up and copies without touching the source, and keeps evidence valid', () => {
    legacyProject();
    const ctx = createEnvironmentContext({ homeDir: home });
    const source = path.join(root, '.sentinel-sdd');
    const before = tree(source);
    const specs = tree(path.join(root, 'specs'));
    assert.equal(projectState(root), 'legacy');
    assert.throws(() => loadTasks(root), /sdd migrate/);
    assert.throws(() => initProject(root, 'quick'), /sdd migrate/);

    const plan = previewMigration(root);
    assert.equal(plan.status, 'ready');
    assert.deepEqual(plan.counts, { specs: 1, tasks: 1, handoffs: 1, validations: 2, audits: 1, reviews: 1 });
    assert.deepEqual(plan.leftOut.sort(), ['.gitignore', 'README.md', 'agents']);
    assert.ok(plan.notes.some(note => note.includes('AGENTS.md')));
    assert.equal(fs.existsSync(path.join(root, '.agent-commons')), false, 'a preview writes nothing');
    assert.equal(fs.existsSync(ctx.commonsDir), false);
    assert.throws(() => applyMigration(ctx, root, 'f'.repeat(64)), /Preview the migration again/);

    const done = applyMigration(ctx, root, plan.revision);
    assert.equal(done.status, 'migrated');
    assert.deepEqual(tree(source), before);
    assert.deepEqual(tree(path.join(root, 'specs')), specs);
    const backup = path.join(ctx.backupsDir, 'sdd', done.backup!);
    assert.equal(fs.readFileSync(path.join(backup, 'agents/qa-engineer.md'), 'utf8'), '# customized\n');
    assert.ok(fs.existsSync(path.join(backup, 'integrity.key')));

    assert.deepEqual(publishable().filter(name => /key|audits|validations/.test(name)), [], 'migrated history stays local');

    // The former folder and CLI can go: state, history and signed evidence stand alone.
    assert.equal(previewMigration(root).status, 'migrated');
    assert.equal(applyMigration(ctx, root, '').status, 'migrated');
    fs.rmSync(source, { recursive: true });
    assert.equal(previewMigration(root).status, 'migrated');
    assert.equal(loadState(root).sessions[0]!.decisions, 'Keep it');
    assert.deepEqual(listEvidence(root).map((item: ValidationEvidence) => item.integrityState), ['verified', 'legacy']);
    assert.equal(hasCurrentEvidence(root, loadTasks(root)[0]!), true);
    const audit = auditProject(root);
    assert.deepEqual(audit.findings.map(item => item.id), ['legacy-evidence']);
    assert.equal(audit.closures[0]!.ready, true);
  });

  it('reports later edits by the old CLI instead of merging or overwriting', () => {
    legacyProject();
    const ctx = createEnvironmentContext({ homeDir: home });
    applyMigration(ctx, root, previewMigration(root).revision);
    const native = tree(path.join(root, '.agent-commons'));
    put('.sentinel-sdd/tasks.json', []);
    assert.equal(previewMigration(root).status, 'diverged');
    assert.throws(() => applyMigration(ctx, root, ''), /changed after the migration/);
    assert.deepEqual(tree(path.join(root, '.agent-commons')), native);
  });

  it('refuses malformed, linked or newer sources before writing', () => {
    legacyProject();
    const refuse = (pattern: RegExp): void => {
      assert.throws(() => previewMigration(root), pattern);
      assert.equal(fs.existsSync(path.join(root, '.agent-commons')), false);
    };
    const tasks = fs.readFileSync(path.join(root, '.sentinel-sdd/tasks.json'), 'utf8');
    put('.sentinel-sdd/tasks.json', '{broken'); refuse(/not valid JSON/);
    put('.sentinel-sdd/tasks.json', [{ id: 'T-1' }]); refuse(/missing or malformed fields/);
    put('.sentinel-sdd/tasks.json', tasks);
    link(home, path.join(root, '.sentinel-sdd/validations/linked')); refuse(/link was found/);
    fs.unlinkSync(path.join(root, '.sentinel-sdd/validations/linked'));
    put('.sentinel-sdd/config.json', { version: '1.0.0', mode: 'quick' }); refuse(/unsupported version/);
  });

  it('keeps project backups away from "restore latest"', () => {
    const ctx = createEnvironmentContext({ homeDir: home });
    fs.mkdirSync(ctx.commonsDir, { recursive: true });
    const agents = createFullBackup(ctx);
    initProject(root, 'quick');
    assert.equal(backupSddData(ctx, root).files, 4);
    assert.equal(restoreBackup(ctx).id, agents.id);
  });

  it('restores a project by copying its backup, evidence included', async () => {
    const ctx = createEnvironmentContext({ homeDir: home });
    const task = project();
    await verifyProject(root, { taskId: task.id, run: true });
    const store = path.join(root, '.agent-commons/sdd');
    const before = tree(store);
    const { directory } = backupSddData(ctx, root);
    fs.rmSync(store, { recursive: true });
    fs.cpSync(directory, store, { recursive: true });
    fs.rmSync(path.join(store, 'backup.json'));
    assert.deepEqual(tree(store), before);
    assert.equal(hasCurrentEvidence(root, loadTasks(root)[0]!), true);
  });

  it('imports the former project list and lists leftovers read-only', () => {
    const ctx = createEnvironmentContext({ homeDir: home });
    put('.sentinel-sdd/projects.json', { version: 1, projects: [root, path.join(base, 'gone')] }, home);
    put('.claude/skills/sentinel-sdd/SKILL.md', 'x', home);
    assert.deepEqual(importLegacyProjects(ctx), [root]);
    assert.deepEqual(importLegacyProjects(ctx), []);
    const found = legacyLeftovers(ctx, { PATH: '' });
    assert.deepEqual(found.map(item => path.relative(home, item).split(path.sep).join('/')), ['.claude/skills/sentinel-sdd', '.sentinel-sdd']);
    assert.ok(found.every(item => fs.existsSync(item)));
  });
});

describe('SDD project list and CLI', () => {
  it('registers explicit project folders only', () => {
    const ctx = createEnvironmentContext({ homeDir: home });
    for (const bad of ['relative', home, base, path.parse(base).root, path.join(base, 'missing'), '//server/share']) assert.throws(() => addProject(ctx, bad));
    const added = addProject(ctx, root);
    assert.equal(addProject(ctx, root).id, added.id);
    assert.equal(listProjects(ctx).length, 1);
    assert.equal(resolveProject(ctx, added.id), root);
    assert.throws(() => resolveProject(ctx, root), /Open this project/);
    fs.renameSync(root, root + '-moved');
    assert.equal(listProjects(ctx)[0]!.state, 'unavailable');
    assert.equal(removeProject(ctx, added.id), true);
    fs.renameSync(root + '-moved', root);
  });

  it('runs the documented flow and rejects ignored options', () => {
    put('package.json', { scripts: { test: 'node -e "process.exit(0)"' } });
    const run = (args: string[], input?: string) => {
      const result = spawnSync(process.execPath, [cli, 'sdd', ...args, '--home', home], { cwd: root, encoding: 'utf8', input: input ?? '' });
      return { code: result.status, out: result.stdout, err: result.stderr };
    };
    assert.match(run(['--help']).out, /Usage: agent-commons sdd/);
    assert.match(run(['status']).out, /optional/);
    assert.equal(run(['init', '--mode', 'quick']).code, 0);
    assert.equal(run(['spec', 'new', 'fix-label']).code, 0);
    const shown = JSON.parse(run(['spec', 'show', 'fix-label', 'tests', '--json']).out) as { sha256: string };
    assert.equal(run(['spec', 'save', 'fix-label', 'tests', '--expected-sha256', shown.sha256], '# Tests\n\nFR-001, AC-001\n').code, 0);
    assert.match(run(['task', 'add', '--spec', 'fix-label', '--title', 'Fix', '--acceptance', 'Readable, even on mobile']).out, /T-001/);
    assert.deepEqual(loadTasks(root)[0]!.acceptance, ['Readable, even on mobile']);
    assert.equal(run(['task', 'set', 'T-001', '--status', 'done']).code, 1);
    assert.match(run(['verify', '--task', 'T-001']).out, /Would run: npm run test/);
    assert.equal(run(['verify', '--task', 'T-001', '--run']).code, 0);
    assert.equal(run(['task', 'set', 'T-001', '--status', 'done']).code, 0);
    assert.equal(run(['audit', '--dry-run']).code, 0);
    assert.equal((JSON.parse(run(['status', '--json']).out) as { tasks: { done: number } }).tasks.done, 1);
    for (const args of [['audit', '--run'], ['spec', 'delete', 'x'], ['status', 'extra'], ['unknown']]) assert.equal(run(args).code, 1, args.join(' '));
    assert.doesNotMatch(run(['spec', 'show', 'absent']).err, new RegExp(base.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  });
});
