import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EnvironmentContext } from '../types.js';
import { readSkillName } from '../core/skill-lint.js';
import { writeFileAtomicSync } from '../core/links.js';
import { SnapshotSession } from '../core/backup.js';

export interface MissionProfileSpec {
  label: string;
  maxSkills: number;
  skills: string[];
  mcpEnabled: string[];
  mcpDisabled: string[];
  pluginsEnabled?: string[];
  pluginsDisabled?: string[];
}

export interface MissionProfilesCatalog {
  version: 1;
  defaultProfile: string;
  description: string;
  profiles: Record<string, MissionProfileSpec>;
}

export interface ApplyMissionProfileResult {
  profile: string;
  dryRun: boolean;
  snapshotId: string | null;
  enabledSkills: string[];
  suppressedCentralSkillsCount: number;
  mcpUpdates: Array<{ server: string; enabled: boolean }>;
  pluginUpdates: Array<{ plugin: string; enabled: boolean }>;
}

const SKILLS_BLOCK_START = '# BEGIN AGENT-COMMONS SKILLS PROFILE';
const SKILLS_BLOCK_END = '# END AGENT-COMMONS SKILLS PROFILE';

export function resolveMissionProfilesPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '..', '..', 'catalog', 'mission-profiles.json'),
    path.resolve(process.cwd(), 'catalog', 'mission-profiles.json')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Cannot locate catalog/mission-profiles.json');
}

export function loadMissionProfiles(catalogPath?: string): MissionProfilesCatalog {
  const filePath = catalogPath ?? resolveMissionProfilesPath();
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as MissionProfilesCatalog;
}

function setTomlSectionEnabled(toml: string, header: string, enabled: boolean): { text: string; changed: boolean } {
  const lines = toml.split(/\r?\n/);
  const eol = toml.includes('\r\n') ? '\r\n' : '\n';
  let startIdx = -1;
  let endIdx = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed === header) {
      startIdx = i;
      continue;
    }
    if (startIdx >= 0 && trimmed.startsWith('[') && trimmed.endsWith(']')) {
      endIdx = i;
      break;
    }
  }
  if (startIdx < 0) return { text: toml, changed: false };

  const desiredLine = `enabled = ${enabled ? 'true' : 'false'}`;
  for (let i = startIdx + 1; i < endIdx; i++) {
    if (/^\s*enabled\s*=\s*(true|false)\b/.test(lines[i]!)) {
      if (lines[i]!.trim().startsWith(desiredLine)) {
        return { text: toml, changed: false };
      }
      lines[i] = desiredLine;
      return { text: lines.join(eol), changed: true };
    }
  }
  lines.splice(startIdx + 1, 0, desiredLine);
  return { text: lines.join(eol), changed: true };
}

function replaceManagedSkillsBlock(toml: string, disabledSkillNames: string[]): string {
  const eol = toml.includes('\r\n') ? '\r\n' : '\n';
  const startRe = new RegExp(
    `\\r?\\n?${SKILLS_BLOCK_START}[\\s\\S]*?${SKILLS_BLOCK_END}\\r?\\n?`,
    'm'
  );
  const cleaned = toml.replace(startRe, '').trimEnd();

  if (disabledSkillNames.length === 0) {
    return cleaned + eol;
  }

  const blockLines = [
    '',
    SKILLS_BLOCK_START,
    '# Managed by agent-commons profile-apply. Suppresses non-profile ~/.agents/skills from Codex Desktop.',
    ...disabledSkillNames.flatMap((name) => [
      '[[skills.config]]',
      `name = ${JSON.stringify(name)}`,
      'enabled = false'
    ]),
    SKILLS_BLOCK_END,
    ''
  ];
  return cleaned + eol + blockLines.join(eol);
}

/**
 * Applies a named mission profile to Codex config.toml (MCP servers, plugins,
 * and [[skills.config]] suppression for non-profile ~/.agents/skills) with an
 * automatic pre-sync backup snapshot. Never deletes physical skills or weakens
 * sandbox/approval settings.
 */
export function applyMissionProfile(
  ctx: EnvironmentContext,
  profileName: string,
  options: { dryRun?: boolean; catalogPath?: string } = {}
): ApplyMissionProfileResult {
  const dryRun = Boolean(options.dryRun);
  const catalog = loadMissionProfiles(options.catalogPath);
  const spec = catalog.profiles[profileName];
  if (!spec) {
    throw new Error(
      `Unknown mission profile "${profileName}". Available: ${Object.keys(catalog.profiles).join(', ')}`
    );
  }

  const codexConfigPath = path.join(ctx.homeDir, '.codex', 'config.toml');
  if (!fs.existsSync(codexConfigPath)) {
    throw new Error(`Codex config.toml not found at ${codexConfigPath}`);
  }

  let toml = fs.readFileSync(codexConfigPath, 'utf8');
  const mcpUpdates: Array<{ server: string; enabled: boolean }> = [];
  const pluginUpdates: Array<{ plugin: string; enabled: boolean }> = [];

  for (const server of spec.mcpEnabled) {
    const res = setTomlSectionEnabled(toml, `[mcp_servers.${server}]`, true);
    toml = res.text;
    if (res.changed) mcpUpdates.push({ server, enabled: true });
  }
  for (const server of spec.mcpDisabled) {
    const res = setTomlSectionEnabled(toml, `[mcp_servers.${server}]`, false);
    toml = res.text;
    if (res.changed) mcpUpdates.push({ server, enabled: false });
  }
  for (const plugin of spec.pluginsEnabled ?? []) {
    const res = setTomlSectionEnabled(toml, `[plugins."${plugin}"]`, true);
    toml = res.text;
    if (res.changed) pluginUpdates.push({ plugin, enabled: true });
  }
  for (const plugin of spec.pluginsDisabled ?? []) {
    const res = setTomlSectionEnabled(toml, `[plugins."${plugin}"]`, false);
    toml = res.text;
    if (res.changed) pluginUpdates.push({ plugin, enabled: false });
  }

  // Suppress non-profile skills discovered in ~/.agents/skills (physical dirs AND junctions) via [[skills.config]]
  const allowedSet = new Set(spec.skills);
  const disabledNames = new Set<string>();
  if (fs.existsSync(ctx.centralSkillsDir)) {
    for (const entry of fs.readdirSync(ctx.centralSkillsDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (allowedSet.has(entry.name)) continue;
      const skillMd = path.join(ctx.centralSkillsDir, entry.name, 'SKILL.md');
      // Codex matches [[skills.config]] name against frontmatter `name` (falling back to folder name).
      const fmName = readSkillName(skillMd) ?? entry.name;
      if (!allowedSet.has(fmName)) {
        disabledNames.add(fmName);
      }
    }
  }
  const sortedDisabled = [...disabledNames].sort();
  toml = replaceManagedSkillsBlock(toml, sortedDisabled);

  let snapshotId: string | null = null;
  if (!dryRun) {
    const session = new SnapshotSession(ctx, 'pre-sync');
    session.recordPathBeforeModify('codex', 'mcp-config', codexConfigPath);
    snapshotId = session.commitManifest().id;
    writeFileAtomicSync(codexConfigPath, toml);
  }

  return {
    profile: profileName,
    dryRun,
    snapshotId,
    enabledSkills: [...spec.skills],
    suppressedCentralSkillsCount: sortedDisabled.length,
    mcpUpdates,
    pluginUpdates
  };
}
