import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface CodexSessionMetrics {
  file: string;
  sessionId: string;
  originator: string;
  cliVersion: string;
  source: string;
  isSubagent: boolean;
  cwd: string;
  model: string;
  effort: string;
  serviceTier: string;
  startedAt: string | null;
  durationSec: number;
  requests: number;
  firstContextTokens: number;
  maxContextTokens: number;
  lastContextTokens: number;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheHitPct: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  compactions: number;
  interAgentEvents: number;
  quota5hStart: number | null;
  quota5hEnd: number | null;
  quota5hDelta: number | null;
  quota5hResetsAt: string | null;
  quota7dStart: number | null;
  quota7dEnd: number | null;
  quota7dDelta: number | null;
  quota7dResetsAt: string | null;
}

export interface CodexMetricsSummary {
  sessionsTotal: number;
  sessionsWithRequests: number;
  subagentSessions: number;
  totalRequests: number;
  totalUncachedInputTokens: number;
  totalCachedInputTokens: number;
  totalOutputTokens: number;
  totalReasoningOutputTokens: number;
  totalCompactions: number;
  totalInterAgentEvents: number;
  totalDurationSec: number;
  avgFirstContextTokens: number;
  maxContextTokensSeen: number;
  avgBillableTokensPerRequest: number;
}

export interface CodexMetricsReport {
  sessionsDir: string;
  summary: CodexMetricsSummary;
  sessions: CodexSessionMetrics[];
}

function collectJsonlFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const stack: string[] = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

function parseIsoMs(ts: string | null): number | null {
  if (!ts) return null;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? null : ms;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asNum(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * Parses a single Codex JSONL rollout file without double-counting cumulative
 * `token_count.info.total_token_usage` events.
 */
export function parseCodexSessionFile(filePath: string): CodexSessionMetrics {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);

  let meta: Record<string, unknown> | null = null;
  const maxTotal = {
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: 0
  };
  let firstCtx: number | null = null;
  let maxCtx = 0;
  let lastCtx = 0;
  let requests = 0;
  let compactions = 0;
  let interAgentEvents = 0;
  let prevSig: string | null = null;
  let firstTs: string | null = null;
  let lastTs: string | null = null;
  let model = 'unknown';
  let effort = 'unknown';
  let serviceTier = 'default';
  let rlStart: [number | null, number | null] | null = null;
  let rlEnd: [number | null, number | null] | null = null;
  let rl5hReset: string | null = null;
  let rl7dReset: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const rec = asRecord(parsed);
      if (!rec) continue;
      obj = rec;
    } catch {
      continue;
    }

    const ts = typeof obj.timestamp === 'string' ? obj.timestamp : null;
    if (ts) {
      if (firstTs === null) firstTs = ts;
      lastTs = ts;
    }

    const evType = typeof obj.type === 'string' ? obj.type : '';
    const payload = asRecord(obj.payload) ?? {};

    if (evType === 'session_meta') {
      // Keep the first session_meta (subagent sessions embed parent meta later).
      if (meta === null) meta = payload;
    } else if (evType === 'turn_context') {
      if (typeof payload.model === 'string' && payload.model) model = payload.model;
      if (typeof payload.effort === 'string' && payload.effort) effort = payload.effort;
      if (typeof payload.service_tier === 'string' && payload.service_tier) {
        serviceTier = payload.service_tier;
      }
    } else if (evType === 'compacted') {
      compactions++;
    } else if (evType === 'inter_agent_communication_metadata') {
      interAgentEvents++;
    } else if (evType === 'event_msg') {
      const pt = typeof payload.type === 'string' ? payload.type : '';
      if (pt.toLowerCase().includes('compact')) {
        compactions++;
      } else if (pt === 'token_count') {
        const rl = asRecord(payload.rate_limits);
        if (rl && rl.limit_id === 'codex') {
          const pObj = asRecord(rl.primary);
          const sObj = asRecord(rl.secondary);
          const pUsed = typeof pObj?.used_percent === 'number' ? pObj.used_percent : null;
          const sUsed = typeof sObj?.used_percent === 'number' ? sObj.used_percent : null;
          if (typeof pObj?.resets_at === 'number' && Number.isFinite(pObj.resets_at)) {
            rl5hReset = new Date(pObj.resets_at * 1000).toISOString();
          }
          if (typeof sObj?.resets_at === 'number' && Number.isFinite(sObj.resets_at)) {
            rl7dReset = new Date(sObj.resets_at * 1000).toISOString();
          }
          if (pUsed !== null || sUsed !== null) {
            const snap: [number | null, number | null] = [pUsed, sUsed];
            if (rlStart === null) rlStart = snap;
            rlEnd = snap;
          }
        }

        const info = asRecord(payload.info);
        if (info) {
          const tu = asRecord(info.total_token_usage) ?? {};
          const lu = asRecord(info.last_token_usage) ?? {};
          const inTok = asNum(tu.input_tokens);
          const cachedTok = asNum(tu.cached_input_tokens);
          const outTok = asNum(tu.output_tokens);
          const rsnTok = asNum(tu.reasoning_output_tokens);
          const totTok = asNum(tu.total_tokens);

          const sig = `${inTok}:${cachedTok}:${outTok}:${rsnTok}`;
          if (sig !== prevSig && (inTok > 0 || outTok > 0 || cachedTok > 0)) {
            requests++;
            prevSig = sig;
          }
          if (inTok > maxTotal.input_tokens) maxTotal.input_tokens = inTok;
          if (cachedTok > maxTotal.cached_input_tokens) maxTotal.cached_input_tokens = cachedTok;
          if (outTok > maxTotal.output_tokens) maxTotal.output_tokens = outTok;
          if (rsnTok > maxTotal.reasoning_output_tokens) maxTotal.reasoning_output_tokens = rsnTok;
          if (totTok > maxTotal.total_tokens) maxTotal.total_tokens = totTok;

          const ctx = asNum(lu.input_tokens);
          if (ctx > 0) {
            if (firstCtx === null) firstCtx = ctx;
            if (ctx > maxCtx) maxCtx = ctx;
            lastCtx = ctx;
          }
        }
      }
    }
  }

  const m = meta ?? {};
  const rawSource = m.thread_source ?? m.source ?? 'unknown';
  const originator = typeof m.originator === 'string' ? m.originator : 'unknown';
  const isSubagent =
    (typeof rawSource === 'object' && rawSource !== null) ||
    String(rawSource).toLowerCase().includes('subagent') ||
    originator.toLowerCase().startsWith('subagent') ||
    typeof m.parent_thread_id === 'string';

  const uncachedInputTokens = Math.max(0, maxTotal.input_tokens - maxTotal.cached_input_tokens);
  const cachedInputTokens = maxTotal.cached_input_tokens;
  const cacheHitPct =
    maxTotal.input_tokens > 0
      ? Math.round((1000 * cachedInputTokens) / maxTotal.input_tokens) / 10
      : 0;

  const d1 = parseIsoMs(firstTs);
  const d2 = parseIsoMs(lastTs);
  const durationSec = d1 !== null && d2 !== null && d2 >= d1 ? Math.round((d2 - d1) / 1000) : 0;

  const q5Start = rlStart?.[0] ?? null;
  const q5End = rlEnd?.[0] ?? null;
  const q7Start = rlStart?.[1] ?? null;
  const q7End = rlEnd?.[1] ?? null;

  return {
    file: path.basename(filePath),
    sessionId:
      (typeof m.session_id === 'string' && m.session_id) ||
      (typeof m.id === 'string' && m.id) ||
      path.basename(filePath),
    originator,
    cliVersion: typeof m.cli_version === 'string' ? m.cli_version : 'unknown',
    source: typeof rawSource === 'string' ? rawSource : 'subagent',
    isSubagent,
    cwd: typeof m.cwd === 'string' ? m.cwd : '',
    model,
    effort,
    serviceTier,
    startedAt: firstTs,
    durationSec,
    requests,
    firstContextTokens: firstCtx ?? 0,
    maxContextTokens: maxCtx,
    lastContextTokens: lastCtx,
    uncachedInputTokens,
    cachedInputTokens,
    cacheHitPct,
    outputTokens: maxTotal.output_tokens,
    reasoningOutputTokens: maxTotal.reasoning_output_tokens,
    totalTokens: maxTotal.total_tokens,
    compactions,
    interAgentEvents,
    quota5hStart: q5Start,
    quota5hEnd: q5End,
    quota5hDelta: q5Start !== null && q5End !== null ? Math.round((q5End - q5Start) * 100) / 100 : null,
    quota5hResetsAt: rl5hReset,
    quota7dStart: q7Start,
    quota7dEnd: q7End,
    quota7dDelta: q7Start !== null && q7End !== null ? Math.round((q7End - q7Start) * 100) / 100 : null,
    quota7dResetsAt: rl7dReset
  };
}

export function analyzeCodexSessions(options: {
  sessionsDir?: string;
  since?: string;
} = {}): CodexMetricsReport {
  const sessionsDir =
    options.sessionsDir ?? path.join(os.homedir(), '.codex', 'sessions');
  const files = collectJsonlFiles(sessionsDir);
  let sessions = files.map(parseCodexSessionFile);
  if (options.since) {
    sessions = sessions.filter((s) => (s.startedAt ?? '') >= options.since!);
  }

  const active = sessions.filter((s) => s.requests > 0);
  const totalRequests = sessions.reduce((acc, s) => acc + s.requests, 0);
  const totalUncached = sessions.reduce((acc, s) => acc + s.uncachedInputTokens, 0);
  const totalCached = sessions.reduce((acc, s) => acc + s.cachedInputTokens, 0);
  const totalOut = sessions.reduce((acc, s) => acc + s.outputTokens, 0);
  const totalReasoning = sessions.reduce((acc, s) => acc + s.reasoningOutputTokens, 0);

  const summary: CodexMetricsSummary = {
    sessionsTotal: sessions.length,
    sessionsWithRequests: active.length,
    subagentSessions: sessions.filter((s) => s.isSubagent).length,
    totalRequests,
    totalUncachedInputTokens: totalUncached,
    totalCachedInputTokens: totalCached,
    totalOutputTokens: totalOut,
    totalReasoningOutputTokens: totalReasoning,
    totalCompactions: sessions.reduce((acc, s) => acc + s.compactions, 0),
    totalInterAgentEvents: sessions.reduce((acc, s) => acc + s.interAgentEvents, 0),
    totalDurationSec: sessions.reduce((acc, s) => acc + s.durationSec, 0),
    avgFirstContextTokens:
      active.length > 0
        ? Math.round(active.reduce((acc, s) => acc + s.firstContextTokens, 0) / active.length)
        : 0,
    maxContextTokensSeen: sessions.reduce((m, s) => Math.max(m, s.maxContextTokens), 0),
    avgBillableTokensPerRequest:
      totalRequests > 0 ? Math.round((totalUncached + totalOut) / totalRequests) : 0
  };

  return { sessionsDir, summary, sessions };
}
