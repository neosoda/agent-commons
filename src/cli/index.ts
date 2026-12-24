#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { startWebServer } from '../web/server.js';
import { runDoctor } from '../commands/doctor.js';
import { analyzeCodexSessions } from '../commands/codex-metrics.js';
import { runGovernanceAudit } from '../commands/governance-audit.js';
import { applyMissionProfile, loadMissionProfiles } from '../commands/mission-profiles.js';
import { repairCentralSkills } from '../commands/repair-central.js';
import { runCatalog } from '../commands/catalog.js';
import { reviewLocalCatalog } from '../commands/catalog-review.js';
import { searchPublicCatalog, readPublicCatalog } from '../commands/public-catalog.js';
import { alignCatalogSkillNames, installCatalogSkill, uninstallCatalogSkill, updateCatalogSkill, listCatalogOutdated } from '../commands/skill-install.js';
import { verifyCatalogSkills } from '../commands/skill-verify.js';
import { runList } from '../commands/list.js';
import { routeSkills } from '../commands/skill-router.js';
import { routeSmartSkills, loadSkill, resolveSkillDependencies } from '../commands/smart-skill-router.js';
import { runSync } from '../commands/sync.js';
import { countFailures, demoServerConfig, formatProbe, runMcpProbe } from '../commands/mcp-probe.js';
import { runDemoServer } from '../mcp/demo-server.js';
import { AGENT_REGISTRY } from '../agents/registry.js';
import { discoverCentralSkills } from '../sync/skills.js';
import { readSavedProfiles, saveAgentProfile, clearAgentProfile, runSavedProfilesSync } from '../commands/saved-profiles.js';
import { createFullBackup, listBackups, restoreBackup } from '../core/backup.js';
import { createEnvironmentContext } from '../core/context.js';
import {
  applyConfigureHundredX,
  applyHundredX,
  diagnoseHundredX,
  HUNDREDX_MODES,
  inspectHundredX,
  inspectWorkspaceHundredX,
  isExecutionProfile,
  previewConfigureHundredX,
  previewHundredX,
  runHundredXCli,
  syncHundredXSkills
} from '../extensions/hundredx.js';
import { redactSecrets } from '../security/scrubber.js';
import { runSddCli, SDD_HELP } from '../sdd/cli.js';

// Read the installed package metadata, rather than shipping a stale hard-coded CLI version.
const VERSION: string = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

function getMainHelp(): string {
  return `
Agent Commons v${VERSION}
Local-first multi-agent AI skills and MCP configuration synchronizer.

USAGE:
  agent-commons <command> [options]

COMMANDS:
  doctor                  Diagnose environment, prerequisites, skills, MCP launch targets and ${AGENT_REGISTRY.length} agents
  metrics                 Analyze local Codex JSONL session token & quota consumption (zero double-counting)
  audit-tokens            Audit Codex/Claude/Gemini configs, hooks, skills & project overrides for regressions
  profile-apply <name>    Apply a mission profile (frugal, coding, web-qa, infra-ops, research) to Codex config.toml
  repair-central          Preview/recover circular central junctions from physical .sources
  list                    List central skills, MCP servers, agent inventories, and backups
  catalog                 Inventory local skills / explore curated public skill metadata
  profiles                Save per-agent skill choices locally (never auto-applied)
  context <task>          Legacy lightweight metadata/context recommendations
  skills route <task>     Rank local skills without loading instructions
  skills load <id>        Explicitly load one local SKILL.md or resource
  skills deps <id>        Inspect dependencies without installing anything
  mcp probe [server...]   Start MCP servers explicitly and verify the MCP handshake / one tool call
  mcp demo-config         Print a secret-free demo MCP server entry for end-to-end checks
  100x <subcommand>       Manage the optional 100x Engineer CLI, skills, profiles and ledger
  sdd <subcommand>        Optional specifications, tasks, audits and evidence for one project
  web                     Open local browser dashboard for skills, profiles, specifications and backups
  sync                    Synchronize skills and MCP configurations to installed agents
  backup                  Create a point-in-time snapshot of all agent skills and MCP configs
  restore [snapshot-id]   Restore state from a snapshot (defaults to latest snapshot)

GLOBAL OPTIONS:
  --home <path>           Override user home root (or set AGENT_COMMONS_HOME)
  --agent <id>            Filter by specific agent ID (repeatable, e.g. --agent claude-code)
  --json                  Output structured JSON report
  -h, --help              Show help for command
  -v, --version           Show version

SYNC OPTIONS:
  --dry-run               Simulate all operations without modifying the filesystem
  --adopt                 Adopt local-only physical skills from agents into ~/.agents/skills/
  --force                 Backup and replace diverged skill folders or conflicting MCP entries
  --skills-only           Synchronize only skills (skip MCP manifest)
  --mcp-only              Synchronize only MCP servers (skip skills)
  --skill <id>             Link only this central skill (repeatable; excludes MCP)
  --profile <category>     Link only catalog skills in this category (repeatable; excludes MCP)
  --saved-profiles         Sync only locally saved per-agent selections; no MCP writes

EXAMPLES:
  agent-commons doctor
  agent-commons repair-central
  agent-commons repair-central --yes
  agent-commons list
  agent-commons catalog
  agent-commons context "review TypeScript security" --agent codex --budget 800
  agent-commons skills route "Audite la sécurité de mon application" --json
  agent-commons skills load security-review
  agent-commons catalog --json
  agent-commons catalog list
  agent-commons catalog search playwright
  agent-commons catalog info skill-creator
  agent-commons catalog review --json
  agent-commons catalog verify --json
  agent-commons web
  agent-commons sync --dry-run
  agent-commons sync --profile design --agent codex --dry-run
  agent-commons sync --skill skill-creator --agent codex
  agent-commons profiles set codex --skill skill-creator --profile design
  agent-commons sync --saved-profiles --dry-run
  agent-commons sync
  agent-commons backup
  agent-commons restore
`.trim();
}

function getCommandHelp(command: string): string {
  switch (command) {
    case 'doctor':
      return `
Usage: agent-commons doctor [options]

Runs a non-destructive health check of:
  - OS link strategy (Windows NTFS Junctions vs POSIX Symlinks)
  - Central library (~/.agents/skills/ and ~/.agents/mcp.json)
  - All ${AGENT_REGISTRY.length} registered AI coding agents (broken links, diverged copies, MCP syntax)
  - Prerequisites on PATH (node, npm, npx, git, uv, uvx, python, docker); nothing is executed
  - MCP launch targets: command found on PATH, absolute script present (no server is started)
  - SKILL.md frontmatter that clients would reject (missing name/description, >1024 chars, bad YAML)

Use "agent-commons mcp probe" to actually start servers and test the MCP handshake.

Options:
  --home <path>     Override user home directory
  --agent <id>      Inspect specific agent(s) only
  --json            Emit JSON output
  -h, --help        Show this help message
`.trim();
    case 'mcp':
      return `
Usage:
  agent-commons mcp probe [server...] [--agent <id>] [--timeout <ms>] [--json] [--home <path>]
  agent-commons mcp probe <server> --call <tool> [--arg key=value]... [--arguments '<json>']
  agent-commons mcp demo-config
  agent-commons mcp demo-server

probe        EXPLICITLY STARTS the selected MCP servers (central manifest by default, or the
             native config of --agent), performs initialize + tools/list, optionally calls one
             tool, then stops each process. Run it only for servers you trust: this executes
             the configured commands. Environment values are passed but never printed.
demo-config  Prints a central manifest entry for the bundled zero-dependency demo server
             (tools: echo, time). No secret, no network, no file access.
demo-server  Runs the demo server on stdio (used by the entry above).
`.trim();
    case 'repair-central':
      return `
Usage: agent-commons repair-central [--yes] [--dry-run] [--home <path>] [--json]

Preview-only by default. With --yes, stage a physical copy of each uniquely
recoverable self-referential junction from ~/.agents/skills/.sources, then
archive the original junction in ~/.agents/backups/central-repair-*.
Does not change unrelated links, real folders or source files. Synchronize
agents separately with "agent-commons sync --skills-only" after review.
`.trim();
    case 'list':
      return `
Usage: agent-commons list [options]

Lists central skills, central MCP servers, per-agent inventories, and backup snapshots.

Options:
  --home <path>     Override user home directory
  --agent <id>      Filter specific agent(s)
  --json            Emit JSON output
  -h, --help        Show this help message
`.trim();
    case 'catalog':
      return `
Usage: agent-commons catalog [subcommand] [options]

Without a subcommand: inventory LOCAL skills only (existing behavior).
  catalog [--json]                    Local inventory and source attribution
  catalog review [--json]             Private triage of missing origins, licenses and duplicates
  catalog list [--category <id>]      Curated PUBLIC metadata (offline)
  catalog search <query>              Search public skills by name, description or tags
  catalog info <id>                   Source, author, license and pinned ref
  catalog install <id>                Preview exact pinned GitHub files (no writes)
  catalog install <id> --yes          Explicitly approve staged installation
  catalog install <id> --dry-run      Preview only (never write)
  catalog update <id>                 Preview pinned catalog changes (no writes)
  catalog update <id> --yes           Approve update of intact, unlinked managed skill
  catalog uninstall <id>              Verify receipt and preview removal (offline)
  catalog uninstall <id> --yes        Remove intact managed skill after backup
  catalog outdated                    Offline comparison against reviewed catalog commits
  catalog verify [id]                 Offline read-only integrity audit of installed catalog skills
  catalog align-names [--yes]         Give namespaced catalog skills their catalog id as name (preview by default)

Filters for list/search: --category, --source, --author, --license
Options: --home <path>, --json, --help

Note: The public catalog contains only manually reviewed source/license references.
It does not include private skills or authorize executing third-party code.
`.trim();
    case 'profiles':
      return `
Usage: agent-commons profiles <list|show|set|clear> [agent-id] [options]

  profiles list                         Read saved per-agent skills and categories
  profiles show <agent-id>              Show one agent's saved preferences
  profiles set <agent-id> --skill <id>  Store selected skill(s); repeatable
  profiles set <agent-id> --profile <category>  Store category choices; repeatable
  profiles clear <agent-id>             Remove saved preference (not installed skills)

Profiles are stored in ~/.agents/agent-profiles.json. Saving does NOT sync.
Use sync --saved-profiles --dry-run to inspect and sync --saved-profiles to apply.
No MCP changes, no automatic removal of old links, no network access.
`.trim();
    case 'skills':
      return `
Usage: agent-commons skills <route|load|deps> [arguments] [options]

  skills route "<task>" [--agent <id>] [--limit <n>] [--budget <tokens>]
  skills route --json "<task>"     Read-only selection and absent-skill hints
  skills route --explain "<task>"  Show why a skill matched
  skills load <id>                Explicitly read local SKILL.md (bounded)
  skills load <id> --resource references/guide.md
  skills deps <id>                List metadata dependencies, never auto-load

  --json                         Machine-readable output for agent tools
  --home <path>                  Use an isolated local HOME

Router config: ~/.agents/skill-router.json (optional, read-only).
No network, automatic installation, native prompt injection or execution.
`.trim();
    case 'context':
      return `
Usage: agent-commons context <task> [options]

Offline, read-only task-based shortlist of local physical SKILL.md files.
No agent is started, no automatic prompt injection or sync is performed.

Options:
  --agent <id>       Restrict recommendations to an existing saved agent profile
  --limit <1-10>     Maximum recommended skills (default: 3)
  --budget <128-32768>  Approximate maximum output tokens (default: 2400)
  --expand           Explicitly include complete SKILL.md files if budget permits
  --json             Emit a machine-readable report
  --home <path>      Use a separate home directory
`.trim();
    case 'web':
      return `
Usage: agent-commons web [--port <number>] [--home <path>] [--no-open]

Starts the local Skill Hub dashboard on 127.0.0.1 only.
Opens your browser by default. No login, telemetry, CORS, or public network listener.
Mutating actions require explicit preview/confirmation in the dashboard.

Options:
  --port <number>  Listening port (default: 4173)
  --home <path>    Use an isolated home directory
  --no-open        Do not open a browser window automatically
  -h, --help       Show this message
`.trim();
    case 'sync':
      return `
Usage: agent-commons sync [options]

Synchronizes ~/.agents/skills/ and ~/.agents/mcp.json across all installed agents.
Automatically creates a pre-sync snapshot and rolls back if a fatal error occurs.

Options:
  --dry-run         Preview every planned action without touching the disk
  --adopt           Move unique physical skills from agents into ~/.agents/skills/
  --force           Backup and overwrite diverged physical skills or conflicting MCP servers
  --skills-only     Sync skills only
  --mcp-only        Sync MCP servers only
  --agent <id>      Target specific agent(s) only
  --skill <id>      Sync only named central skill(s); repeatable
  --profile <id>    Sync central skills matching public catalog category; repeatable
  --saved-profiles  Apply stored per-agent selections only (no MCP changes)
  --home <path>     Override user home directory
  --json            Emit JSON output
  -h, --help        Show this help message
`.trim();
    case 'backup':
      return `
Usage: agent-commons backup [options]

Creates a timestamped snapshot in ~/.agents/backups/ capturing MCP configs,
physical skill folders, and link targets across all installed agents.

Options:
  --home <path>     Override user home directory
  --json            Emit JSON output
  -h, --help        Show this help message
`.trim();
    case 'restore':
      return `
Usage: agent-commons restore [snapshot-id] [options]

Restores agent skills and MCP configurations from a backup snapshot.
If [snapshot-id] is omitted or "latest", restores the most recent snapshot.

Options:
  --list            List available snapshots without restoring
  --home <path>     Override user home directory
  --json            Emit JSON output
  -h, --help        Show this help message
`.trim();
    case '100x':
      return `
Usage:
  agent-commons 100x status [--workspace <dir>] [--json] [--home <path>]
  agent-commons 100x modes [--json]
  agent-commons 100x doctor [--json] [--home <path>]
  agent-commons 100x preview <install|update|repair|uninstall> [--no-skills] [--json]
  agent-commons 100x install|update|repair|uninstall [--yes] [--dry-run] [--no-skills] [--json]
  agent-commons 100x configure --profile <lite|standard|deep> [--dry-run | --yes] [--json]
  agent-commons 100x sync --agent <id>... [--dry-run | --yes] [--json]
  agent-commons 100x verify [--workspace <dir>] [--run --yes] [--json]

Manages the optional pinned 100x Engineer CLI (v0.1.1, MIT, SHA-256 verified),
its 13 skills, Lite/Standard/Deep profiles and read-only verification inspection.
Nothing is downloaded, modified or executed without explicit approval (--yes).
`.trim();
    case 'sdd':
      return SDD_HELP;
    default:
      return getMainHelp();
  }
}

export function runCli(argv: string[] = process.argv.slice(2)): number {
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        json: { type: 'boolean', default: false },
        home: { type: 'string' },
        agent: { type: 'string', multiple: true },
        'dry-run': { type: 'boolean', default: false },
        adopt: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        'skills-only': { type: 'boolean', default: false },
        'mcp-only': { type: 'boolean', default: false },
        list: { type: 'boolean', default: false },
        category: { type: 'string' },
        source: { type: 'string' },
        author: { type: 'string' },
        license: { type: 'string' },
        yes: { type: 'boolean', default: false },
        skill: { type: 'string', multiple: true },
        profile: { type: 'string', multiple: true },
        'saved-profiles': { type: 'boolean', default: false },
        expand: { type: 'boolean', default: false },
        explain: { type: 'boolean', default: false },
        resource: { type: 'string' },
        budget: { type: 'string' },
        limit: { type: 'string' }
      }
    });

    const { values, positionals } = parsed;

    if (values.version) {
      console.log(VERSION);
      return 0;
    }

    const command = positionals[0];

    if (!command) {
      console.log(getMainHelp());
      return values.help ? 0 : 1;
    }

    if (values.help) {
      console.log(getCommandHelp(command));
      return 0;
    }

    const ctx = createEnvironmentContext({
      homeDir: values.home
    });

    if (command === 'repair-central') {
      if (positionals.length !== 1) {
        throw new Error('Usage: agent-commons repair-central [--yes] [--dry-run] [--home <path>]');
      }
      const report = repairCentralSkills(ctx, { yes: values.yes, dryRun: values['dry-run'] });
      if (values.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log('=== Central Skills Junction Repair' +
          (report.applied ? ' (applied)' : ' (preview)') + ' ===');
        for (const item of report.items) {
          console.log('[' + item.status + '] ' + item.name + ': ' + item.message);
          if (item.sourcePath) console.log('  source: ' + item.sourcePath);
        }
        if (report.recoveryDir) console.log('Original junctions: ' + report.recoveryDir);
        if (!values.yes || values['dry-run']) {
          console.log('Preview only; use --yes to repair eligible central junctions.');
        }
      }
      return report.errors.length ? 1 : 0;
    }

    if (command === 'doctor') {
      const report = runDoctor(ctx, values.agent);
      if (values.json) {
        console.log(JSON.stringify(report, null, 2));
        return report.healthy ? 0 : 1;
      }

      console.log(`=== Agent Commons Doctor (v${VERSION}) ===`);
      console.log(`Platform       : ${report.platform} (${report.nodeVersion})`);
      console.log(
        `Link Strategy  : ${report.linkStrategy} (${report.linkCapabilityVerified ? 'OK' : 'FAILED'})`
      );
      console.log(`Commons Root   : ${report.commonsDir}`);
      console.log(`Central Skills : ${report.centralSkillsCount} (${report.centralSkillsDir})`);
      console.log(
        `Central MCP    : ${report.centralMcpServersCount} servers [status: ${report.centralMcpStatus}]`
      );
      console.log(
        `\nAgents (${report.agents.filter((a) => a.installed).length}/${report.agents.length} installed):`
      );

      for (const a of report.agents) {
        if (!a.installed) {
          console.log(`  - [${a.id.padEnd(18)}] not installed`);
          continue;
        }
        const mcpInfo = a.mcpSupported
          ? `MCP: ${a.mcpStatus} (${a.mcpServersCount} servers, ${a.mcpFormat})`
          : `MCP: skills-only`;
        console.log(
          `  * [${a.id.padEnd(18)}] Skills: ${a.linkedSkillsCount} linked, ${a.physicalSkillsCount} physical (${a.conflictSkillsCount} conflicts), ${a.brokenLinksCount} broken${a.skillMetadataTokens ? ` (~${a.skillMetadataTokens} tokens of skill metadata per session)` : ''} | ${mcpInfo}`
        );
      }

      const missing = report.prerequisites.filter(p => !p.found).map(p => p.name);
      console.log(`\nPrerequisites  : ${report.prerequisites.filter(p => p.found).map(p => p.name).join(', ') || 'none'}` +
        (missing.length ? ` | missing: ${missing.join(', ')}` : ''));
      const launchable = report.mcpLaunch.filter(m => m.status === 'ok').length;
      const broken = report.mcpLaunch.filter(m => ['missing-command', 'missing-script', 'invalid'].includes(m.status)).length;
      const remote = report.mcpLaunch.filter(m => m.status === 'remote').length;
      console.log(`MCP launch     : ${launchable} locatable, ${broken} cannot start, ${remote} remote (servers are not started; use "mcp probe")`);
      console.log(`Skill metadata : ${report.skillLint.filter(s => s.errors.length).length} invalid, ${report.skillLint.filter(s => !s.errors.length).length} with naming advisories (see --json)`);

      if (report.warnings.length > 0) {
        console.log(`\nWarnings (${report.warnings.length}):`);
        for (const warning of report.warnings) console.log(`  ~ ${redactSecrets(warning)}`);
      }

      if (report.issues.length > 0) {
        console.log(`\nIssues detected (${report.issues.length}):`);
        for (const issue of report.issues) {
          console.log(`  ! ${redactSecrets(issue)}`);
        }
        console.log(
          `\nNext step: Run "agent-commons sync --dry-run" to preview repairs before applying changes.`
        );
      } else {
        console.log(report.warnings.length
          ? `\nStatus: Healthy with ${report.warnings.length} warning(s); fix them before relying on those skills/MCP servers.`
          : `\nStatus: Healthy (0 issues detected)`);
      }

      return report.healthy ? 0 : 1;
    }

    if (command === 'list') {
      const report = runList(ctx, values.agent);
      if (values.json) {
        console.log(JSON.stringify(report, null, 2));
        return 0;
      }

      console.log(`=== Agent Commons Inventory ===`);
      console.log(`Central Skills (${report.centralSkills.length}):`);
      if (report.centralSkills.length === 0) {
        console.log(`  (none - place skill folders containing SKILL.md inside ${ctx.centralSkillsDir})`);
      } else {
        console.log(`  ${report.centralSkills.join(', ')}`);
      }

      console.log(`\nCentral MCP Servers (${report.centralMcpServers.length}):`);
      if (report.centralMcpServers.length === 0) {
        console.log(`  (none - define servers in ${ctx.centralMcpPath})`);
      } else {
        console.log(`  ${report.centralMcpServers.join(', ')}`);
      }

      console.log(`\nInstalled Agents:`);
      const installed = report.agents.filter((a) => a.installed);
      if (installed.length === 0) {
        console.log(`  (no supported agents detected in ${ctx.homeDir})`);
      } else {
        for (const a of installed) {
          const mcpSummary = a.mcpSupported
            ? `MCP servers (${a.mcpServers.length}): ${a.mcpServers.join(', ') || 'none'}`
            : `MCP: skills-only`;
          console.log(
            `  - ${a.name} (${a.id}): ${a.linkedSkills.length} linked skills, ${a.localPhysicalSkills.length} local copies | ${mcpSummary}`
          );
        }
      }

      console.log(`\nBackup Snapshots (${report.backups.length}):`);
      if (report.backups.length === 0) {
        console.log(`  (none)`);
      } else {
        for (const b of report.backups.slice(0, 10)) {
          console.log(
            `  - ${b.id} (${b.createdAt}, reason: ${b.reason}, entries: ${b.entriesCount})`
          );
        }
      }

      return 0;
    }

    if (command === 'catalog') {
      const subcommand = positionals[1];
      if (!subcommand || subcommand === 'audit') {
        const report = runCatalog(ctx);
        if (values.json) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log('=== Agent Commons Local Skill Inventory ===');
          console.log('Skills: ' + report.count + ', sources recorded: ' + report.attributed +
            ', sources unknown: ' + report.unattributed);
          for (const skill of report.skills) {
            console.log('  ' + skill.name + ' | ' + (skill.sourceUrl ?? 'SOURCE UNKNOWN') +
              ' | license: ' + (skill.declaredLicense ?? 'UNKNOWN') + ' (unverified)');
          }
          for (const warning of report.warnings) console.error('Warning: ' + warning);
          console.log('Local only. Review for private data and licenses before sharing.');
        }
        return 0;
      }
      if (subcommand === 'review') {
        if (positionals.length !== 2) {
          console.error('Usage: agent-commons catalog review [--json]');
          return 1;
        }
        const report = reviewLocalCatalog(ctx);
        if (values.json) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log('=== PRIVATE Agent Commons Skill Review ===');
          console.log('Scanned: ' + report.scanned +
            ', needs metadata: ' + report.needingMetadata +
            ', ready for human review: ' + report.awaitingHumanReview);
          console.log('Missing origins: ' + report.missingOrigins +
            ', missing license claims: ' + report.missingLicenseClaims +
            ', duplicate upstream references: ' + report.duplicateReferences);
          for (const entry of report.entries) {
            console.log('  ' + entry.name + ': ' + entry.status +
              ' [' + entry.reasons.join(', ') + ']');
          }
          for (const warning of report.warnings) console.error('Warning: ' + warning);
          console.log('PRIVATE report only. No third-party skill is automatically approved or published.');
        }
        return 0;
      }
      if (subcommand === 'uninstall') {
        if (positionals.length !== 3 || !positionals[2]) {
          console.error('Usage: agent-commons catalog uninstall <id> [--yes | --dry-run]');
          return 1;
        }
        const result = uninstallCatalogSkill(ctx, positionals[2], {
          yes: values.yes && !values['dry-run']
        });
        if (values.json) console.log(JSON.stringify(result, null, 2));
        else {
          console.log('=== Agent Commons Managed Skill ' +
            (result.removed ? 'Removal' : 'Removal Preview') + ' ===');
          console.log('Skill: ' + result.preview.skill);
          console.log('Source: ' + result.preview.source);
          console.log('Commit: ' + result.preview.commit);
          console.log('Directory: ' + result.preview.target);
          console.log('Verified files: ' + result.preview.files.length);
          if (result.removed) {
            console.log('Skill removed after backup. Restore: agent-commons restore ' + result.snapshotId);
          } else {
            console.log('Preview only: no files changed. Use --yes to remove this intact, unlinked managed skill.');
          }
        }
        return 0;
      }
      if (subcommand === 'align-names') {
        if (positionals.length !== 2) throw new Error('Usage: agent-commons catalog align-names [--yes] [--json] [--home <path>]');
        const result = alignCatalogSkillNames(ctx, { yes: values.yes && !values['dry-run'] });
        if (values.json) console.log(JSON.stringify(result, null, 2));
        else {
          console.log('=== Catalog skill name alignment' + (result.snapshotId ? ' (applied)' : ' (preview)') + ' ===');
          if (result.items.length === 0) console.log('All managed catalog skills already declare their catalog id as name.');
          for (const item of result.items) {
            console.log(`  [${item.status}] ${item.skill}: "${item.from}" -> "${item.to}"` + (item.reason ? ` (${item.reason})` : ''));
          }
          if (result.snapshotId) console.log('Restore snapshot: ' + result.snapshotId);
          else if (result.items.some(i => i.status === 'would-align')) console.log('Preview only; pass --yes to apply.');
        }
        return 0;
      }
      if (subcommand === 'verify') {
        if (positionals.length > 3 || values.yes || values.force || values.adopt ||
            values['mcp-only'] || values['skills-only'] || values['saved-profiles'] ||
            values.agent?.length || values.profile?.length || values.skill?.length ||
            values.category || values.source || values.author || values.license || values.list) {
          throw new Error('Usage: agent-commons catalog verify [id] [--json] [--home <path>]');
        }
        const report = verifyCatalogSkills(ctx, positionals[2]);
        if (values.json) console.log(JSON.stringify(report, null, 2));
        else {
          console.log('=== Agent Commons Local Catalog Integrity ===');
          for (const result of report.results) {
            console.log('  ' + result.skill + ' | ' + result.status +
              ' | checked: ' + result.checkedFiles +
              ' | commit: ' + (result.commit ?? 'unknown'));
            for (const issue of result.issues) {
              console.log('    ! ' + issue.type + ': ' + issue.reason +
                (issue.path ? ' [' + issue.path + ']' : ''));
            }
          }
          if (!report.scanned) console.log('No installed reviewed-catalog skills found.');
          console.log('Offline and read-only. Hash verification does not establish that upstream code is safe.');
        }
        return report.healthy ? 0 : 1;
      }
      if (subcommand === 'outdated') {
        if (positionals.length !== 2) {
          console.error('Usage: agent-commons catalog outdated [--json]');
          return 1;
        }
        const results = listCatalogOutdated(ctx);
        if (values.json) console.log(JSON.stringify(results, null, 2));
        else {
          console.log('=== Agent Commons Managed Skill Catalog Status ===');
          for (const item of results) {
            console.log('  ' + item.skill + ' | ' + item.status +
              ' | installed: ' + (item.installedCommit ?? 'unknown') +
              ' | catalog: ' + item.catalogCommit);
          }
          if (results.length === 0) console.log('No Agent Commons-managed catalog skills found.');
          console.log('Offline check against reviewed catalog pins, NOT a check for latest upstream revisions.');
        }
        return 0;
      }
      if (subcommand === 'install' || subcommand === 'update') {
        console.error('Catalog ' + subcommand + ' requires the async CLI entry point or is not yet supported.');
        console.error('Review the upstream project and use its installation instructions only if you trust it.');
        console.error('Agent Commons did not download, run or modify anything.');
        return 1;
      }
      if (subcommand === 'list' || subcommand === 'search' || subcommand === 'info') {
        const filter = {
          query: subcommand === 'search' ? positionals.slice(2).join(' ').trim() : undefined,
          category: values.category,
          source: values.source,
          author: values.author,
          license: values.license
        };
        if (subcommand === 'search' && !filter.query) {
          console.error('Usage: agent-commons catalog search <query>');
          return 1;
        }
        const { catalog } = readPublicCatalog();
        const matched = searchPublicCatalog(ctx, filter);
        if (subcommand === 'info') {
          const id = positionals[2];
          if (!id || positionals.length !== 3) {
            console.error('Usage: agent-commons catalog info <id>');
            return 1;
          }
          const selected = matched.find(skill => skill.id === id);
          if (!selected) {
            console.error('Unknown public skill: ' + redactSecrets(id));
            return 1;
          }
          if (values.json) console.log(JSON.stringify(selected, null, 2));
          else {
            console.log('=== ' + selected.name + ' ===');
            console.log(selected.description);
            console.log('Author: ' + selected.author + ' | Category: ' + selected.category);
            console.log('Repository: ' + selected.repository);
            console.log('Source: ' + selected.source);
            console.log('Pinned ref: ' + selected.ref);
            console.log('License: ' + selected.license + ' (source text: ' + selected.licenseEvidence + ')');
            console.log('Upstream status: ' + (selected.lifecycle === 'archived' ? 'ARCHIVED (historical)' : 'active at reviewed commit'));
            console.log('Locally installed: ' + (selected.installed ? 'yes' : 'no'));
            console.log('Review: source and license only; scripts have NOT been security-audited.');
          }
          return 0;
        }
        if (values.json) console.log(JSON.stringify({
          total: catalog.skills.length, count: matched.length, skills: matched
        }, null, 2));
        else {
          console.log('=== Agent Commons Public Skill Hub (' + matched.length + ' / ' +
            catalog.skills.length + ') ===');
          for (const skill of matched) {
            console.log('  ' + skill.id + ' | ' + skill.category + ' | ' + skill.author +
              ' | ' + skill.license + (skill.lifecycle === 'archived' ? ' | ARCHIVED' : '') + (skill.installed ? ' | INSTALLED' : ''));
            console.log('    ' + skill.description);
            console.log('    ' + skill.source);
          }
          if (matched.length === 0) console.log('No public skills matched your filters.');
          console.log('Metadata only. Installing and updating are currently disabled.');
        }
        return 0;
      }
      console.error('Unknown catalog subcommand: ' + redactSecrets(subcommand));
      return 1;
    }

    if (command === 'skills') {
      const action = positionals[1];
      if (action === 'route') {
        const task = positionals.slice(2).join(' ').trim();
        if (!task || (values.agent?.length ?? 0) > 1) {
          throw new Error('Usage: skills route "<task>" [--agent <id>] [--budget <tokens>] [--limit <n>]');
        }
        const report = routeSmartSkills(ctx, task, {
          agent: values.agent?.[0],
          budget: values.budget === undefined ? undefined : Number(values.budget),
          limit: values.limit === undefined ? undefined : Number(values.limit)
        });
        if (values.json) console.log(JSON.stringify(report, null, 2));
        else {
          console.log('=== Smart Skill Router (offline, metadata only) ===');
          console.log('Available: ' + report.available + ' | selected: ' + report.selected.length +
            ' | ~' + report.estimatedTokens + '/' + report.budget + ' metadata tokens');
          for (const item of report.selected) {
            console.log('  [selected] ' + item.id + ' (~' + item.estimatedMetadataTokens +
              ' tokens)' + (values.explain ? ' — ' + item.reason + ', score ' + item.score : ''));
          }
          for (const item of report.absent) {
            console.log('  [absent] ' + item.id + ' (catalog only; not installed)');
          }
          console.log(report.note);
        }
        return 0;
      }
      if (action === 'load' && positionals.length === 3) {
        const loaded = loadSkill(ctx, positionals[2]!, values.resource ?? 'SKILL.md',
          values.budget === undefined ? undefined : Number(values.budget));
        if (values.json) console.log(JSON.stringify(loaded, null, 2));
        else console.log(loaded.content);
        return 0;
      }
      if (action === 'deps' && positionals.length === 3) {
        const deps = resolveSkillDependencies(ctx, positionals[2]!);
        if (values.json) console.log(JSON.stringify(deps, null, 2));
        else for (const dep of deps) console.log('  [' + dep.status + '] ' + dep.id);
        if (!values.json && deps.length === 0) console.log('No declared catalog dependencies.');
        return 0;
      }
      throw new Error('Usage: skills <route|load|deps> (see skills --help)');
    }

    if (command === 'context') {
      const task = positionals.slice(1).join(' ').trim();
      if (!task || (values.agent?.length ?? 0) > 1) {
        throw new Error('Usage: context <task> [--agent <id>] [--budget <tokens>] [--limit <n>] [--expand]');
      }
      const report = routeSkills(ctx, task, {
        agent: values.agent?.[0],
        budget: values.budget === undefined ? undefined : Number(values.budget),
        limit: values.limit === undefined ? undefined : Number(values.limit),
        expand: values.expand
      });
      if (values.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log('=== Agent Commons Context Router (offline) ===');
        console.log('Matches: ' + report.matching + '/' + report.scanned +
          ' | selected: ' + report.selected.length +
          ' | estimated tokens: ' + report.estimatedTokens + '/' + report.budget);
        for (const item of report.selected) {
          console.log('  ' + item.id + ' (score ' + item.score + ', ~' +
            (item.metadataTokens + (report.expanded ? item.fullTextTokens : 0)) + ' tokens)');
          if (item.description) console.log('    ' + item.description);
          if (item.content !== undefined) console.log(item.content);
        }
        if (report.skippedForBudget) console.log('Skipped by budget/size: ' + report.skippedForBudget);
        if (!report.matching) console.log('No local skills matched the task.');
        console.log(report.note);
      }
      return 0;
    }

    if (command === 'profiles') {
      const action = positionals[1];
      if (action === 'list') {
        if (positionals.length !== 2) throw new Error('Usage: profiles list');
        const manifest = readSavedProfiles(ctx);
        if (values.json) console.log(JSON.stringify(manifest, null, 2));
        else {
          console.log('=== Saved Agent Skill Profiles (local only) ===');
          for (const [agent, profile] of Object.entries(manifest.profiles)) {
            console.log('  ' + agent + ': skills=' + (profile.skills.join(', ') || '(none)') +
              ' | categories=' + (profile.categories.join(', ') || '(none)'));
          }
          if (!Object.keys(manifest.profiles).length) console.log('No saved profiles yet.');
        }
        return 0;
      }
      const agent = positionals[2];
      if (!agent || positionals.length !== 3) throw new Error('Usage: profiles <show|set|clear> <agent-id>');
      if (action === 'set') {
        const manifest = saveAgentProfile(ctx, agent, {
          skills: values.skill, categories: values.profile
        });
        if (values.json) console.log(JSON.stringify(manifest.profiles[agent], null, 2));
        else console.log('Saved local profile for ' + agent + '. Preview using sync --saved-profiles --dry-run.');
        return 0;
      }
      if (action === 'show') {
        const profile = readSavedProfiles(ctx).profiles[agent];
        if (!profile) throw new Error('No saved profile for agent: ' + agent);
        if (values.json) console.log(JSON.stringify(profile, null, 2));
        else console.log(agent + ': skills=' + (profile.skills.join(', ') || '(none)') +
          ', categories=' + (profile.categories.join(', ') || '(none)'));
        return 0;
      }
      if (action === 'clear') {
        clearAgentProfile(ctx, agent);
        console.log('Cleared saved selection for ' + agent + '; existing agent links were not modified.');
        return 0;
      }
      throw new Error('Usage: profiles <list|show|set|clear> [agent-id]');
    }

    if (command === 'sync') {
      if (values['saved-profiles'] && (values.profile?.length || values.skill?.length ||
          values.adopt || values.force || values['mcp-only'])) {
        throw new Error('--saved-profiles cannot combine with --skill, --profile, --adopt, --force or --mcp-only.');
      }
      if (values.profile?.length && values.skill?.length) {
        throw new Error('Use either --profile or --skill, not both.');
      }
      let skillFilter = values.skill;
      if (values.profile?.length) {
        const { catalog, categories } = readPublicCatalog();
        const allowed = new Set(categories.map(c => c.id));
        const unknown = values.profile.filter(p => !allowed.has(p));
        if (unknown.length > 0) {
          throw new Error('Unknown profile: ' + unknown.join(', ') +
            ' (see catalog/categories.json for valid categories).');
        }
        const chosen = new Set(values.profile);
        const installedCentral = new Set(discoverCentralSkills(ctx).map(s => s.name));
        skillFilter = catalog.skills
          .filter(s => chosen.has(s.category) && installedCentral.has(s.id))
          .map(s => s.id);
      }
      const report = values['saved-profiles'] ? runSavedProfilesSync(ctx, {
        agentFilter: values.agent, dryRun: values['dry-run']
      }) : runSync(ctx, {
        skillFilter,
        dryRun: values['dry-run'],
        adopt: values.adopt,
        force: values.force,
        agentFilter: values.agent,
        skillsOnly: values['skills-only'],
        mcpOnly: values['mcp-only']
      });

      if (values.json) {
        console.log(JSON.stringify(report, null, 2));
        return report.errors.length > 0 ? 1 : 0;
      }

      const modeLabel = report.dryRun ? '[DRY-RUN] ' : '';
      console.log(`=== ${modeLabel}Agent Commons Sync ===`);
      console.log(`Detected Agents : ${report.detectedAgentsCount}`);
      console.log(`Central Skills  : ${report.centralSkillsCount}`);
      console.log(`Central MCP     : ${report.centralMcpServersCount}`);
      if (report.snapshotId) {
        console.log(`Pre-Sync Backup : ${report.snapshotId}`);
      }

      const skillChanged = report.skillResults.filter((r) => r.action !== 'already-synced' && r.action !== 'native-shared');
      for (const item of report.skillResults.filter((r) => r.action === 'native-shared')) {
        console.log(`Native library  : [${item.agentId}] ${item.message}`);
      }
      const skillSyncedCount = report.skillResults.filter(
        (r) => r.action === 'already-synced'
      ).length;

      console.log(
        `\nSkills Summary  : ${skillSyncedCount} already synced, ${skillChanged.length} action(s)`
      );
      for (const item of skillChanged) {
        console.log(`  [${item.agentId}] ${item.skillName}: ${item.action} - ${item.message}`);
      }

      const mcpChanged = report.mcpResults.filter((r) => r.action !== 'unchanged');
      const mcpUnchangedCount = report.mcpResults.filter((r) => r.action === 'unchanged').length;

      console.log(
        `\nMCP Summary     : ${mcpUnchangedCount} unchanged, ${mcpChanged.length} action(s)`
      );
      for (const item of mcpChanged) {
        console.log(`  [${item.agentId}] ${item.serverName}: ${item.action} - ${item.message}`);
      }

      if (report.rolledBack) {
        console.error(
          `\n! Sync encountered errors and automatically rolled back to snapshot ${report.snapshotId}.`
        );
      }

      if (report.errors.length > 0) {
        console.error(`\nErrors (${report.errors.length}):`);
        for (const err of report.errors) {
          console.error(`  ! ${redactSecrets(err)}`);
        }
        return 1;
      }

      if (report.dryRun) {
        console.log(`\nDry-run complete. No files were modified. Run "agent-commons sync${values['saved-profiles'] ? ' --saved-profiles' : ''}" to apply.`);
      } else {
        console.log(`\nSynchronization complete.`);
      }
      return 0;
    }

    if (command === 'backup') {
      const manifest = createFullBackup(ctx, 'manual');
      if (values.json) {
        console.log(JSON.stringify(manifest, null, 2));
        return 0;
      }
      console.log(`=== Agent Commons Backup ===`);
      console.log(`Snapshot ID : ${manifest.id}`);
      console.log(`Created At  : ${manifest.createdAt}`);
      console.log(`Entries     : ${manifest.entries.length}`);
      console.log(`Location    : ${ctx.backupsDir}`);
      console.log(`To restore  : agent-commons restore ${manifest.id}`);
      return 0;
    }

    if (command === 'restore') {
      if (values.list) {
        const backups = listBackups(ctx);
        if (values.json) {
          console.log(JSON.stringify(backups, null, 2));
          return 0;
        }
        if (backups.length === 0) {
          console.log('No backup snapshots available.');
          return 0;
        }
        console.log(`Available Snapshots (${backups.length}):`);
        for (const b of backups) {
          console.log(`  - ${b.id} (${b.createdAt}, ${b.reason}, ${b.entries.length} entries)`);
        }
        return 0;
      }

      const snapshotId = positionals[1];
      const restored = restoreBackup(ctx, snapshotId);
      if (values.json) {
        console.log(JSON.stringify(restored, null, 2));
        return 0;
      }
      console.log(`=== Agent Commons Restore ===`);
      console.log(`Restored Snapshot : ${restored.id}`);
      console.log(`Snapshot Date     : ${restored.createdAt}`);
      console.log(`Entries Restored  : ${restored.entries.length}`);
      return 0;
    }

    console.error(`Unknown command: "${command}". Run "agent-commons --help" for usage.`);
    return 1;
  } catch (err) {
    console.error(`Error: ${redactSecrets((err as Error).message)}`);
    console.error(`Hint: Run "agent-commons --help" for supported options and usage.`);
    return 1;
  }
}


/**
 * Only the explicit install command requires network access and asynchronous work.
 * The existing synchronous runCli API is preserved for all other commands.
 */
export async function runCliAsync(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (argv[0] === '100x') {
    if (argv.includes('--help') || argv.includes('-h')) {
      console.log(getCommandHelp('100x'));
      return 0;
    }
    try {
      const parsed = parseArgs({
        args: argv,
        strict: true,
        allowPositionals: true,
        options: {
          home: { type: 'string' },
          json: { type: 'boolean', default: false },
          yes: { type: 'boolean', default: false },
          'dry-run': { type: 'boolean', default: false },
          'no-skills': { type: 'boolean', default: false },
          workspace: { type: 'string' },
          profile: { type: 'string' },
          agent: { type: 'string', multiple: true },
          run: { type: 'boolean', default: false },
          'review-enabled': { type: 'string' },
          'verify-enabled': { type: 'string' }
        }
      });
      const sub = parsed.positionals[1] ?? 'status';
      const ctx = createEnvironmentContext({ homeDir: parsed.values.home });
      const approved = Boolean(parsed.values.yes) && !parsed.values['dry-run'];
      const includeSkills = !parsed.values['no-skills'];

      if (sub === 'modes') {
        if (parsed.values.json) console.log(JSON.stringify(HUNDREDX_MODES, null, 2));
        else for (const m of HUNDREDX_MODES) console.log(`  ${m.id.padEnd(16)} [${m.kind}] ${m.summary}`);
        return 0;
      }
      if (sub === 'status') {
        const ext = inspectHundredX(ctx);
        const workspace = parsed.values.workspace ? inspectWorkspaceHundredX(path.resolve(parsed.values.workspace)) : null;
        const payload = { extension: ext, ...(workspace ? { workspace } : {}) };
        if (parsed.values.json) console.log(JSON.stringify(payload, null, 2));
        else {
          console.log(`=== 100x Engineer (${ext.reviewedVersion}) ===`);
          console.log(`CLI        : ${ext.managed ? (ext.healthy ? `installed v${ext.installedVersion}` : 'installed (repair needed)') : ext.externalAvailable ? 'external on PATH' : 'not installed'}`);
          console.log(`Skills     : ${ext.skillsInstalled.length}/13 installed in central library`);
          console.log(`Profile    : ${ext.config.profile} (polish=${ext.config.polishPasses}, rounds=${ext.config.reviewRounds}, review=${ext.config.reviewEnabled}, verify=${ext.config.verifyEnabled})`);
          if (workspace) {
            console.log(`Workspace  : ${workspace.present ? `stage=${workspace.stage ?? 'unknown'}, verdict=${workspace.verdict ?? 'open'}, invariants holds=${workspace.invariantCounts.holds} stale=${workspace.invariantCounts.stale} broken=${workspace.invariantCounts.broken}` : 'no .100x/ or verify/ledger.tsv'}`);
          }
        }
        return 0;
      }
      if (sub === 'doctor') {
        const diag = diagnoseHundredX(ctx);
        if (parsed.values.json) console.log(JSON.stringify(diag, null, 2));
        else {
          console.log(`=== 100x Doctor ===`);
          console.log(`CLI resolved : ${diag.cliResolved} (managed=${diag.cliManaged})`);
          console.log(`Node >= 22   : ${diag.status.prerequisites.node22Plus}`);
          console.log(`Git          : ${diag.status.prerequisites.git}`);
          console.log(`POSIX sh     : ${diag.status.prerequisites.posixSh}`);
          console.log(`Playwright   : ${diag.status.prerequisites.chromiumCache}`);
          for (const w of diag.warnings) console.log(`  ~ ${w}`);
          for (const i of diag.issues) console.log(`  ! ${i}`);
        }
        return diag.healthy ? 0 : 1;
      }
      if (sub === 'preview') {
        const op = parsed.positionals[2] as 'install' | 'update' | 'repair' | 'uninstall' | undefined;
        if (!op || !['install', 'update', 'repair', 'uninstall'].includes(op)) {
          throw new Error('Usage: agent-commons 100x preview <install|update|repair|uninstall> [--no-skills]');
        }
        const plan = previewHundredX(ctx, op, { includeSkills });
        console.log(parsed.values.json ? JSON.stringify(plan, null, 2) : `Preview ${op} 100x v${plan.version} (sha256=${plan.tarballSha256.slice(0, 12)}..., skillsToStage=${plan.skillsToStage.length}, skillsToRemove=${plan.skillsToRemove.length})`);
        return 0;
      }
      if (sub === 'install' || sub === 'update' || sub === 'repair' || sub === 'uninstall') {
        const plan = previewHundredX(ctx, sub, { includeSkills });
        if (!approved) {
          if (parsed.values.json) console.log(JSON.stringify({ preview: plan, applied: false }, null, 2));
          else console.log(`Preview only (${sub}): 100x v${plan.version} (${plan.skillsToStage.length} skills to stage, ${plan.skillsToRemove.length} to remove). Pass --yes to apply.`);
          return 0;
        }
        const res = await applyHundredX(ctx, sub, plan.revision, { includeSkills, approved: true });
        if (parsed.values.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`100x ${sub} completed (snapshot: ${res.snapshotId}).`);
        return 0;
      }
      if (sub === 'configure') {
        const profile = parsed.values.profile ?? 'lite';
        if (!isExecutionProfile(profile)) throw new Error('Specify --profile lite|standard|deep');
        const reviewEnabled = parsed.values['review-enabled'] !== undefined ? parsed.values['review-enabled'] === 'true' : undefined;
        const verifyEnabled = parsed.values['verify-enabled'] !== undefined ? parsed.values['verify-enabled'] === 'true' : undefined;
        const plan = previewConfigureHundredX(ctx, { profile, reviewEnabled, verifyEnabled });
        if (!approved) {
          if (parsed.values.json) console.log(JSON.stringify({ preview: plan, applied: false }, null, 2));
          else console.log(`Preview configure 100x profile=${profile}, changed=${plan.changed}. Pass --yes to apply.`);
          return 0;
        }
        const res = applyConfigureHundredX(ctx, { profile, reviewEnabled, verifyEnabled }, plan.revision, true);
        if (parsed.values.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`Configured 100x profile=${res.profile} (snapshot: ${res.snapshotId ?? 'none'}).`);
        return 0;
      }
      if (sub === 'sync') {
        const agents = parsed.values.agent ?? [];
        if (!agents.length) throw new Error('Specify at least one --agent <id> to sync 100x skills.');
        const report = syncHundredXSkills(ctx, agents, { dryRun: !approved });
        if (parsed.values.json) console.log(JSON.stringify(report, null, 2));
        else console.log(`100x skill sync (${report.dryRun ? 'dry-run' : 'applied'}): ${report.skillResults.length} action(s), ${report.errors.length} error(s).`);
        return report.errors.length ? 1 : 0;
      }
      if (sub === 'verify') {
        const root = path.resolve(parsed.values.workspace ?? process.cwd());
        if (parsed.values.run) {
          if (!approved) throw new Error('Running 100x verification scripts requires --yes.');
          const res = await runHundredXCli(ctx, ['verify', 'run', '--root', root], { cwd: root, allowMutatingRun: true });
          if (parsed.values.json) console.log(JSON.stringify(res, null, 2));
          else console.log(res.output);
          return res.exitCode;
        }
        const report = inspectWorkspaceHundredX(root);
        if (parsed.values.json) console.log(JSON.stringify(report, null, 2));
        else {
          console.log(`100x Workspace Verify: present=${report.present}, holds=${report.invariantCounts.holds}, stale=${report.invariantCounts.stale}, broken=${report.invariantCounts.broken}, unproven=${report.invariantCounts.unproven}`);
          for (const inv of report.invariants) console.log(`  [${inv.state}] ${inv.id} (${inv.kind}, ${inv.level}) - ${inv.reason}`);
        }
        return report.invariantCounts.broken > 0 || report.invariantCounts.stale > 0 ? 1 : 0;
      }
      throw new Error(`Unknown 100x subcommand: ${sub}`);
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'sdd') {
    try { return await runSddCli(argv.slice(1)); }
    catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'web') {
    try {
      const parsed = parseArgs({ args: argv, strict: true, allowPositionals: true,
        options: { help: { type: 'boolean', short: 'h', default: false },
          home: { type: 'string' }, port: { type: 'string' },
          'no-open': { type: 'boolean', default: false } } });
      if (parsed.values.help) { console.log(getCommandHelp('web')); return 0; }
      if (parsed.positionals.length !== 1) throw new Error('Usage: agent-commons web [--port <number>] [--home <path>] [--no-open]');
      const requested = parsed.values.port;
      if (requested !== undefined && !/^[0-9]{1,5}$/.test(requested)) throw new Error('Invalid web port.');
      const port = requested === undefined ? 4173 : Number(requested);
      if (port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
      const instance = await startWebServer({ context: createEnvironmentContext({ homeDir: parsed.values.home }),
        port, openBrowser: !parsed.values['no-open'] });
      console.log('Agent Commons Skill Hub running at ' + instance.url + '\nPress Ctrl+C to stop.');
      return 0;
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'metrics' && !argv.includes('--help') && !argv.includes('-h')) {
    try {
      const parsed = parseArgs({ args: argv, strict: true, allowPositionals: true, options: {
        'sessions-dir': { type: 'string' }, since: { type: 'string' }, json: { type: 'boolean', default: false } } });
      const report = analyzeCodexSessions({
        sessionsDir: parsed.values['sessions-dir'],
        since: parsed.values.since
      });
      if (parsed.values.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        const s = report.summary;
        console.log(`=== Codex Session Metrics (${report.sessionsDir}) ===`);
        console.log(`Sessions: ${s.sessionsTotal} (active=${s.sessionsWithRequests}, subagents=${s.subagentSessions})`);
        console.log(`Requests: ${s.totalRequests} | Compactions: ${s.totalCompactions} | Duration: ${s.totalDurationSec}s`);
        console.log(`Uncached In: ${s.totalUncachedInputTokens.toLocaleString()} | Cached In: ${s.totalCachedInputTokens.toLocaleString()}`);
        console.log(`Output: ${s.totalOutputTokens.toLocaleString()} | Reasoning: ${s.totalReasoningOutputTokens.toLocaleString()}`);
        console.log(`Avg Turn-1 Context: ${s.avgFirstContextTokens.toLocaleString()} | Max Context: ${s.maxContextTokensSeen.toLocaleString()}`);
      }
      return 0;
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'profile-apply' && !argv.includes('--help') && !argv.includes('-h')) {
    try {
      const parsed = parseArgs({ args: argv, strict: true, allowPositionals: true, options: {
        home: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, json: { type: 'boolean', default: false } } });
      const name = parsed.positionals[1];
      if (!name) {
        const cat = loadMissionProfiles();
        console.log('Available mission profiles: ' + Object.keys(cat.profiles).join(', '));
        console.log('Usage: agent-commons profile-apply <name> [--dry-run] [--json]');
        return 0;
      }
      const res = applyMissionProfile(createEnvironmentContext({ homeDir: parsed.values.home }), name, {
        dryRun: Boolean(parsed.values['dry-run'])
      });
      if (parsed.values.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`=== Mission Profile "${res.profile}" (${res.dryRun ? 'DRY-RUN' : 'APPLIED'}) ===`);
        console.log(`Enabled skills: ${res.enabledSkills.length} | Suppressed ~/.agents/skills: ${res.suppressedCentralSkillsCount}`);
        console.log(`MCP changes: ${res.mcpUpdates.map((u) => `${u.server}=${u.enabled}`).join(', ') || 'none'}`);
        console.log(`Plugin changes: ${res.pluginUpdates.map((u) => `${u.plugin}=${u.enabled}`).join(', ') || 'none'}`);
        if (res.snapshotId) console.log(`Backup snapshot: ${res.snapshotId}`);
      }
      return 0;
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'audit-tokens' && !argv.includes('--help') && !argv.includes('-h')) {
    try {
      const parsed = parseArgs({ args: argv, strict: true, allowPositionals: true, options: {
        home: { type: 'string' }, 'max-skills': { type: 'string' }, 'projects-root': { type: 'string' }, json: { type: 'boolean', default: false } } });
      const maxSkills = parsed.values['max-skills'] ? Number(parsed.values['max-skills']) : undefined;
      const report = runGovernanceAudit(createEnvironmentContext({ homeDir: parsed.values.home }), {
        maxCodexSkills: maxSkills,
        projectsRoot: parsed.values['projects-root']
      });
      if (parsed.values.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`=== Token Governance Audit (ok=${report.ok}) ===`);
        console.log(`Codex skills: ${report.codexSkillsCount} | Central skills: ${report.centralSkillsCount} (suppressed: ${report.codexSuppressedSkillsCount}) | Codex hooks: ${report.codexHooksCount} | Project overrides scanned: ${report.projectOverridesScanned}`);
        for (const f of report.findings) {
          console.log(`  [${f.severity.toUpperCase()}] ${f.id}: ${f.message} -> ${f.recommendation}`);
        }
        if (report.findings.length === 0) console.log('  No issues found.');
      }
      return report.ok ? 0 : 1;
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] === 'mcp' && !argv.includes('--help') && !argv.includes('-h')) {
    try {
      const parsed = parseArgs({ args: argv, strict: true, allowPositionals: true, options: {
        home: { type: 'string' }, json: { type: 'boolean', default: false }, agent: { type: 'string' },
        timeout: { type: 'string' }, call: { type: 'string' }, arguments: { type: 'string' },
        arg: { type: 'string', multiple: true } } });
      const sub = parsed.positionals[1];
      if (sub === 'demo-server') { runDemoServer(VERSION); return await new Promise<number>(() => undefined); }
      if (sub === 'demo-config') { console.log(JSON.stringify(demoServerConfig(), null, 2)); return 0; }
      if (sub !== 'probe') throw new Error('Usage: agent-commons mcp probe|demo-config|demo-server (see --help)');
      const timeout = parsed.values.timeout;
      if (timeout !== undefined && !/^[0-9]{3,6}$/.test(timeout)) throw new Error('--timeout must be milliseconds (100-999999).');
      let toolArguments: Record<string, unknown> | undefined;
      if (parsed.values.arguments !== undefined) {
        const value = JSON.parse(parsed.values.arguments) as unknown;
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('--arguments must be a JSON object.');
        toolArguments = value as Record<string, unknown>;
      }
      // --arg key=value avoids JSON quoting, which Windows PowerShell 5.1 mangles for native commands.
      for (const pair of parsed.values.arg ?? []) {
        const eq = pair.indexOf('=');
        if (eq < 1) throw new Error('--arg expects key=value.');
        (toolArguments ??= {})[pair.slice(0, eq)] = pair.slice(eq + 1);
      }
      const report = await runMcpProbe(createEnvironmentContext({ homeDir: parsed.values.home }),
        parsed.positionals.slice(2), { agent: parsed.values.agent, timeoutMs: timeout ? Number(timeout) : undefined,
          callTool: parsed.values.call, toolArguments });
      console.log(parsed.values.json ? JSON.stringify(report, null, 2) : formatProbe(report));
      return countFailures(report) === 0 ? 0 : 1;
    } catch (err) {
      console.error('Error: ' + redactSecrets((err as Error).message));
      return 1;
    }
  }
  if (argv[0] !== 'catalog' || !['install', 'update'].includes(argv[1] ?? '') ||
      argv.includes('--help') || argv.includes('-h')) return runCli(argv);
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        home: { type: 'string' }, json: { type: 'boolean', default: false },
        yes: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false }
      }
    });
    if (parsed.positionals.length !== 3 || !parsed.positionals[2]) {
      console.error('Usage: agent-commons catalog ' + parsed.positionals[1] + ' <id> [--dry-run | --yes] [--home <path>]');
      return 1;
    }
    const { values } = parsed;
    const ctx = createEnvironmentContext({ homeDir: values.home });
    const approved = Boolean(values.yes) && !values['dry-run'];
    if (parsed.positionals[1] === 'update') {
      const result = await updateCatalogSkill(ctx, parsed.positionals[2], { yes: approved });
      if (values.json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log('=== Agent Commons Pinned Skill ' + (result.updated ? 'Update' : 'Update Preview') + ' ===');
        console.log('Skill: ' + result.preview.skill);
        console.log('Before: ' + result.preview.previousCommit);
        console.log('After:  ' + result.preview.proposedCommit);
        console.log('Source: ' + result.preview.source);
        console.log('Destination: ' + result.preview.target);
        console.log('Added: ' + result.preview.added.join(', '));
        console.log('Changed: ' + result.preview.changed.join(', '));
        console.log('Removed: ' + result.preview.removed.join(', '));
        if (result.updated) {
          console.log('Updated without running third-party scripts. Restore snapshot: ' + result.snapshotId);
        } else {
          console.log('Preview only; no files changed. Inspect upstream and pass --yes to approve.');
        }
      }
    } else {
      const result = await installCatalogSkill(ctx, parsed.positionals[2], { yes: approved });
      if (values.json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log('=== Agent Commons Pinned Skill ' + (result.installed ? 'Installation' : 'Preview') + ' ===');
        console.log('Skill: ' + result.preview.skill);
        console.log('Source: ' + result.preview.source);
        console.log('Commit: ' + result.preview.commit);
        console.log('Declared upstream license: ' + result.preview.license);
        console.log('Destination: ' + result.preview.target);
        console.log('Files: ' + result.preview.files.length + ', bytes: ' + result.preview.totalBytes);
        for (const file of result.preview.files) console.log('  + ' + file.relativePath + ' (' + file.size + ' bytes)');
        if (result.installed) console.log('Installed without executing third-party scripts. Backup: ' + result.snapshotId);
        else console.log('Preview only; no files changed. Review upstream and use --yes to approve.');
      }
    }
    return 0;
  } catch (err) {
    console.error('Error: ' + redactSecrets((err as Error).message));
    return 1;
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('index.js') ||
    process.argv[1].endsWith('agent-commons') ||
    process.argv[1].endsWith('index.ts'));

if (isMain) {
  void runCliAsync(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  }).catch(err => {
    console.error('Error: ' + redactSecrets((err as Error).message));
    process.exitCode = 1;
  });
}
