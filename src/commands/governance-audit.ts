import fs from 'node:fs';
import path from 'node:path';
import type { EnvironmentContext } from '../types.js';
import { resolveCommand } from '../mcp/health.js';

export type AuditSeverity = 'error' | 'warn' | 'info';

export interface GovernanceFinding {
  id: string;
  severity: AuditSeverity;
  target: string;
  message: string;
  recommendation: string;
}

export interface GovernanceAuditReport {
  ok: boolean;
  codexSkillsCount: number;
  codexHooksCount: number;
  findings: GovernanceFinding[];
}

const DEFAULT_MAX_CODEX_SKILLS = 40;

function readTextSafe(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function getTomlSectionBody(text: string, header: string): string | null {
  const lines = text.split(/\r?\n/);
  let inside = false;
  const body: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      if (inside) break;
      if (trimmed === header) inside = true;
      continue;
    }
    if (inside) body.push(line);
  }
  return inside ? body.join('\n') : null;
}

/**
 * Checks Codex config.toml, hooks.json, and linked skills directory for
 * token-burn regressions, duplicate hooks, missing hook binaries, and
 * oversized skill catalogs.
 */
export function runGovernanceAudit(
  ctx: EnvironmentContext,
  options: { maxCodexSkills?: number } = {}
): GovernanceAuditReport {
  const maxSkills = options.maxCodexSkills ?? DEFAULT_MAX_CODEX_SKILLS;
  const findings: GovernanceFinding[] = [];

  const codexDir = path.join(ctx.homeDir, '.codex');
  const configPath = path.join(codexDir, 'config.toml');
  const hooksPath = path.join(codexDir, 'hooks.json');
  const skillsDir = path.join(codexDir, 'skills');

  // 1. Check Codex skills catalog size
  let codexSkillsCount = 0;
  if (fs.existsSync(skillsDir)) {
    try {
      codexSkillsCount = fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink())).length;
    } catch {
      codexSkillsCount = 0;
    }
  }
  if (codexSkillsCount > maxSkills) {
    findings.push({
      id: 'codex-skill-catalog-bloat',
      severity: 'warn',
      target: skillsDir,
      message: `${codexSkillsCount} skills linked in Codex (budget <= ${maxSkills}).`,
      recommendation: 'Apply the frugal Codex profile via agent-commons profiles + sync --saved-profiles.'
    });
  }

  // 2. Check Codex config.toml token & quota settings
  const configText = readTextSafe(configPath);
  if (configText !== null) {
    if (!/^\s*model_auto_compact_token_limit\s*=\s*\d+/m.test(configText)) {
      findings.push({
        id: 'codex-missing-auto-compact',
        severity: 'error',
        target: configPath,
        message: 'model_auto_compact_token_limit is not configured.',
        recommendation: 'Set model_auto_compact_token_limit = 64000 at top-level of config.toml.'
      });
    }
    if (!/^\s*tool_output_token_limit\s*=\s*\d+/m.test(configText)) {
      findings.push({
        id: 'codex-missing-tool-output-limit',
        severity: 'warn',
        target: configPath,
        message: 'tool_output_token_limit is not configured.',
        recommendation: 'Set tool_output_token_limit = 4000 at top-level of config.toml.'
      });
    }
    if (/^\s*service_tier\s*=\s*["'](fast|priority)["']/m.test(configText)) {
      findings.push({
        id: 'codex-fast-service-tier',
        severity: 'error',
        target: configPath,
        message: 'service_tier is set to fast/priority.',
        recommendation: 'Set service_tier = "default" to prevent accelerated quota burn.'
      });
    }
    if (!/^\s*fast_mode\s*=\s*false/m.test(configText)) {
      findings.push({
        id: 'codex-fast-mode-not-disabled',
        severity: 'warn',
        target: configPath,
        message: 'features.fast_mode is not explicitly set to false.',
        recommendation: 'Set fast_mode = false under [features].'
      });
    }
    if (!/^\s*multi_agent_v2\s*=\s*false/m.test(configText) || !/^\s*multi_agent\s*=\s*false/m.test(configText)) {
      findings.push({
        id: 'codex-multi-agent-not-disabled',
        severity: 'error',
        target: configPath,
        message: 'Multi-agent feature flags (multi_agent and multi_agent_v2) are not both disabled.',
        recommendation: 'Set multi_agent = false and multi_agent_v2 = false under [features] and [agents] enabled = false.'
      });
    }
    if (/\[plugins\."tokeneconomizer@tokeneconomizer"\]\s*\r?\n\s*enabled\s*=\s*true/m.test(configText)) {
      findings.push({
        id: 'codex-duplicate-tokeneconomizer',
        severity: 'warn',
        target: configPath,
        message: 'tokeneconomizer plugin is enabled alongside XERJ hooks and native Codex limits.',
        recommendation: 'Disable tokeneconomizer@tokeneconomizer to eliminate redundant 5-event Python hook overhead.'
      });
    }
    const cmSection = getTomlSectionBody(configText, '[mcp_servers.context-mode]');
    if (cmSection !== null && !/^\s*enabled\s*=\s*false\b/m.test(cmSection)) {
      if (resolveCommand('context-mode') === null) {
        findings.push({
          id: 'codex-missing-context-mode-mcp',
          severity: 'error',
          target: configPath,
          message: 'MCP server context-mode is enabled but binary context-mode is not on PATH.',
          recommendation: 'Set enabled = false under [mcp_servers.context-mode].'
        });
      }
    }
  }

  // 3. Check Codex hooks.json for duplicates, per-prompt injections, and missing binaries
  let codexHooksCount = 0;
  const hooksText = readTextSafe(hooksPath);
  if (hooksText !== null) {
    try {
      const parsed = JSON.parse(hooksText) as {
        hooks?: Record<string, Array<{ hooks?: Array<{ command?: string }> }>>;
      };
      const hooksMap = parsed.hooks ?? {};
      const seenPerEvent = new Map<string, Set<string>>();
      for (const [eventName, groups] of Object.entries(hooksMap)) {
        if (!Array.isArray(groups)) continue;
        const seen = new Set<string>();
        seenPerEvent.set(eventName, seen);
        for (const group of groups) {
          for (const h of group.hooks ?? []) {
            const cmd = (h.command ?? '').trim();
            if (!cmd) continue;
            codexHooksCount++;
            if (seen.has(cmd)) {
              findings.push({
                id: 'codex-duplicate-hook',
                severity: 'error',
                target: hooksPath,
                message: `Duplicate hook command in ${eventName}: ${cmd}`,
                recommendation: 'Remove duplicate hook entry.'
              });
            }
            seen.add(cmd);

            if (cmd.startsWith('context-mode') && resolveCommand('context-mode') === null) {
              findings.push({
                id: 'codex-broken-hook-binary',
                severity: 'error',
                target: hooksPath,
                message: `Hook in ${eventName} calls missing binary "context-mode".`,
                recommendation: 'Remove broken context-mode hook from hooks.json.'
              });
            }

            if (eventName === 'UserPromptSubmit' && /hook-recall/i.test(cmd)) {
              findings.push({
                id: 'codex-per-prompt-memory-injection',
                severity: 'warn',
                target: hooksPath,
                message: 'UserPromptSubmit runs memory recall on every turn, inflating context and risking cache churn.',
                recommendation: 'Use SessionStart handoff + on-demand XERJ recall instead of per-prompt injection.'
              });
            }
          }
        }
      }
    } catch {
      findings.push({
        id: 'codex-hooks-invalid-json',
        severity: 'error',
        target: hooksPath,
        message: 'hooks.json is not valid JSON.',
        recommendation: 'Restore hooks.json from backup or regenerate from agent-commons reference.'
      });
    }
  }

  const ok = !findings.some((f) => f.severity === 'error');
  return { ok, codexSkillsCount, codexHooksCount, findings };
}
