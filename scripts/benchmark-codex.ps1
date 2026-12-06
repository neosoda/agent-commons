<#
.SYNOPSIS
  Local, zero-LLM quota/context/regression tracker & reproducible Codex benchmark helper.
.DESCRIPTION
  Modes:
    -Status       : Prints latest session quota (5h/7d + local reset time), Turn-1 context, max context, compactions, and token totals (ZERO LLM calls).
    -Audit        : Runs `agent-commons audit-tokens --projects-root` to detect config/hook/skill regressions (ZERO LLM calls).
    -PromptInput  : Runs Codex Desktop `debug prompt-input` locally (ZERO LLM calls) and measures exact static prompt bytes/tokens + skill count.
    -CompareSince : Compares pre-optimization baseline (before timestamp) vs post-optimization sessions (from timestamp onward), accepting local or ISO-8601 timestamps.
#>
[CmdletBinding()]
param(
  [switch]$Status,
  [switch]$Audit,
  [switch]$PromptInput,
  [string]$CompareSince = "",
  [string]$ProjectsRoot = "A:\PROJETS",
  [string]$AgentCommonsDir = "A:\PROJETS\agent-commons"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$cli = Join-Path $AgentCommonsDir "dist\cli\index.js"
if (-not (Test-Path $cli)) {
  throw "Build agent-commons first: cd $AgentCommonsDir; npm run build"
}

if (-not $Status -and -not $Audit -and -not $PromptInput -and -not $CompareSince) {
  $Status = $true
  $Audit = $true
  $PromptInput = $true
}

function Format-LocalTime([string]$iso) {
  if ([string]::IsNullOrWhiteSpace($iso)) { return "n/a" }
  $dt = [DateTimeOffset]::Parse($iso).ToLocalTime()
  return $dt.ToString("yyyy-MM-dd HH:mm:ss zzz")
}

if ($Status) {
  Write-Output "=== LOCAL CODEX QUOTA & TOKEN STATUS (ZERO LLM CALLS) ==="
  $raw = node $cli metrics --json | Out-String
  $rep = $raw | ConvertFrom-Json
  $s = $rep.summary
  Write-Output ("Sessions: {0} (active={1}, subagents={2}) | Reqs: {3} | Compactions: {4}" -f $s.sessionsTotal, $s.sessionsWithRequests, $s.subagentSessions, $s.totalRequests, $s.totalCompactions)
  Write-Output ("Tokens  : uncached_in={0:N0} | cached_in={1:N0} | out={2:N0} | reasoning={3:N0}" -f $s.totalUncachedInputTokens, $s.totalCachedInputTokens, $s.totalOutputTokens, $s.totalReasoningOutputTokens)
  Write-Output ("Context : avg_turn1={0:N0} | max_seen={1:N0} | avg_billable_per_req={2:N0}" -f $s.avgFirstContextTokens, $s.maxContextTokensSeen, $s.avgBillableTokensPerRequest)

  $withQuota = @($rep.sessions | Where-Object { $null -ne $_.quota5hEnd } | Sort-Object startedAt)
  if ($withQuota.Count -gt 0) {
    $last = $withQuota[-1]
    $seenLocal = Format-LocalTime $last.startedAt
    $reset5h = Format-LocalTime $last.quota5hResetsAt
    $reset7d = Format-LocalTime $last.quota7dResetsAt
    Write-Output ("Latest Quota ({0}): 5h={1}% (resets {2}) | 7d={3}% (resets {4})" -f $seenLocal, $last.quota5hEnd, $reset5h, $last.quota7dEnd, $reset7d)
  }
}

if ($Audit) {
  Write-Output "`n=== GOVERNANCE & REGRESSION AUDIT (ZERO LLM CALLS) ==="
  if (Test-Path $ProjectsRoot) {
    node $cli audit-tokens --projects-root $ProjectsRoot
  } else {
    node $cli audit-tokens
  }
}

if ($PromptInput) {
  Write-Output "`n=== DESKTOP ENGINE STATIC PROMPT MEASUREMENT (ZERO LLM CALLS) ==="
  $appPkg = Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $appPkg) {
    Write-Output "Codex Desktop MSIX not found; falling back to npm codex."
    $exe = "codex"
  } else {
    $exe = Join-Path $appPkg.InstallLocation "app\resources\codex.exe"
  }
  $tmp = Join-Path $env:TEMP "ac-bench-prompt.json"
  & $exe debug prompt-input > $tmp 2>$null
  python -c "
import json
b = open(r'$tmp', 'rb').read()
raw = b.decode('utf-16' if b[:2] in (b'\xff\xfe', b'\xfe\xff') else 'utf-8-sig', errors='replace').strip()
data = json.loads(raw)
items = data if isinstance(data, list) else data.get('input', [data])
tot = 0
skills_bullets = 0
skills_chars = 0
tools_chars = 0
for it in items:
    s = json.dumps(it)
    tot += len(s)
    if isinstance(it, dict) and it.get('type') == 'additional_tools':
        tools_chars += len(s)
    if isinstance(it, dict) and isinstance(it.get('content'), list):
        for c in it['content']:
            t = c.get('text','') if isinstance(c, dict) else ''
            if '<skills_instructions>' in t:
                skills_chars += len(t)
                skills_bullets += sum(1 for l in t.splitlines() if l.strip().startswith('- '))
print(f'Static prompt total : {tot:,} chars (~{tot//4:,} tokens)')
print(f'  additional_tools  : {tools_chars:,} chars (~{tools_chars//4:,} tokens)')
print(f'  skills_instructions: {skills_chars:,} chars (~{skills_chars//4:,} tokens, {skills_bullets} skills)')
"
}

if ($CompareSince) {
  $splitUtc = [DateTimeOffset]::Parse($CompareSince).ToUniversalTime()
  $splitLocal = $splitUtc.ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss zzz")
  Write-Output "`n=== BEFORE vs AFTER COMPARISON (Split local: $splitLocal | UTC: $($splitUtc.ToString('o'))) ==="
  $all = (node $cli metrics --json | Out-String | ConvertFrom-Json).sessions
  $before = @($all | Where-Object { $_.requests -gt 0 -and $_.startedAt -and ([DateTimeOffset]::Parse($_.startedAt) -lt $splitUtc) })
  $after  = @($all | Where-Object { $_.requests -gt 0 -and $_.startedAt -and ([DateTimeOffset]::Parse($_.startedAt) -ge $splitUtc) })

  function Summarize-Group($label, $items) {
    if ($items.Count -eq 0) {
      Write-Output "$label : 0 active sessions"
      return
    }
    $reqs = ($items | Measure-Object -Property requests -Sum).Sum
    $unc  = ($items | Measure-Object -Property uncachedInputTokens -Sum).Sum
    $out  = ($items | Measure-Object -Property outputTokens -Sum).Sum
    $ctx0 = [math]::Round(($items | Measure-Object -Property firstContextTokens -Average).Average)
    $maxc = ($items | Measure-Object -Property maxContextTokens -Maximum).Maximum
    $cmp  = ($items | Measure-Object -Property compactions -Sum).Sum
    $sub  = @($items | Where-Object { $_.isSubagent }).Count
    $perSession = [math]::Round(($unc + $out) / $items.Count)
    Write-Output ("{0,-8}: sessions={1} (sub={2}) | reqs={3} | avg_ctx0={4:N0} | max_ctx={5:N0} | billable/session={6:N0} | compacts={7}" -f $label, $items.Count, $sub, $reqs, $ctx0, $maxc, $perSession, $cmp)
  }

  Summarize-Group "BEFORE" $before
  Summarize-Group "AFTER"  $after
}
