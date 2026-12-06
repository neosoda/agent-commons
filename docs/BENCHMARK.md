# Reproducible Codex Benchmark & Quota Tracking

This benchmark validates real-world token, context, compaction, and quota savings **without** spending Codex quota on local checks.

## 1. Zero-Quota Local Verification (Run Anytime)

```powershell
# 1. Governance & regression audit (Codex, Claude Code, Gemini CLI, project overrides)
node A:\PROJETS\agent-commons\dist\cli\index.js audit-tokens --projects-root A:\PROJETS

# 2. Local quota & session metrics + Desktop static prompt measurement (ZERO LLM calls)
powershell -ExecutionPolicy Bypass -File A:\PROJETS\agent-commons\scripts\benchmark-codex.ps1 -Status -PromptInput
```

## 2. Live Before/After Task Benchmark (After 5h Quota Reset)

Run 3 equivalent representative tasks in Codex Desktop under the `frugal` profile:

1. **Task A (Code Inspection & Targeted Fix)**: Locate a symbol with Serena/XERJ, patch 1–2 files, run targeted unit test.
2. **Task B (Multi-file Feature + Verification)**: Implement a small feature in 3–4 files, run typecheck + test once at the end.
3. **Task C (Corpus / Architecture Question)**: Query SentinelBrain or XERJ memory + inspect 1 config file.

Then compare against the pre-optimization baseline (`2026-12-06T11:00:00Z`):

```powershell
powershell -ExecutionPolicy Bypass -File A:\PROJETS\agent-commons\scripts\benchmark-codex.ps1 -CompareSince 2026-12-06T11:00:00Z
```

## 3. Target Thresholds

| Metric | Baseline (Measured) | Target |
|---|---|---|
| Static Desktop Prompt (`debug prompt-input`) | ~133,000 chars (~33,000 tok) | <= 65,000 chars (~16,000 tok) |
| Active Codex skills discovered (`r0` + `r1`) | 361 entries | <= 25 entries |
| Subagent sessions | 9 / 19 (47%) | 0 by default |
| Billable tokens/task (`uncached_in + out`) | Baseline per-task | >= 50% reduction |
| Compactions on long sessions (> 64k) | 0 (hit 273k) | Auto-compact triggers around 64k |
| 5h / 7d quota delta | Measured separately | Tracked via `quota5hDelta` / `quota7dDelta` |
