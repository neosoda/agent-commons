# Reproducible Codex Benchmark & Quota Tracking

This benchmark separates **static prompt savings** (measured locally with zero LLM calls) from **real live task & quota savings** (measured after 5h quota renewal in Codex Desktop).

## 1. Static Savings Already Measured (Codex Desktop `0.174.0-alpha.17`, Zero Quota)

Measured directly from baseline JSONL (`rollout-2026-12-06T09-33-03`) vs post-optimization `codex.exe debug prompt-input` under the default `frugal` profile:

| Component | Before (Measured) | After `frugal` (Measured) | Delta |
|---|---:|---:|---:|
| `additional_tools` schema | 46,411 chars (~11,600 tok) | 18,289 chars (~4,572 tok) | **-60.6%** |
| `<skills_instructions>` | 40,437 chars (361 skills) | 8,424 chars (27 skills) | **-79.2%** |
| Global `AGENTS.md` | 6,237 chars | ~1,450 chars | **-76.8%** |
| Caveman `SessionStart` hook | 4,550 chars (~1,138 tok) | 0 (compact ~60 tok in `AGENTS.md`) | **-94.7%** |
| `UserPromptSubmit` XERJ recall | ~2,171 chars/turn | 0 (on-demand only) | **-100%** |
| **Static Turn-1 prompt total** | **~133,000+ chars (~33,000 tok)** | **69,492 chars (~17,373 tok)** | **~-48%** |

> **Important**: Static prompt reductions prove lower fixed overhead per session and per turn, **not** end-to-end quota savings. Real quota reduction depends on multi-turn tool calls, compaction behavior at 64k tokens, and absence of subagent fan-out, and must be verified live after quota renewal.

## 2. Automated Local Tracking (Zero LLM Calls)

Run anytime (or schedule daily via Windows Task Scheduler) to monitor quotas (with exact local `Europe/Paris` reset timestamps), tokens, compactions, and configuration regressions:

```powershell
powershell -ExecutionPolicy Bypass -File A:\PROJETS\agent-commons\scripts\benchmark-codex.ps1 -Status -Audit -PromptInput
```

## 3. Reproducible Live Benchmark (After 5h Quota Renewal — Local Time `Europe/Paris`)

1. Check the exact local reset time via `-Status` above (`5h=100% (resets YYYY-MM-DD HH:mm:ss +01:00)`).
2. Confirm `frugal` profile is active (`node A:\PROJETS\agent-commons\dist\cli\index.js audit-tokens --projects-root A:\PROJETS`).
3. Run 3 representative tasks in Codex Desktop (each in a fresh thread, single agent):
   - **Task A (Targeted Code Fix)**: Locate a symbol via Serena/XERJ, patch 1–2 files, run targeted unit test once.
   - **Task B (Multi-file Change + Verification)**: Implement a small feature in 3–4 files, run typecheck + test once at the end.
   - **Task C (Corpus / Architecture Query)**: Query SentinelBrain or XERJ memory + inspect 1 config file.
4. Compare BEFORE vs AFTER using your local timestamp (`+01:00` for `Europe/Paris` winter time / `+02:00` summer time):

```powershell
powershell -ExecutionPolicy Bypass -File A:\PROJETS\agent-commons\scripts\benchmark-codex.ps1 -CompareSince "2026-12-06T11:15:00+01:00"
```

## 4. Target Thresholds for Live Validation

| Metric | Baseline (21 sessions) | Live Target |
|---|---|---|
| Subagent sessions | 9 / 19 (47%) | 0 by default |
| Compactions on long threads (> 64k) | 0 (reached 273,829 tok) | Auto-compact triggers ~64k |
| Billable tokens/task (`uncached_in + out`) | Baseline per-task | >= 50% reduction |
| 5h / 7d quota consumption | Measured separately | Tracked via `quota5hDelta` / `quota7dDelta` |
