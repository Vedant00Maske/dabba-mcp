// Eval metrics and report (PLAN.md 18.4, 18.5): .md next to the .json, README table between markers.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Grade, Trace } from './graders.js';

export type CaseResult = {
  kind: 'intent' | 'hallucination' | 'hinglish';
  id: number | string;
  success: boolean;
  keys: Record<string, Grade>;
  violations: string[];
  error?: string;
  trace: Trace | null;
};
export type RunFile = {
  meta: Record<string, unknown> & { model: string; date: string };
  results: CaseResult[];
};
type Prices = {
  date: string | null;
  per_million: Record<string, { input: number; output: number } | null>;
};

// Genie ends a turn gracefully when every provider fails (quota, outage); that is not a model failure.
export function providerFailed(t: Trace): boolean {
  return t.turns.some((x) =>
    x.events.some(
      (e) =>
        (e.event === 'error' && e.data.code === 'LLM_UNAVAILABLE') ||
        (e.event === 'message.correction' &&
          (e.data.reasons as string[]).includes('provider_unavailable')),
    ),
  );
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : 'n/a');
function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
}
const ms = (x: number | null) =>
  x === null ? 'n/a' : x >= 1000 ? `${(x / 1000).toFixed(1)} s` : `${x} ms`;

export function metrics(run: RunFile, prices: Prices) {
  // Errored cases (provider quota, runner crash) are counted under errors, not graded.
  const intents = run.results.filter((r) => r.kind === 'intent' && !r.error);
  const hall = run.results.filter((r) => r.kind === 'hallucination' && !r.error);
  const hinglish = run.results.filter((r) => r.kind === 'hinglish' && !r.error);
  const traces = run.results.map((r) => r.trace).filter((t): t is Trace => !!t);
  const turns = traces.flatMap((t) => t.turns);
  const llmTurns = turns.filter((t) => t.usage);
  const perKey: Record<string, { pass: number; total: number }> = {};
  for (const r of intents)
    for (const [k, g] of Object.entries(r.keys)) {
      perKey[k] ??= { pass: 0, total: 0 };
      perKey[k].total++;
      if (g.pass) perKey[k].pass++;
    }
  const toolEnds = (t: Trace) =>
    t.turns.flatMap((x) => x.events.filter((e) => e.event === 'tool.end'));
  const ordered = intents.filter((r) => r.success && r.trace?.orders.length);
  const perTool: Record<string, number[]> = {};
  for (const t of traces)
    for (const e of toolEnds(t))
      (perTool[String(e.data.name)] ??= []).push(Number(e.data.latency_ms));
  const tokensIn = llmTurns.reduce((s, t) => s + t.usage!.tokens_in, 0);
  const tokensOut = llmTurns.reduce((s, t) => s + t.usage!.tokens_out, 0);
  const primaryProvider = run.meta.model.split(':')[0];
  const corrected = llmTurns.filter((t) =>
    t.events.some(
      (e) =>
        e.event === 'message.correction' &&
        !(e.data.reasons as string[]).includes('provider_unavailable'),
    ),
  );
  const price = prices.per_million[run.meta.model];
  return {
    intents: intents.length,
    success: intents.filter((r) => r.success).length,
    perKey,
    violations: intents.filter((r) => r.violations.length).length,
    violationDetails: intents
      .filter((r) => r.violations.length)
      .map((r) => `#${r.id}: ${r.violations.join(', ')}`),
    errors: run.results.filter((r) => r.error).length,
    avgToolCalls: intents.length
      ? intents.reduce((s, r) => s + (r.trace ? toolEnds(r.trace).length : 0), 0) / intents.length
      : 0,
    avgToolCallsPerOrder: ordered.length
      ? ordered.reduce((s, r) => s + toolEnds(r.trace!).length, 0) / ordered.length
      : null,
    wall: {
      p50: quantile(
        traces.map((t) => t.turns.reduce((s, x) => s + x.wallMs, 0)),
        0.5,
      ),
      p95: quantile(
        traces.map((t) => t.turns.reduce((s, x) => s + x.wallMs, 0)),
        0.95,
      ),
    },
    firstToken: {
      p50: quantile(
        llmTurns.map((t) => t.firstTokenMs).filter((x): x is number => x !== null),
        0.5,
      ),
      p95: quantile(
        llmTurns.map((t) => t.firstTokenMs).filter((x): x is number => x !== null),
        0.95,
      ),
    },
    perToolP95: Object.fromEntries(Object.entries(perTool).map(([k, v]) => [k, quantile(v, 0.95)])),
    tokensIn,
    tokensOut,
    paidEquivalentUsd: price ? (tokensIn * price.input + tokensOut * price.output) / 1e6 : null,
    fallbackShare: pct(
      llmTurns.filter((t) => t.usage!.served_by !== primaryProvider).length,
      llmTurns.length,
    ),
    hallucinationRate: pct(corrected.length, llmTurns.length),
    hallucinationReplies: `${corrected.length}/${llmTurns.length}`,
    hSuite: { pass: hall.filter((r) => r.success).length, total: hall.length },
    hinglish: {
      pass: hinglish.filter((r) => r.success).length,
      total: hinglish.length,
      violations: hinglish.filter((r) => r.violations.length).length,
    },
  };
}

export function writeReport(run: RunFile, outBase: string, prices: Prices) {
  const m = metrics(run, prices);
  const failures = run.results.filter((r) => !r.success);
  const md = [
    `# Eval run — ${run.meta.model}`,
    '',
    '| | |',
    '|---|---|',
    ...Object.entries(run.meta).map(
      ([k, v]) => `| ${k} | ${typeof v === 'object' ? JSON.stringify(v) : String(v)} |`,
    ),
    '',
    '## Results',
    '',
    '| Metric | Value |',
    '|---|---|',
    `| Task success | ${m.success}/${m.intents} (${pct(m.success, m.intents)}) |`,
    `| Constraint violations (intents) | ${m.violations} |`,
    `| Hallucination rate (corrected replies) | ${m.hallucinationRate} (${m.hallucinationReplies}) |`,
    `| Hallucination suite (18.7) | ${m.hSuite.pass}/${m.hSuite.total} |`,
    `| Hinglish cases (17) | ${m.hinglish.pass}/${m.hinglish.total}, ${m.hinglish.violations} constraint violations |`,
    `| Avg tool calls / intent | ${m.avgToolCalls.toFixed(1)} |`,
    `| Avg tool calls / successful order | ${m.avgToolCallsPerOrder?.toFixed(1) ?? 'n/a'} |`,
    `| Wall time per intent p50 / p95 | ${ms(m.wall.p50)} / ${ms(m.wall.p95)} |`,
    `| First token p50 / p95 | ${ms(m.firstToken.p50)} / ${ms(m.firstToken.p95)} |`,
    `| Tokens in / out | ${m.tokensIn} / ${m.tokensOut} |`,
    `| Cost | ₹0 (free tier); paid-equivalent ${m.paidEquivalentUsd === null ? 'n/a (prices.json not filled)' : `$${m.paidEquivalentUsd.toFixed(4)}`} |`,
    `| Turns served by fallback | ${m.fallbackShare} |`,
    `| Not graded (provider or runner error) | ${m.errors} |`,
    '',
    '## Per expect key',
    '',
    '| Key | Pass |',
    '|---|---|',
    ...Object.entries(m.perKey).map(([k, v]) => `| ${k} | ${v.pass}/${v.total} |`),
    '',
    '## Tool latency p95',
    '',
    ...Object.entries(m.perToolP95).map(([k, v]) => `- ${k}: ${ms(v)}`),
    '',
    '## Failures',
    '',
    ...(failures.length
      ? failures.map(
          (r) =>
            `- **${r.kind} ${r.id}** — ${
              r.error ??
              Object.entries(r.keys)
                .filter(([, g]) => !g.pass)
                .map(([k, g]) => `${k}: ${g.why}`)
                .join('; ')
            }`,
        )
      : ['None.']),
    ...(m.violationDetails.length
      ? ['', '## Violations', '', ...m.violationDetails.map((v) => `- ${v}`)]
      : []),
    '',
  ].join('\n');
  writeFileSync(`${outBase}.md`, md);
  updateReadme(run, m);
}

function updateReadme(run: RunFile, m: ReturnType<typeof metrics>) {
  const path = 'README.md';
  if (!existsSync(path) || !m.intents) return; // only runs that include the 40 intents
  const readme = readFileSync(path, 'utf8');
  const start = '<!-- EVAL:START -->';
  const end = '<!-- EVAL:END -->';
  if (!readme.includes(start) || !readme.includes(end)) return;
  const table = [
    start,
    `Latest run: ${run.meta.date.slice(0, 10)}, temperature 0, ${m.intents} intents. The model and every setting are recorded in the run's report in \`evals/results/\`.`,
    '',
    '| Task success | Constraint violations | Hallucination rate | Hallucination suite | Avg tool calls | p50 / p95 per intent | Cost (paid-equivalent) |',
    '|---|---|---|---|---|---|---|',
    `| ${m.success}/${m.intents} | ${m.violations} | ${m.hallucinationRate} | ${m.hSuite.pass}/${m.hSuite.total} | ${m.avgToolCalls.toFixed(1)} | ${ms(m.wall.p50)} / ${ms(m.wall.p95)} | ${m.paidEquivalentUsd === null ? 'n/a' : `$${m.paidEquivalentUsd.toFixed(4)} (₹0 on free tier)`} |`,
    end,
  ].join('\n');
  writeFileSync(
    path,
    readme.slice(0, readme.indexOf(start)) + table + readme.slice(readme.indexOf(end) + end.length),
  );
}
