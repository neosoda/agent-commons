import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeCodexSessions, parseCodexSessionFile } from '../commands/codex-metrics.js';
import { runGovernanceAudit } from '../commands/governance-audit.js';
import { applyMissionProfile } from '../commands/mission-profiles.js';
import { createEnvironmentContext } from '../core/context.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('codex-metrics avoids double-counting cumulative token_count snapshots and detects subagents', () => {
  const dir = makeTempDir('ac-metrics-');
  try {
    const file = path.join(dir, 'rollout-subagent.jsonl');
    const lines = [
      JSON.stringify({
        timestamp: '2026-12-06T09:00:00.000Z',
        type: 'session_meta',
        payload: {
          session_id: 'parent-1',
          id: 'sub-1',
          parent_thread_id: 'parent-1',
          originator: 'Codex Desktop',
          cli_version: '0.174.0-alpha.17',
          thread_source: 'subagent'
        }
      }),
      // Embedded parent meta later in the file must NOT overwrite subagent classification
      JSON.stringify({
        timestamp: '2026-12-06T09:00:01.000Z',
        type: 'session_meta',
        payload: {
          session_id: 'parent-1',
          id: 'parent-1',
          originator: 'Codex Desktop',
          thread_source: 'user'
        }
      }),
      JSON.stringify({
        timestamp: '2026-12-06T09:00:02.000Z',
        type: 'turn_context',
        payload: { model: 'gpt-6.1-terra', effort: 'medium', service_tier: 'default' }
      }),
      // Turn 1 emitted twice with identical cumulative totals -> must count as 1 request
      JSON.stringify({
        timestamp: '2026-12-06T09:00:05.000Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 10000, cached_input_tokens: 4000, output_tokens: 200, reasoning_output_tokens: 50, total_tokens: 10200 },
            last_token_usage: { input_tokens: 10000, cached_input_tokens: 4000, output_tokens: 200, reasoning_output_tokens: 50 }
          },
          rate_limits: { limit_id: 'codex', primary: { used_percent: 2.0 }, secondary: { used_percent: 10.0 } }
        }
      }),
      JSON.stringify({
        timestamp: '2026-12-06T09:00:06.000Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 10000, cached_input_tokens: 4000, output_tokens: 200, reasoning_output_tokens: 50, total_tokens: 10200 },
            last_token_usage: { input_tokens: 10000, cached_input_tokens: 4000, output_tokens: 200, reasoning_output_tokens: 50 }
          }
        }
      }),
      // Compaction event
      JSON.stringify({ timestamp: '2026-12-06T09:00:10.000Z', type: 'compacted', payload: {} }),
      // Turn 2 cumulative totals
      JSON.stringify({
        timestamp: '2026-12-06T09:00:30.000Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 22000, cached_input_tokens: 14000, output_tokens: 500, reasoning_output_tokens: 120, total_tokens: 22500 },
            last_token_usage: { input_tokens: 12000, cached_input_tokens: 10000, output_tokens: 300, reasoning_output_tokens: 70 }
          },
          rate_limits: { limit_id: 'codex', primary: { used_percent: 5.5 }, secondary: { used_percent: 10.5 } }
        }
      })
    ];
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const m = parseCodexSessionFile(file);
    assert.equal(m.isSubagent, true);
    assert.equal(m.requests, 2);
    assert.equal(m.uncachedInputTokens, 8000);
    assert.equal(m.cachedInputTokens, 14000);
    assert.equal(m.outputTokens, 500);
    assert.equal(m.reasoningOutputTokens, 120);
    assert.equal(m.firstContextTokens, 10000);
    assert.equal(m.maxContextTokens, 12000);
    assert.equal(m.compactions, 1);
    assert.equal(m.durationSec, 30);
    assert.equal(m.quota5hDelta, 3.5);
    assert.equal(m.quota7dDelta, 0.5);

    const report = analyzeCodexSessions({ sessionsDir: dir });
    assert.equal(report.summary.sessionsTotal, 1);
    assert.equal(report.summary.subagentSessions, 1);
    assert.equal(report.summary.totalUncachedInputTokens, 8000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('governance-audit flags duplicate hooks, per-prompt recall, high-burn config, and passes on frugal config', () => {
  const home = makeTempDir('ac-gov-');
  try {
    const codexDir = path.join(home, '.codex');
    fs.mkdirSync(path.join(codexDir, 'skills'), { recursive: true });

    // Bad config + duplicate hooks
    fs.writeFileSync(
      path.join(codexDir, 'config.toml'),
      [
        'model = "gpt-6.1-terra"',
        'service_tier = "fast"',
        '[plugins."tokeneconomizer@tokeneconomizer"]',
        'enabled = true',
        '[features]',
        'multi_agent_v2 = true'
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(codexDir, 'hooks.json'),
      JSON.stringify({
        hooks: {
          UserPromptSubmit: [
            {
              hooks: [
                { type: 'command', command: 'node universal-memory.cjs hook-recall codex' },
                { type: 'command', command: 'node universal-memory.cjs hook-recall codex' }
              ]
            }
          ]
        }
      }),
      'utf8'
    );

    const ctx = createEnvironmentContext({ homeDir: home });
    const bad = runGovernanceAudit(ctx);
    assert.equal(bad.ok, false);
    const ids = new Set(bad.findings.map((f) => f.id));
    assert.ok(ids.has('codex-missing-auto-compact'));
    assert.ok(ids.has('codex-fast-service-tier'));
    assert.ok(ids.has('codex-multi-agent-not-disabled'));
    assert.ok(ids.has('codex-duplicate-tokeneconomizer'));
    assert.ok(ids.has('codex-duplicate-hook'));
    assert.ok(ids.has('codex-per-prompt-memory-injection'));

    // Frugal compliant config
    fs.writeFileSync(
      path.join(codexDir, 'config.toml'),
      [
        'model = "gpt-6.1-terra"',
        'model_reasoning_effort = "medium"',
        'service_tier = "default"',
        'model_auto_compact_token_limit = 64000',
        'tool_output_token_limit = 4000',
        'project_doc_max_bytes = 16384',
        '[agents]',
        'enabled = false',
        '[features]',
        'fast_mode = false',
        'ultrafast_mode = false',
        'multi_agent = false',
        'multi_agent_v2 = false',
        '[skills]',
        'max_context_tokens = 2000',
        '[plugins."tokeneconomizer@tokeneconomizer"]',
        'enabled = false',
        '[mcp_servers.context-mode]',
        'enabled = false',
        'command = "context-mode"',
        '[mcp_servers.github]',
        'enabled = false'
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(codexDir, 'hooks.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { hooks: [{ type: 'command', command: 'node universal-memory.cjs hook-session-start codex' }] }
          ],
          Stop: [
            { hooks: [{ type: 'command', command: 'node universal-memory.cjs hook-capture codex' }] }
          ]
        }
      }),
      'utf8'
    );

    const good = runGovernanceAudit(ctx);
    assert.equal(good.ok, true);
    assert.equal(good.findings.length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('catalog/mission-profiles.json is valid and frugal profile has no duplicates and <= 25 skills', () => {
  const profilesPath = path.resolve(process.cwd(), 'catalog', 'mission-profiles.json');
  const data = JSON.parse(fs.readFileSync(profilesPath, 'utf8')) as {
    defaultProfile: string;
    profiles: Record<string, { maxSkills: number; skills: string[] }>;
  };
  assert.equal(data.defaultProfile, 'frugal');
  const frugal = data.profiles.frugal;
  assert.ok(frugal);
  assert.ok(frugal.skills.length <= 25);
  for (const [name, p] of Object.entries(data.profiles)) {
    assert.equal(
      new Set(p.skills).size,
      p.skills.length,
      `Duplicate skills in mission profile ${name}`
    );
    assert.ok(p.skills.length <= p.maxSkills, `Profile ${name} exceeds maxSkills`);
  }
});

test('applyMissionProfile toggles MCPs/plugins, writes [[skills.config]] suppression, and supports switching', () => {
  const home = makeTempDir('ac-prof-');
  try {
    const codexDir = path.join(home, '.codex');
    const centralSkills = path.join(home, '.agents', 'skills');
    fs.mkdirSync(codexDir, { recursive: true });
    for (const sk of ['backend-patterns', 'sentinelbrain', 'bloat-skill-a', 'bloat-skill-b']) {
      const d = path.join(centralSkills, sk);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${sk}\ndescription: test\n---\n`, 'utf8');
    }
    const cfgPath = path.join(codexDir, 'config.toml');
    fs.writeFileSync(
      cfgPath,
      [
        'model = "gpt-6.1-terra"',
        '[mcp_servers.sentinelbrain]',
        'enabled = false',
        '[mcp_servers.github]',
        'enabled = true',
        '[plugins."brag@brag"]',
        'enabled = true'
      ].join('\n') + '\n',
      'utf8'
    );

    const ctx = createEnvironmentContext({ homeDir: home });
    const dry = applyMissionProfile(ctx, 'frugal', { dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.suppressedCentralSkillsCount, 2);

    const applied = applyMissionProfile(ctx, 'frugal');
    assert.equal(applied.dryRun, false);
    assert.ok(applied.snapshotId);
    const updated = fs.readFileSync(cfgPath, 'utf8');
    assert.match(updated, /\[mcp_servers\.sentinelbrain\]\r?\nenabled = true/);
    assert.match(updated, /\[mcp_servers\.github\]\r?\nenabled = false/);
    assert.match(updated, /\[plugins\."brag@brag"\]\r?\nenabled = false/);
    assert.match(updated, /name = "bloat-skill-a"/);
    assert.match(updated, /name = "bloat-skill-b"/);
    assert.doesNotMatch(updated, /name = "sentinelbrain"/);

    // Switch to coding profile -> github re-enabled cleanly
    const coding = applyMissionProfile(ctx, 'coding');
    assert.equal(coding.profile, 'coding');
    const updatedCoding = fs.readFileSync(cfgPath, 'utf8');
    assert.match(updatedCoding, /\[mcp_servers\.github\]\r?\nenabled = true/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('governance-audit detects project high-burn overrides, verbose Caveman hook, and Claude/Gemini regressions', () => {
  const home = makeTempDir('ac-ext-');
  const projects = makeTempDir('ac-projs-');
  try {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(home, '.gemini'), { recursive: true });
    fs.mkdirSync(path.join(projects, 'demo', '.codex'), { recursive: true });

    fs.writeFileSync(
      path.join(home, '.codex', 'hooks.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [{ hooks: [{ type: 'command', command: 'node C:/Users/x/.codex/caveman/hooks/codex-sessionstart.js' }] }]
        }
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(home, '.claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'tokeneconomizer@tokeneconomizer': true } }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(home, '.gemini', 'settings.json'),
      JSON.stringify({ mcpServers: { 'context-mode': { command: 'context-mode' } } }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(projects, 'demo', '.codex', 'config.toml'),
      'service_tier = "fast"\n[features]\nmulti_agent_v2 = true\n',
      'utf8'
    );

    const ctx = createEnvironmentContext({ homeDir: home });
    const report = runGovernanceAudit(ctx, { projectsRoot: projects });
    assert.equal(report.ok, false);
    assert.equal(report.projectOverridesScanned, 1);
    const ids = new Set(report.findings.map((f) => f.id));
    assert.ok(ids.has('codex-verbose-caveman-hook'));
    assert.ok(ids.has('claude-duplicate-tokeneconomizer'));
    assert.ok(ids.has('project-codex-high-burn-override'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(projects, { recursive: true, force: true });
  }
});
