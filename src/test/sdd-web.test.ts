import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createEnvironmentContext } from '../index.js';
import { startWebServer, type WebInstance } from '../web/server.js';
import { renderWebUi } from '../web/ui.js';

describe('Specifications in the Skill Hub', () => {
  let base: string, root: string, instance: WebInstance, csrf: string;
  beforeEach(async () => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'commons-sdd-web-')));
    root = path.join(base, 'app');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"node -e 0"}}');
    instance = await startWebServer({ port: 0, context: createEnvironmentContext({ homeDir: path.join(base, 'home') }) });
    csrf = /name="csrf-token" content="([a-f0-9]+)"/.exec(await (await fetch(instance.url)).text())![1]!;
  });
  afterEach(async () => { await instance.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(instance.url + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-commons-csrf': csrf, ...headers }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() as Record<string, any> };
  };
  const get = async (url: string) => {
    const response = await fetch(instance.url + url);
    return { status: response.status, data: await response.json() as Record<string, any> };
  };

  it('reaches registered projects only, behind the existing CSRF, Origin and approval checks', async () => {
    assert.deepEqual((await get('/api/sdd')).data, { projects: [] });
    assert.equal((await get('/api/sdd/project?id=' + encodeURIComponent(root))).status, 400);
    const add = { action: 'sdd-project-add', path: root };
    assert.equal((await post('/api/action', add, { 'x-agent-commons-csrf': 'bad' })).status, 403);
    assert.equal((await post('/api/action', add, { origin: 'http://evil.invalid' })).status, 403);
    assert.equal((await post('/api/sdd/document', {}, { 'x-agent-commons-csrf': 'bad' })).status, 403);
    const missing = await post('/api/action', { action: 'sdd-project-add', path: path.join(base, 'private-name') });
    assert.equal(missing.data['error'], 'Choose an existing physical project directory.');
    const id = (await post('/api/action', add)).data['project'].id as string;
    assert.match((await post('/api/action', { action: 'sdd-init', project: id, mode: 'quick' })).data['error'], /approval/);
    assert.equal(fs.existsSync(path.join(root, '.agent-commons')), false);
    assert.equal((await post('/api/action', { action: 'sdd-init', project: id, mode: 'quick', approved: true })).status, 200);
    assert.match((await post('/api/action', { action: 'sdd-verify', project: id })).data['error'], /approval/);
  });

  it('edits documents larger than the action limit and detects conflicts', async () => {
    const id = (await post('/api/action', { action: 'sdd-project-add', path: root })).data['project'].id as string;
    await post('/api/action', { action: 'sdd-init', project: id, mode: 'standard', approved: true });
    await post('/api/action', { action: 'sdd-spec-new', project: id, spec: 'login', mode: 'standard' });
    const url = `/api/sdd/document?id=${id}&spec=login&document=prd`;
    const opened = (await get(url)).data;
    const save = (content: string) => post('/api/sdd/document', { project: id, spec: 'login', document: 'prd', expectedSha256: opened['sha256'], content });
    const large = '# PRD\n' + 'ligne « accentuée »\n'.repeat(3000);
    assert.equal((await save(large)).status, 200);
    assert.equal((await get(url)).data['content'], large);
    assert.match((await save('again')).data['error'], /changed since it was opened/);
    assert.equal((await get(`/api/sdd/document?id=${id}&spec=..&document=prd`)).status, 400);
    const task = await post('/api/action', { action: 'sdd-task-add', project: id, spec: 'login', title: '<img src=x>', requirements: 'FR-001\nFR-002', acceptance: 'AC-001', tests: 'test', modules: 'package.json' });
    assert.deepEqual(task.data['requirements'], ['FR-001', 'FR-002']);
    const view = (await get('/api/sdd/project?id=' + id)).data;
    assert.equal(view['tasks'].length, 1);
    assert.equal('output' in (view['evidence'][0] ?? {}), false);
    assert.ok(!(await get(`/api/sdd/brief?id=${id}&task=T-001`)).data['brief'].includes(base));
  });

  it('ships one valid script, no HTML injection sink and complete placeholders', () => {
    const page = renderWebUi('nonce', 'token');
    assert.match(page, /data-page="sdd" aria-controls="page-sdd"/);
    assert.match(page, /id="page-sdd"/);
    assert.doesNotMatch(page, /__SDD_/);
    const script = /<script nonce="nonce">([\s\S]*?)<\/script>/.exec(page)![1]!;
    assert.doesNotThrow(() => new vm.Script(script));
    assert.doesNotMatch(script.slice(script.indexOf('function specifications')), /innerHTML|insertAdjacentHTML|outerHTML/);
  });
});
