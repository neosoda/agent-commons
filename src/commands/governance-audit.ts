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
  centralSkillsCount: number;
  codexSuppressedSkillsCount: number;
  codexHooksCount: number;
  projectOverridesScanned: number;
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
  options: { maxCodexSkills?: number; projectsRoot?: string } = {}
): GovernanceAuditReport {
  const maxSkills = options.maxCodexSkills ?? DEFAULT_MAX_CODEX_SKILLS;
  const findings: GovernanceFinding[] = [];

  const codexDir = path.join(ctx.homeDir, '.codex');
  const configPath = path.join(codexDir, 'config.toml');
  const hooksPath = path.join(codexDir, 'hooks.json');
  const skillsDir = path.join(codexDir, 'skills');
  const centralSkillsDir = ctx.centralSkillsDir;

  // 1. Check Codex skills catalog size + ~/.agents/skills native discovery mitigation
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
  let centralSkillsCount = 0;
  if (fs.existsSync(centralSkillsDir)) {
    try {
      centralSkillsCount = fs
        .readdirSync(centralSkillsDir, { withFileTypes: true })
        .filter((d) => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink())).length;
    } catch {
      centralSkillsCount = 0;
    }
  }
  if (codexSkillsCount > maxSkills) {
    findings.push({
      id: 'codex-skill-catalog-bloat',
      severity: 'warn',
      target: skillsDir,
      message: `${codexSkillsCount} skills linked in Codex (budget <= ${maxSkills}).`,
      recommendation: 'Apply the frugal Codex profile via agent-commons profile-apply frugal.'
    });
  }

  // 2. Check Codex config.toml token & quota settings
  const configText = readTextSafe(configPath);
  let codexSuppressedSkillsCount = 0;
  if (configText !== null) {
    const suppressedMatches = configText.match(/\[\[skills\.config\]\]/g);
    codexSuppressedSkillsCount = suppressedMatches ? suppressedMatches.length : 0;
    if (centralSkillsCount > maxSkills && codexSuppressedSkillsCount === 0) {
      findings.push({
        id: 'codex-central-skills-unfiltered',
        severity: 'warn',
        target: configPath,
        message: `${centralSkillsCount} skills exist in ~/.agents/skills and Codex Desktop reads them directly without [[skills.config]] filtering.`,
        recommendation: 'Run agent-commons profile-apply frugal to suppress non-profile skills via [[skills.config]].'
      });
    }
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

            if (eventName === 'SessionStart' && /caveman.*codex-sessionstart\.js/i.test(cmd)) {
              findings.push({
                id: 'codex-verbose-caveman-hook',
                severity: 'warn',
                target: hooksPath,
                message: 'Caveman SessionStart hook injects ~4.5 KB (~1,140 tokens) per session.',
                recommendation: 'Use a compact Caveman directive in ~/.codex/AGENTS.md (~60 tokens) instead of the full SessionStart hook.'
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

  // 4. Check Claude Code & Gemini CLI for broken context-mode or redundant hooks
  const claudeSettingsPath = path.join(ctx.homeDir, '.claude', 'settings.json');
  const claudeText = readTextSafe(claudeSettingsPath);
  if (claudeText !== null) {
    try {
      const parsed = JSON.parse(claudeText) as {
        enabledPlugins?: Record<string, boolean>;
        hooks?: Record<string, Array<{ hooks?: Array<{ command?: string }> }>>;
      };
      if (parsed.enabledPlugins?.['tokeneconomizer@tokeneconomizer'] === true) {
        findings.push({
          id: 'claude-duplicate-tokeneconomizer',
          severity: 'warn',
          target: claudeSettingsPath,
          message: 'Claude Code has tokeneconomizer plugin enabled alongside XERJ hooks.',
          recommendation: 'Set tokeneconomizer@tokeneconomizer to false in ~/.claude/settings.json.'
        });
      }
      if (parsed.enabledPlugins?.['context-mode@context-mode'] === true && resolveCommand('context-mode') === null) {
        findings.push({
          id: 'claude-missing-context-mode',
          severity: 'error',
          target: claudeSettingsPath,
          message: 'Claude Code enables context-mode plugin but binary is not on PATH.',
          recommendation: 'Set context-mode@context-mode to false in ~/.claude/settings.json.'
        });
      }
      for (const g of parsed.hooks?.UserPromptSubmit ?? []) {
        for (const h of g.hooks ?? []) {
          if (/hook-recall/i.test(h.command ?? '')) {
            findings.push({
              id: 'claude-per-prompt-memory-injection',
              severity: 'warn',
              target: claudeSettingsPath,
              message: 'Claude Code UserPromptSubmit runs hook-recall on every turn.',
              recommendation: 'Keep SessionStart handoff + on-demand recall; remove UserPromptSubmit hook-recall.'
            });
          }
        }
      }
    } catch {
      findings.push({
        id: 'claude-settings-invalid-json',
        severity: 'error',
        target: claudeSettingsPath,
        message: '~/.claude/settings.json is not valid JSON.',
        recommendation: 'Restore ~/.claude/settings.json from backup.'
      });
    }
  }

  const geminiSettingsPath = path.join(ctx.homeDir, '.gemini', 'settings.json');
  const geminiText = readTextSafe(geminiSettingsPath);
  if (geminiText !== null) {
    try {
      const parsed = JSON.parse(geminiText) as { mcpServers?: Record<string, unknown> };
      if (parsed.mcpServers && Object.hasOwn(parsed.mcpServers, 'context-mode') && resolveCommand('context-mode') === null) {
        findings.push({
          id: 'gemini-missing-context-mode',
          severity: 'error',
          target: geminiSettingsPath,
          message: 'Gemini CLI configures context-mode MCP server but binary is not on PATH.',
          recommendation: 'Remove context-mode from ~/.gemini/settings.json.'
        });
      }
    } catch {
      findings.push({
        id: 'gemini-settings-invalid-json',
        severity: 'error',
        target: geminiSettingsPath,
        message: '~/.gemini/settings.json is not valid JSON.',
        recommendation: 'Restore ~/.gemini/settings.json from backup.'
      });
    }
  }

  // 5. Scan project-level .codex/config.toml overrides when projectsRoot is provided
  let projectOverridesScanned = 0;
  if (options.projectsRoot && fs.existsSync(options.projectsRoot)) {
    try {
      for (const entry of fs.readdirSync(options.projectsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const projCfg = path.join(options.projectsRoot, entry.name, '.codex', 'config.toml');
        const projText = readTextSafe(projCfg);
        if (projText === null) continue;
        projectOverridesScanned++;
        if (
          /^\s*(fast_mode|ultrafast_mode|multi_agent|multi_agent_v2)\s*=\s*true/m.test(projText) ||
          /^\s*service_tier\s*=\s*["'](fast|priority)["']/m.test(projText)
        ) {
          findings.push({
            id: 'project-codex-high-burn-override',
            severity: 'error',
            target: projCfg,
            message: `Project override ${projCfg} re-enables high-burn Codex settings (fast_mode/multi_agent/priority).`,
            recommendation: 'Remove or archive the project-level high-burn override.'
          });
        } else if (/tokeneconomizer/i.test(projText)) {
          findings.push({
            id: 'project-codex-stale-tokeneconomizer',
            severity: 'warn',
            target: projCfg,
            message: `Project override ${projCfg} contains stale TokenEconomizer markers.`,
            recommendation: 'Archive or remove the stale TokenEconomizer .codex/config.toml override.'
          });
        }
      }
    } catch {
      // Ignore unreadable projectsRoot
    }
  }

  const ok = !findings.some((f) => f.severity === 'error');
  return {
    ok,
    codexSkillsCount,
    centralSkillsCount,
    codexSuppressedSkillsCount,
    codexHooksCount,
    projectOverridesScanned,
    findings
  };
}
