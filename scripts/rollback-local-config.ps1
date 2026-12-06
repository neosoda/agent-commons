<#
.SYNOPSIS
  Restores local AI agent configurations from a token-optimization backup snapshot.
.DESCRIPTION
  Idempotent rollback for Codex (~/.codex/config.toml, hooks.json, AGENTS.md, skills junctions),
  Claude Code (~/.claude/settings.json, CLAUDE.md), Gemini CLI (~/.gemini/settings.json, GEMINI.md),
  and optional project overrides.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupDir,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not (Test-Path $BackupDir)) {
  throw "Backup directory not found: $BackupDir"
}

$u = $env:USERPROFILE

function Restore-FileSafe {
  param([string]$Source, [string]$Destination)
  if (-not (Test-Path $Source)) { return }
  if ($DryRun) {
    Write-Output "[DRY-RUN] Restore $Source -> $Destination"
  } else {
    $parent = Split-Path -Parent $Destination
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Copy-Item -Path $Source -Destination $Destination -Force
    Write-Output "[RESTORED] $Destination"
  }
}

Restore-FileSafe (Join-Path $BackupDir "codex\config.toml") "$u\.codex\config.toml"
Restore-FileSafe (Join-Path $BackupDir "codex\hooks.json") "$u\.codex\hooks.json"
Restore-FileSafe (Join-Path $BackupDir "codex\AGENTS.md") "$u\.codex\AGENTS.md"
Restore-FileSafe (Join-Path $BackupDir "claude\settings.json") "$u\.claude\settings.json"
Restore-FileSafe (Join-Path $BackupDir "claude\CLAUDE.md") "$u\.claude\CLAUDE.md"
Restore-FileSafe (Join-Path $BackupDir "gemini\settings.json") "$u\.gemini\settings.json"
Restore-FileSafe (Join-Path $BackupDir "gemini\GEMINI.md") "$u\.gemini\GEMINI.md"
Restore-FileSafe (Join-Path $BackupDir "agents\mcp.json") "$u\.agents\mcp.json"
Restore-FileSafe (Join-Path $BackupDir "skills_mcp_codex\config.toml") "A:\PROJETS\SKILLS_MCP\.codex\config.toml"

$manifestPath = Join-Path $BackupDir "codex\skills-manifest.json"
if (Test-Path $manifestPath) {
  $entries = Get-Content $manifestPath -Raw | ConvertFrom-Json
  $skillsRoot = "$u\.codex\skills"
  $restoredLinks = 0
  foreach ($entry in $entries) {
    if ($entry.LinkType -eq 'Junction' -and $entry.Target) {
      $linkPath = Join-Path $skillsRoot $entry.Name
      if (-not (Test-Path $linkPath)) {
        if ($DryRun) {
          $restoredLinks++
        } else {
          if (Test-Path $entry.Target) {
            New-Item -ItemType Junction -Path $linkPath -Target $entry.Target | Out-Null
            $restoredLinks++
          }
        }
      }
    }
  }
  if ($DryRun) {
    Write-Output "[DRY-RUN] Would restore $restoredLinks missing .codex/skills junctions"
  } else {
    Write-Output "[RESTORED] $restoredLinks missing .codex/skills junctions"
  }
}

Write-Output "Rollback completed (DryRun=$DryRun)."
