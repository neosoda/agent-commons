import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { runList } from '../commands/list.js';
import { runDoctor } from '../commands/doctor.js';
import { runSync } from '../commands/sync.js';
import { detectAgents } from '../agents/detector.js';
import { discoverCentralSkills } from '../sync/skills.js';
import { readPublicCatalog, searchPublicCatalog } from '../commands/public-catalog.js';
import { verifyCatalogSkills } from '../commands/skill-verify.js';
import { installCatalogSkill, updateCatalogSkill, uninstallCatalogSkill, previewCatalogInstall, previewCatalogUpdate, previewCatalogUninstall } from '../commands/skill-install.js';
import { readSavedProfiles, saveAgentProfile, clearAgentProfile, runSavedProfilesSync } from '../commands/saved-profiles.js';
import { createFullBackup, listBackups, restoreBackup } from '../core/backup.js';
import { createEnvironmentContext } from '../core/context.js';
import type { EnvironmentContext, SyncReport } from '../types.js';
import { renderWebUi } from './ui.js';
import { applyMissionWebAction, getMissionView, listMissionViews, readMissionVisualArtifact, type MissionWebAction } from './mission-api.js';
import { SddError } from '../sdd/model.js';
import { applySddAction, isSddAction, readSdd } from './sdd-api.js';
import { applyMcpEdit, mcpEditorOverview, previewMcpEdit, type McpEditorRequest } from './mcp-editor.js';
import { syncInputRevision, type SyncPreviewKind } from './sync-revision.js';
import {
  applyConfigureHundredX,
  applyHundredX,
  diagnoseHundredX,
  EXECUTION_PROFILES,
  inspectHundredX,
  isExecutionProfile,
  previewConfigureHundredX,
  previewHundredX,
  type HundredXOperation
} from '../extensions/hundredx.js';
import { inspectMcpControlCenter, previewMcpProfile, saveMcpProfile, deleteMcpProfile, runMcpProfileSync } from '../mcp/control-center.js';
import { inspectManagedMcps, previewManagedMcp, applyManagedMcp } from '../mcp/extension-manager.js';
import {previewMcpProvision,applyMcpProvision} from '../mcp/extension-provision.js';
import {inspectXerj,previewXerjRoots,saveXerjRoots,startXerj,stopXerj,indexXerj,searchXerj,removeXerj} from '../mcp/xerj-operations.js';

const IDENTIFIER = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SNAPSHOT = /^snapshot-\d{8}-\d{6}-[a-f0-9]{6}$/;
const MAX_BODY = 16 * 1024;
/** Specification documents only: 128 KB of Markdown plus JSON escaping. */
const MAX_DOCUMENT_BODY = 512 * 1024;
type JsonValue = Record<string, unknown>;
export interface WebOptions {
  context?: EnvironmentContext;
  port?: number;
  openBrowser?: boolean;
}
export interface WebInstance {
  server: http.Server;
  url: string;
  close(): Promise<void>;
}
function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
function object(value: unknown): value is JsonValue {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function checkedId(value: unknown): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value) || value.length > 100) {
    throw new Error('Invalid skill or agent identifier.');
  }
  return value;
}
function checkedMcpId(value: unknown): string {
  if (typeof value !== 'string' || value.length > 128 ||
      !/^[A-Za-z0-9._-]+$/.test(value) || ['.','..','__proto__','constructor','prototype'].includes(value)) {
    throw new Error('Invalid MCP server identifier.');
  }
  return value;
}
function checkedSnapshot(value: unknown): string {
  if (typeof value !== 'string' || !SNAPSHOT.test(value)) {
    throw new Error('Invalid snapshot identifier.');
  }
  return value;
}
function checkedList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 512 ||
      !value.every(id => typeof id === 'string' && id.length <= 100 && IDENTIFIER.test(id))) {
    throw new Error('Invalid profile selection.');
  }
  return value as string[];
}
function requireApproval(body: JsonValue): void {
  if (body.approved !== true) throw new Error('Explicit approval is required.');
}
/**
 * The CLI may print diagnostic paths for its local operator. HTTP responses do not:
 * a web page must not accidentally expose a home path, API token, or arbitrary FS error.
 */
/**
 * HTTP error output is deliberately fail-closed. Filesystem, parsing, Git and
 * dependency errors can carry arbitrary user data in their messages, including
 * secrets not recognizable by regex-based scrubbers. Only fixed, known-safe
 * diagnostics may be sent to the browser.
 */
const PUBLIC_ERRORS = new Set([
  'Invalid skill or agent identifier.',
  'Invalid MCP server identifier.',
  'Invalid snapshot identifier.',
  'Invalid profile selection.',
  'Explicit approval is required.',
  'Only application/json is accepted.',
  'Request body too large.',
  'Malformed JSON request.',
  'Expected a JSON object.',
  'Snapshot does not exist.',
  'Sync preview reported errors; refusing to apply.',
  'Full sync preview reported errors; refusing to apply.',
  'A valid preview revision is required to apply.',
  'MCP manifest changed since preview. Refresh and retry.',
  'MCP manifest changed during the backup. Refresh and retry.',
  'MCP server already exists.',
  'MCP server does not exist.',
  'Unknown MCP editor action.',
  'Only agent routing and enabled status may be edited.',
  'Invalid enabled status.',
  'Invalid or duplicate agent selection.',
  'Choose installed skill-compatible agents only.',
  'Choose a skill from the physical shared library.',
  'An agent cannot be both included and excluded.',
  'Invalid MCP configuration.',
  'Unsupported MCP configuration field.',
  'Choose stdio, http or sse transport.',
  'stdio requires a command and no URL.',
  'Invalid command arguments.',
  'Remote MCP requires a URL and no command arguments.',
  'Use an HTTP(S) URL without embedded credentials, query or fragments.',
  'Invalid environment variables.',
  'Only environment-variable references are accepted. Never paste plaintext secrets.',
  'Delete does not accept replacement fields.',
  'Existing commands and secrets cannot be replaced in the routing editor.',
  'MCP servers must be an object.',
  'Duplicate JSONC properties are not safe to edit.',
  'Ambiguous manifest: both mcpServers and servers exist.',
  'Existing MCP server configuration is malformed.',
  'Shared MCP file is too large for safe editing.',
  'Shared MCP file is linked or invalid.',
  'Shared MCP directory is linked or invalid.',
  'Home directory must be physical.',
  'Workspace changed since preview. Preview again before applying.',
  'Synchronization preview expired or missing. Preview again before applying.',
  'Workspace too large for safe synchronization preview.',
  'MCP profile changed since preview.',
  'MCP profile preview required.',
  'Invalid custom MCP profile name.',
  'Invalid MCP profile selection.',
  'Invalid MCP profile.',
  'Unknown MCP profile.',
  'Cannot combine untrusted OSINT and sensitive infrastructure MCP.',
  'MCP profile references unconfigured server.',
  'Central MCP configuration is invalid.',
  'MCP profile targets unavailable clients.',
  'Selected MCP client configuration is invalid.',
  'No configured MCP servers match this profile.',
  'Unsafe MCP package store.', 'Invalid managed MCP receipt.', 'Unknown reviewed MCP package.',
  'MCP requires manual installation or upstream review.', 'No vetted MCP package entry point.',
  'Node.js npm CLI is required to install this MCP.', 'MCP package manager failed.',
  'MCP package installation timed out.', 'Required MCP package manager is unavailable.',
  'Reviewed MCP entry point not present after installation.', 'Unknown MCP package operation.',
  'MCP package already exists.', 'MCP package is not managed by Agent Commons.',
  'Managed MCP package folder is missing or unsafe.', 'Unsafe managed MCP package path.',
  'MCP package is already at reviewed version.', 'MCP package preview required.',
  'MCP package changed since preview.',
  'MCP requires manual client provisioning.', 'Install a healthy reviewed MCP package first.',
  'Choose at least one compatible MCP client.', 'Choose installed MCP clients only.',
  'Invalid MCP directory selection.', 'This MCP does not need directory access.',
  'This MCP requires explicitly selected directories.', 'Choose absolute local MCP directories.',
  'Choose existing, non-root, physical MCP directories.', 'Network MCP directories require manual configuration.',
  'Duplicate MCP directory.', 'Managed MCP binary is missing.',
  'Invalid XERJ indexing roots.', 'Invalid XERJ indexing root.',
  'XERJ root must be an existing physical directory.', 'Network XERJ roots are not supported.',
  'XERJ root would include private Agent Commons data or the home directory.',
  'Sensitive XERJ roots are not accepted.', 'XERJ roots changed since preview.',
  'Too many XERJ indexing roots.', 'Duplicate XERJ indexing root.',
  'XERJ roots preview required.', 'XERJ indexing root is not approved.',
  'XERJ binary is not installed or detectable.', 'XERJ node is not healthy.',
  'XERJ indexing failed or requires operator approval; see local CLI.',
  'Invalid XERJ search query.', 'XERJ search failed.', 'XERJ index removal failed.',
  'XERJ failed to become healthy on loopback.', 'XERJ local process is already managed.',
  'A local XERJ endpoint already exists; refusing to take ownership.',
  'Only a XERJ process started by this web session can be stopped.',
  'Unsafe XERJ directory.', 'Unsafe XERJ data directory.', 'Unsafe XERJ roots file.',
  'Invalid XERJ roots configuration.', 'Oversized XERJ roots file.', 'XERJ command timed out.',
  'XERJ output exceeded safe limit.', 'XERJ command could not start.',
  'XERJ node stop timed out; data directory preserved.',
  'Invalid mission job identifier.', 'Invalid mission parameters.',
  'Invalid mission scheduling.', 'Invalid mission profile.', 'Invalid mission artifact path.',
  'Mission artifact not found.', 'Mission is not currently running.',
  'Unsupported mission action.',
  'Unknown 100x extension operation.', '100x extension already exists.',
  '100x extension is not managed by Agent Commons.', 'Unsafe 100x extension path.',
  '100x preview required.', '100x state changed since preview.',
  'Unsafe 100x extension storage path.', 'Invalid 100x installation receipt.',
  '100x release download failed.', '100x release SHA-256 verification failed.',
  '100x release archive exceeded size limit.', '100x release redirected to an untrusted host.',
  'Execution profile must be lite, standard or deep.', 'Unsafe 100x configuration directory.',
  'Unsafe 100x configuration file.', 'Invalid 100x configuration JSON.',
  '100x configuration preview required.', '100x configuration changed since preview.',
  'No 100x skills are installed in the shared library.'
]);
function publicError(error: unknown, _ctx: EnvironmentContext): string {
  const message = error instanceof Error ? error.message : '';
  if (PUBLIC_ERRORS.has(message)) return message;
  // SddError text is fixed and holds validated identifiers only (see sdd/model.ts).
  if (error instanceof SddError) return message;
  if (message === 'Restore failed and rollback was incomplete. Original data remains in restore staging folders.') {
    return 'Restore failed and rollback was incomplete. Preserve the local restore staging folders; see README for recovery.';
  }
  if (message.startsWith('MCP save failed and rollback failed. Recover using snapshot ')) {
    return 'MCP save failed and recovery was incomplete. See local backup instructions.';
  }
  return 'Local operation failed. Check Agent Commons CLI diagnostics for details.';
}
async function readJson(req: IncomingMessage, limit = MAX_BODY): Promise<JsonValue> {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
    throw new Error('Only application/json is accepted.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += bytes.length;
    if (size > limit) {
      throw new Error('Request body too large.');
    }
    chunks.push(bytes);
  }
  let data: unknown;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new Error('Malformed JSON request.'); }
  if (!object(data)) throw new Error('Expected a JSON object.');
  return data;
}
function summarize(report: SyncReport, ctx: EnvironmentContext): object {
  return {
    dryRun: report.dryRun, snapshotId: report.snapshotId, rolledBack: report.rolledBack,
    detectedAgentsCount: report.detectedAgentsCount,
    skillResults: report.skillResults.map(x => ({
      agentId: x.agentId, skillName: x.skillName, action: x.action
    })),
    mcpResults: report.mcpResults.map(x => ({
      agentId: x.agentId, serverName: x.serverName, action: x.action
    })),
    errors: report.errors.map(error => publicError(error, ctx))
  };
}
function safeState(ctx: EnvironmentContext): unknown {
  const warnings: string[] = [];
  let profiles: ReturnType<typeof readSavedProfiles> = { version: 1, profiles: {} };
  let integrity: ReturnType<typeof verifyCatalogSkills> = { healthy: false, scanned: 0, results: [] };
  try { profiles = readSavedProfiles(ctx); }
  catch (err) { warnings.push('Profiles unavailable: ' + publicError(err, ctx)); }
  try { integrity = verifyCatalogSkills(ctx); }
  catch (err) { warnings.push('Integrity unavailable: ' + publicError(err, ctx)); }
  const inventory = runList(ctx);
  // Intentionally omit local filesystem paths, MCP credentials and complete native configs.
  return {
    inventory: {
      centralSkills: inventory.centralSkills,
      centralMcpServers: inventory.centralMcpServers,
      agents: inventory.agents,
      backups: inventory.backups
    },
    catalog: searchPublicCatalog(ctx).map(skill => ({
      id: skill.id, name: skill.name, description: skill.description,
      author: skill.author, category: skill.category, tags: skill.tags,
      source: skill.source, license: skill.license,
      licenseEvidence: skill.licenseEvidence, ref: skill.ref,
      lifecycle: skill.lifecycle ?? 'active', installed: skill.installed
    })),
    categories: readPublicCatalog().categories,
    profiles, integrity, warnings
  };
}
function openLocalBrowser(url: string): void {
  const platform = process.platform;
  const command = platform === 'win32' ? 'rundll32.exe' : platform === 'darwin' ? 'open' : 'xdg-open';
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => { /* Headless environments can open the printed URL manually. */ });
  child.unref();
}

/**
 * Local-only app: binds to 127.0.0.1, rejects foreign Host / Origin headers,
 * uses a random per-process CSRF token, no CORS, no external assets and no telemetry.
 */
export async function startWebServer(options: WebOptions = {}): Promise<WebInstance> {
  const port = options.port ?? 4173;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid web port.');
  const ctx = options.context ?? createEnvironmentContext();
  const csrf = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(18).toString('base64');
  let mutating = false;
  let origin = '';
  // One-time, short-lived approvals bound to an exact filesystem/plan snapshot.
  // Kept only in this process; restart invalidates outstanding confirmations.
  const syncTickets = new Map<string, {kind: SyncPreviewKind; scope: string; revision: string; plan: string; expires: number}>();
  const previewSync = (kind: SyncPreviewKind, run: () => SyncReport, scope = ''): {previewToken:string; report:object} => {
    const revision = syncInputRevision(ctx, kind);
    const report = run();
    if (revision !== syncInputRevision(ctx, kind)) {
      throw new Error('Workspace changed since preview. Preview again before applying.');
    }
    const summary = summarize(report, ctx);
    for (const [key, ticket] of syncTickets) {
      if (ticket.expires < Date.now()) syncTickets.delete(key);
    }
    if (syncTickets.size >= 32) syncTickets.delete(syncTickets.keys().next().value!);
    const previewToken = crypto.randomBytes(24).toString('hex');
    syncTickets.set(previewToken, {
      kind, scope, revision, plan: JSON.stringify(summary), expires: Date.now() + 5 * 60 * 1000
    });
    return {previewToken, report: summary};
  };
  const checkSyncTicket = (kind: SyncPreviewKind, body: JsonValue, run: () => SyncReport, scope = ''): SyncReport => {
    const token = body.previewToken;
    if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) {
      throw new Error('Synchronization preview expired or missing. Preview again before applying.');
    }
    const ticket = syncTickets.get(token);
    syncTickets.delete(token); // A confirmation is single-use, including on failed validation.
    if (!ticket || ticket.kind !== kind || ticket.scope !== scope || ticket.expires < Date.now()) {
      throw new Error('Synchronization preview expired or missing. Preview again before applying.');
    }
    const revision = syncInputRevision(ctx, kind);
    if (revision !== ticket.revision) {
      throw new Error('Workspace changed since preview. Preview again before applying.');
    }
    const report = run();
    if (JSON.stringify(summarize(report, ctx)) !== ticket.plan ||
        syncInputRevision(ctx, kind) !== ticket.revision) {
      throw new Error('Workspace changed since preview. Preview again before applying.');
    }
    return report;
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; " +
      "script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; img-src 'self' data:");
    try {
      const host = req.headers.host;
      const actualPort = (server.address() as { port: number } | null)?.port ?? port;
      if (host !== '127.0.0.1:' + actualPort && host !== 'localhost:' + actualPort) {
        json(res, 403, { error: 'Invalid local Host.' }); return;
      }
      const base = 'http://' + host;
      const suppliedOrigin = req.headers.origin;
      if (suppliedOrigin && suppliedOrigin !== base) {
        json(res, 403, { error: 'Cross-origin requests are blocked.' }); return;
      }
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        json(res, 403, { error: 'Cross-site requests are blocked.' }); return;
      }
      const path = new URL(req.url ?? '/', base);
      if (req.method === 'GET' && path.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderWebUi(nonce, csrf));
        return;
      }
      if (req.method === 'GET' && path.pathname === '/api/missions') {
        json(res, 200, listMissionViews(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mission') {
        json(res, 200, getMissionView(ctx, path.searchParams.get('id') ?? '')); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mission-artifact') {
        const artifact = readMissionVisualArtifact(
          ctx,
          path.searchParams.get('jobId') ?? '',
          path.searchParams.get('path') ?? ''
        );
        res.writeHead(200, { 'Content-Type': artifact.contentType });
        res.end(artifact.data);
        return;
      }
      if (req.method === 'GET' && path.pathname === '/api/100x') {
        json(res, 200, {
          extension: inspectHundredX(ctx),
          profiles: Object.values(EXECUTION_PROFILES),
          diagnostics: diagnoseHundredX(ctx)
        });
        return;
      }
      if (req.method === 'GET' && path.pathname === '/api/100x-preview') {
        const op = path.searchParams.get('op') as HundredXOperation;
        const includeSkills = path.searchParams.get('skills') !== '0';
        json(res, 200, { plan: previewHundredX(ctx, op, { includeSkills }) });
        return;
      }
      if (req.method === 'GET' && (path.pathname === '/api/sdd' || path.pathname.startsWith('/api/sdd/'))) {
        json(res, 200, readSdd(ctx, path.pathname, path.searchParams)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/state') {
        json(res, 200, safeState(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mcp-center') {
        json(res, 200, inspectMcpControlCenter(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/xerj') {
        json(res,200,await inspectXerj(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mcp-packages') {
        json(res, 200, inspectManagedMcps(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mcp-package-preview') {
        const id = checkedId(path.searchParams.get('id'));
        const operation = path.searchParams.get('op') as 'install'|'update'|'repair'|'uninstall';
        json(res, 200, {plan: previewManagedMcp(ctx,id,operation)}); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/mcp') {
        json(res, 200, mcpEditorOverview(ctx)); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/doctor') {
        const doctor = runDoctor(ctx);
        // Do not expose native configuration paths or filesystem errors over HTTP.
        const issues: string[] = [];
        if (!doctor.linkCapabilityVerified) issues.push('Filesystem link capability check failed.');
        if (doctor.centralMcpStatus === 'corrupted') issues.push('Shared MCP manifest is invalid.');
        for (const agent of doctor.agents.filter(agent => agent.installed)) {
          if (agent.brokenLinksCount) issues.push(agent.name + ': ' + agent.brokenLinksCount + ' broken skill links.');
          if (agent.conflictSkillsCount) issues.push(agent.name + ': ' + agent.conflictSkillsCount + ' skill conflicts.');
          if (agent.mcpStatus === 'corrupted') issues.push(agent.name + ': MCP configuration is invalid.');
        }
        // Sanitized warnings: server/skill names and statuses only, never commands, paths or env.
        const agentNames = new Map(doctor.agents.map(agent => [agent.id, agent.name]));
        const warnings: string[] = [];
        for (const m of doctor.mcpLaunch) {
          if (!['missing-command', 'missing-script', 'invalid'].includes(m.status)) continue;
          const scope = m.scope === 'central' ? 'Shared MCP manifest' : (agentNames.get(m.scope) ?? m.scope);
          warnings.push(scope + ': MCP "' + m.server + '" cannot start (' +
            (m.status === 'missing-script' ? 'script missing' : m.status === 'invalid' ? 'no command' : 'executable not found') + ').');
        }
        for (const s of doctor.skillLint.filter(s => s.errors.length)) {
          warnings.push('Skill "' + s.skill + '" has invalid SKILL.md metadata and will be rejected by some clients.');
        }
        json(res, 200, { healthy: doctor.healthy && issues.length === 0,
          linkStrategy: doctor.linkStrategy, linkCapabilityVerified: doctor.linkCapabilityVerified,
          centralMcpStatus: doctor.centralMcpStatus,
          agents: doctor.agents.map(agent => ({ id: agent.id, name: agent.name,
            installed: agent.installed, brokenLinksCount: agent.brokenLinksCount,
            conflictSkillsCount: agent.conflictSkillsCount, mcpStatus: agent.mcpStatus,
            skillMetadataTokens: agent.skillMetadataTokens })),
          issues, warnings }); return;
      }
      if (req.method === 'GET' && path.pathname === '/api/preview') {
        const id = checkedId(path.searchParams.get('id'));
        const op = path.searchParams.get('op');
        const preview = op === 'install' ? await previewCatalogInstall(ctx, id) :
          op === 'update' ? await previewCatalogUpdate(ctx, id) :
          op === 'uninstall' ? previewCatalogUninstall(ctx, id) : null;
        if (!preview) { json(res, 400, { error: 'Unknown preview action.' }); return; }
        // Never expose local absolute target paths in API responses.
        const { target: _target, ...publicPreview } = preview;
        json(res, 200, { preview: publicPreview }); return;
      }
      const savesDocument = path.pathname === '/api/sdd/document';
      if (req.method !== 'POST' || (path.pathname !== '/api/action' && !savesDocument)) {
        json(res, 404, { error: 'Not found.' }); return;
      }
      if (req.headers['x-agent-commons-csrf'] !== csrf) {
        json(res, 403, { error: 'Missing or invalid CSRF token.' }); return;
      }
      if (mutating) { json(res, 409, { error: 'An operation is already running.' }); return; }
      mutating = true;
      try {
        const body = await readJson(req, savesDocument ? MAX_DOCUMENT_BODY : MAX_BODY);
        const action = body.action;
        if (savesDocument) {
          json(res, 200, await applySddAction(ctx, { ...body, action: 'sdd-document-save' })); return;
        }
        if (isSddAction(action)) {
          json(res, 200, await applySddAction(ctx, body)); return;
        }
        if (typeof action === 'string' && [
          'mission-enqueue', 'mission-pause', 'mission-cancel', 'mission-requeue'
        ].includes(action)) {
          requireApproval(body);
          json(res, 200, applyMissionWebAction(ctx, body as unknown as MissionWebAction)); return;
        }
        if (action === '100x-apply') {
          requireApproval(body);
          const operation = body.operation as HundredXOperation;
          const expectedRevision = typeof body.expectedRevision === 'string' ? body.expectedRevision : '';
          const includeSkills = body.includeSkills !== false;
          json(res, 200, await applyHundredX(ctx, operation, expectedRevision, { includeSkills, approved: true }));
          return;
        }
        if (action === '100x-configure-preview' || action === '100x-configure-apply') {
          const profile = body.profile;
          if (!isExecutionProfile(profile)) throw new Error('Execution profile must be lite, standard or deep.');
          const reviewEnabled = typeof body.reviewEnabled === 'boolean' ? body.reviewEnabled : undefined;
          const verifyEnabled = typeof body.verifyEnabled === 'boolean' ? body.verifyEnabled : undefined;
          if (action === '100x-configure-preview') {
            const plan = previewConfigureHundredX(ctx, { profile, reviewEnabled, verifyEnabled });
            const { targetPath: _hidden, ...publicPlan } = plan;
            json(res, 200, { plan: publicPlan });
            return;
          }
          requireApproval(body);
          const revision = typeof body.expectedRevision === 'string' ? body.expectedRevision : '';
          json(res, 200, applyConfigureHundredX(ctx, { profile, reviewEnabled, verifyEnabled }, revision, true));
          return;
        }
        if (action === '100x-sync-preview' || action === '100x-sync-apply') {
          const agents = checkedList(body.agents);
          const eligible = new Set(detectAgents(ctx)
            .filter(agent => agent.installed && agent.definition.skillsSupported !== false)
            .map(agent => agent.definition.id));
          if (!agents.length || new Set(agents).size !== agents.length || agents.some(agent => !eligible.has(agent))) {
            throw new Error('Choose installed skill-compatible agents only.');
          }
          const installed = inspectHundredX(ctx).skillsInstalled;
          if (!installed.length) throw new Error('No 100x skills are installed in the shared library.');
          const scope = JSON.stringify(['100x', [...agents].sort()]);
          const selection = { skillsOnly: true, skillFilter: installed, agentFilter: agents };
          const trial = () => runSync(ctx, { ...selection, dryRun: true });
          if (action === '100x-sync-preview') {
            const { previewToken, report } = previewSync('skills', trial, scope);
            json(res, 200, { ...report, previewToken });
            return;
          }
          requireApproval(body);
          const verified = checkSyncTicket('skills', body, trial, scope);
          if (verified.errors.length) throw new Error('Sync preview reported errors; refusing to apply.');
          json(res, 200, summarize(runSync(ctx, { ...selection, dryRun: false }), ctx));
          return;
        }
        if (action === 'install' || action === 'update' || action === 'uninstall') {
          requireApproval(body);
          const id = checkedId(body.id);
          const result = action === 'install' ? await installCatalogSkill(ctx, id, { yes: true }) :
            action === 'update' ? await updateCatalogSkill(ctx, id, { yes: true }) :
            uninstallCatalogSkill(ctx, id, { yes: true });
          const snapshotId = result.snapshotId;
          json(res, 200, { applied: true, snapshotId }); return;
        }
        if(action==='xerj-roots-preview'||action==='xerj-roots-apply'){
          const roots=body.roots;
          if(!Array.isArray(roots)||roots.length>8||
            !roots.every(r=>typeof r==='string'&&r.length<=450))
            throw new Error('Invalid XERJ indexing roots.');
          const revision=typeof body.expectedRevision==='string'?body.expectedRevision:undefined;
          if(action==='xerj-roots-preview'){
            json(res,200,previewXerjRoots(ctx,roots,revision));return;
          }
          requireApproval(body);
          json(res,200,saveXerjRoots(ctx,roots,revision??''));return;
        }
        if(action==='xerj-start'||action==='xerj-stop'){
          requireApproval(body);
          json(res,200,action==='xerj-start'?await startXerj(ctx):await stopXerj(ctx));return;
        }
        if(action==='xerj-index'||action==='xerj-search'||
           action==='xerj-remove-preview'||action==='xerj-remove-apply'){
          const root=typeof body.root==='string'?body.root:'';
          if(action==='xerj-search'){
            json(res,200,await searchXerj(ctx,root,typeof body.query==='string'?body.query:''));return;
          }
          if(action==='xerj-remove-preview'){
            json(res,200,await removeXerj(ctx,root,false));return;
          }
          requireApproval(body);
          json(res,200,action==='xerj-index'?await indexXerj(ctx,root):await removeXerj(ctx,root,true));return;
        }
        if (action === 'mcp-package-apply') {
          requireApproval(body);
          const id = checkedId(body.id);
          const operation = body.operation as 'install'|'update'|'repair'|'uninstall';
          const revision = typeof body.expectedRevision === 'string' ? body.expectedRevision : '';
          json(res, 200, await applyManagedMcp(ctx,id,operation,revision)); return;
        }
        if (action === 'mcp-provision-preview' || action === 'mcp-provision-apply') {
          const id = checkedId(body.id);
          const agents = checkedList(body.agents);
          const roots = body.roots;
          if (!Array.isArray(roots) || roots.length > 5 || !roots.every(v => typeof v === 'string' && v.length <= 450)) {
            throw new Error('Invalid MCP directory selection.');
          }
          if (action === 'mcp-provision-preview') {
            json(res, 200, previewMcpProvision(ctx,id,agents,roots)); return;
          }
          requireApproval(body);
          const revision = typeof body.expectedRevision === 'string' ? body.expectedRevision : '';
          json(res, 200, applyMcpProvision(ctx,id,agents,roots,revision)); return;
        }
        if (action === 'mcp-target-sync-preview' || action === 'mcp-target-sync-apply') {
          const id=checkedMcpId(body.id);
          const agents=checkedList(body.agents);
          const eligible = new Set(inspectMcpControlCenter(ctx).clients
            .filter(client=>client.installed&&client.status!=='corrupted').map(client=>client.id));
          if (!agents.length || agents.some(agent=>!eligible.has(agent))) {
            throw new Error('Choose installed MCP clients only.');
          }
          if (!mcpEditorOverview(ctx).servers.some(s => s.name===id && s.enabled)) {
            throw new Error('No configured MCP servers match this profile.');
          }
          const scope=JSON.stringify([id,[...agents].sort()]);
          const trial=()=>runSync(ctx,{mcpOnly:true,agentFilter:agents,
            mcpServerFilterByAgent:Object.fromEntries(agents.map(agent=>[agent,[id]])),dryRun:true});
          if (action === 'mcp-target-sync-preview') {
            const {previewToken,report}=previewSync('mcp',trial,scope);
            json(res,200,{...report,previewToken}); return;
          }
          requireApproval(body);
          const verified=checkSyncTicket('mcp',body,trial,scope);
          if (verified.errors.length) throw new Error('Sync preview reported errors; refusing to apply.');
          json(res,200,summarize(runSync(ctx,{mcpOnly:true,agentFilter:agents,
            mcpServerFilterByAgent:Object.fromEntries(agents.map(agent=>[agent,[id]])),dryRun:false}),ctx)); return;
        }
        if (action === 'skill-target-sync-preview' || action === 'skill-target-sync-apply') {
          const id = checkedId(body.id);
          const agents = checkedList(body.agents);
          const eligible = new Set(detectAgents(ctx)
            .filter(agent => agent.installed && agent.definition.skillsSupported !== false)
            .map(agent => agent.definition.id));
          if (!agents.length || new Set(agents).size !== agents.length || agents.some(agent => !eligible.has(agent))) {
            throw new Error('Choose installed skill-compatible agents only.');
          }
          if (!discoverCentralSkills(ctx).some(skill => skill.name === id)) {
            throw new Error('Choose a skill from the physical shared library.');
          }
          const scope = JSON.stringify([id, [...agents].sort()]);
          const selection = {skillsOnly: true, skillFilter: [id], agentFilter: agents};
          const trial = () => runSync(ctx, {...selection, dryRun: true});
          if (action === 'skill-target-sync-preview') {
            const {previewToken, report} = previewSync('skills', trial, scope);
            json(res, 200, {...report, previewToken}); return;
          }
          requireApproval(body);
          const verified = checkSyncTicket('skills', body, trial, scope);
          if (verified.errors.length) throw new Error('Sync preview reported errors; refusing to apply.');
          json(res, 200, summarize(runSync(ctx, {...selection, dryRun: false}), ctx)); return;
        }
        if (action === 'profile-save') {
          requireApproval(body);
          const result = saveAgentProfile(ctx, checkedId(body.agent),
            { skills: checkedList(body.skills), categories: checkedList(body.categories) });
          json(res, 200, { saved: true, profiles: result.profiles }); return;
        }
        if (action === 'profile-clear') {
          requireApproval(body);
          clearAgentProfile(ctx, checkedId(body.agent));
          json(res, 200, { cleared: true }); return;
        }
        if (action === 'sync-preview' || action === 'sync-apply') {
          if (action === 'sync-preview') {
            const {previewToken,report} = previewSync('skills', () => runSavedProfilesSync(ctx, {dryRun:true}));
            json(res, 200, {...report,previewToken}); return;
          }
          requireApproval(body);
          const preflight = checkSyncTicket('skills',body,() => runSavedProfilesSync(ctx,{dryRun:true}));
          if (preflight.errors.length) throw new Error('Sync preview reported errors; refusing to apply.');
          json(res, 200, summarize(runSavedProfilesSync(ctx, {dryRun:false}),ctx)); return;
        }
        if (action === 'sync-all-preview' || action === 'sync-all-apply') {
          if (action === 'sync-all-preview') {
            const {previewToken,report} = previewSync('all', () => runSync(ctx,{dryRun:true}));
            json(res, 200, {...report,previewToken}); return;
          }
          requireApproval(body);
          const preflight = checkSyncTicket('all',body,() => runSync(ctx,{dryRun:true}));
          if (preflight.errors.length) throw new Error('Full sync preview reported errors; refusing to apply.');
          json(res, 200, summarize(runSync(ctx,{dryRun:false}),ctx)); return;
        }
        if (action === 'mcp-preview' || action === 'mcp-apply') {
          if (action === 'mcp-apply') requireApproval(body);
          const request: McpEditorRequest = { operation: body.operation as McpEditorRequest['operation'],
            name: checkedMcpId(body.name), spec: body.spec, routing: body.routing,
            ...(body.expectedRevision !== undefined ? { expectedRevision: String(body.expectedRevision) } : {}) };
          if (action === 'mcp-preview') {
            json(res, 200, {plan: previewMcpEdit(ctx, request)}); return;
          }
          json(res, 200, {result: applyMcpEdit(ctx, request)}); return;
        }
        if (action === 'mcp-profile-preview' || action === 'mcp-profile-save') {
          const name = checkedId(body.name);
          const value = { agents: checkedList(body.agents), servers: checkedList(body.servers) };
          if (action === 'mcp-profile-preview') {
            json(res, 200, {plan: previewMcpProfile(ctx, name, value)}); return;
          }
          requireApproval(body);
          const revision = typeof body.expectedRevision === 'string' ? body.expectedRevision : '';
          json(res, 200, {saved:true,plan:saveMcpProfile(ctx,name,value,revision)}); return;
        }
        if (action === 'mcp-profile-delete') {
          requireApproval(body);
          deleteMcpProfile(ctx,checkedId(body.name),
            typeof body.expectedRevision === 'string' ? body.expectedRevision : '');
          json(res, 200, {deleted:true}); return;
        }
        if (action === 'mcp-profile-sync-preview' || action === 'mcp-profile-sync-apply') {
          const name = checkedId(body.name);
          const agents = checkedList(body.agents);
          const scope = JSON.stringify([name,[...agents].sort()]);
          const preview = () => runMcpProfileSync(ctx,name,agents,true);
          if (action === 'mcp-profile-sync-preview') {
            const {previewToken,report} = previewSync('mcp',preview,scope);
            json(res,200,{...report,previewToken}); return;
          }
          requireApproval(body);
          const plan = checkSyncTicket('mcp',body,preview,scope);
          if (plan.errors.length) throw new Error('Sync preview reported errors; refusing to apply.');
          json(res,200,summarize(runMcpProfileSync(ctx,name,agents,false),ctx)); return;
        }
        if (action === 'backup') {
          requireApproval(body);
          const backup = createFullBackup(ctx, 'manual');
          json(res, 200, { id: backup.id }); return;
        }
        if (action === 'restore') {
          requireApproval(body);
          const id = checkedSnapshot(body.snapshot);
          if (!listBackups(ctx).some(snapshot => snapshot.id === id)) {
            throw new Error('Snapshot does not exist.');
          }
          const restored = restoreBackup(ctx, id);
          json(res, 200, { restored: true, id: restored.id }); return;
        }
        json(res, 400, { error: 'Unsupported action.' });
      } finally { mutating = false; }
    } catch (err) {
      // No paths, tokens or user data are logged by the web server.
      const reason = publicError(err, ctx);
      if (!res.headersSent) json(res, 400, { error: reason });
      else res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to obtain local server address.');
  origin = 'http://127.0.0.1:' + address.port;
  if (options.openBrowser) openLocalBrowser(origin);
  return {
    server, url: origin,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve());
    })
  };
}
