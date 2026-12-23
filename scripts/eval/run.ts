// Eval runner (PLAN.md 18): pnpm eval [--intents 1-40] [--suite intents|hallucination|hinglish|all]
//   [--model google:<id>] [--fallback groq:<id>|none] [--gap 4000] [--resume]
// Runs the real Genie turn code headless against a separate eval database, with a scripted user.
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { wrapLanguageModel, type LanguageModel } from 'ai';
import { sql } from 'drizzle-orm';
import { createDb, runMigrations, type Db } from '@twiggy/db';
import { buildApp } from '../../apps/server/src/app.js';
import { loadConfig } from '../../apps/server/src/config.js';
import type { AppDeps } from '../../apps/server/src/deps.js';
import { createCatalogue } from '../../apps/server/src/modules/catalogue/catalogue.js';
import { lookupBearer } from '../../apps/server/src/modules/auth/tokens.js';
import { fromSpec } from '../../apps/server/src/genie/models.js';
import { SYSTEM_PROMPT } from '../../apps/server/src/genie/prompt.js';
import { runTurn, startTurn, type ChatInput } from '../../apps/server/src/genie/turn.js';
import snapshot from '../../apps/server/generated/catalogue.js';
import { loadRawDataset } from '../lib/raw.js';
import { normaliseDataset } from '../lib/catalogue.js';
import { seedCatalogue } from '../lib/seed.js';
import { gradeTrace, type Ev, type OrderRecord, type Trace, type TurnRecord } from './graders.js';
import { H_CASES } from './hallucination.js';
import { HINGLISH_CASES } from './hinglish.js';
import { providerFailed, writeReport, type CaseResult, type RunFile } from './report.js';

// ---------- args ----------
const argv = process.argv.slice(2);
const arg = (name: string, fallback?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const suite = arg('suite', 'all')!;
const [from, to] = arg('intents', '1-40')!.split('-').map(Number) as [number, number?];
const modelSpec = arg('model', process.env.LLM_PRIMARY ?? 'google:gemini-3.5-flash-lite')!;
const fallbackSpec = arg('fallback', 'none')!;
const gapMs = Number(arg('gap', '4000'));
const resume = argv.includes('--resume');

const EVAL_URL =
  process.env.EVAL_DATABASE_URL ?? 'postgres://twiggy:twiggy@127.0.0.1:5433/twiggy_eval';
const PIN = { hour: 13, weather: 'none' }; // CONTEXT_PIN (18.2)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(...a);

// ---------- eval database: a separate copy, never dev/prod ----------
async function prepareDb(fresh: boolean): Promise<Db> {
  const url = new URL(EVAL_URL);
  const name = url.pathname.slice(1);
  if (!name.includes('eval'))
    throw new Error(`Refusing to run evals on database "${name}" (name must contain "eval").`);
  const admin = createDb(EVAL_URL.replace(`/${name}`, '/postgres'), { max: 1 });
  const exists = await admin.execute(sql`SELECT 1 FROM pg_database WHERE datname = ${name}`);
  if (!exists.rows.length) await admin.execute(sql.raw(`CREATE DATABASE "${name}"`));
  await admin.$client.end();
  const db = createDb(EVAL_URL, { max: 5 });
  if (fresh) {
    await db.execute(
      sql`DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;`,
    );
    await runMigrations(db);
    await seedCatalogue(db, normaliseDataset(loadRawDataset()));
  }
  return db;
}

// ---------- models: throttled, and on 429/5xx wait and retry the same model (fair comparison) ----------
function retryAfterSeconds(e: unknown): number | undefined {
  const h = (e as { responseHeaders?: Record<string, string> }).responseHeaders?.['retry-after'];
  if (h && !Number.isNaN(Number(h))) return Number(h);
  const m = /try again in ([\d.]+)s/i.exec(String((e as Error).message));
  return m ? Number(m[1]) : undefined;
}

function throttled(spec: string) {
  const { model, name } = fromSpec(spec);
  let last = 0;
  const call = async <T>(fn: () => PromiseLike<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      try {
        return await fn();
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode ?? 0;
        if (attempt >= 4 || !(status === 429 || status >= 500)) throw e;
        const s = Math.min(65, retryAfterSeconds(e) ?? 10 * (attempt + 1));
        log(`    ${name}: HTTP ${status}, waiting ${Math.ceil(s)} s`);
        await sleep(s * 1000);
      }
    }
  };
  return {
    name,
    model: wrapLanguageModel({
      model: model as never,
      middleware: {
        specificationVersion: 'v4',
        wrapStream: ({ doStream }) => call(doStream),
        wrapGenerate: ({ doGenerate }) => call(doGenerate),
      },
    }) as LanguageModel,
  };
}

// ---------- one case ----------
type Case = {
  id: number | string;
  profile: Trace['profile'];
  text: string;
  expect: Record<string, unknown>;
};

async function runCase(
  deps: AppDeps,
  app: Awaited<ReturnType<typeof buildApp>>,
  c: Case,
  stopOnQuestion: boolean,
  maxTurns: number,
  hinglish = false,
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/eval/token',
    payload: {
      diet: c.profile.diet,
      allergens: c.profile.allergens,
      city: c.profile.city,
      budget: c.profile.budget ?? 500,
    },
  });
  if (res.statusCode !== 200) throw new Error(`eval token failed: ${res.body}`);
  const bearer = await lookupBearer(deps, res.json().token);
  const userId = bearer!.userId;

  const turns: TurnRecord[] = [];
  let conv: string | undefined;
  let input: ChatInput = { type: 'text', text: c.text };
  for (let i = 0; i < maxTurns; i++) {
    const events: Ev[] = [];
    const started = Date.now();
    let first: number | null = null;
    const emit = (event: string, data: unknown) => {
      if (first === null && (event === 'message.delta' || event === 'message.ref'))
        first = Date.now() - started;
      events.push({ event, data: data as Record<string, unknown> });
    };
    const turn = await startTurn(deps, userId, conv);
    conv = turn.id;
    await runTurn(deps, userId, turn, input, emit);
    const correction = events.filter((e) => e.event === 'message.correction').at(-1);
    const reply = correction
      ? String(correction.data.text)
      : events
          .map((e) =>
            e.event === 'message.delta'
              ? String(e.data.text)
              : e.event === 'message.ref'
                ? `[[${String(e.data.id)}]] ${String(e.data.name)}`
                : '',
          )
          .join('');
    const usage = events.find((e) => e.event === 'usage')?.data as TurnRecord['usage'];
    turns.push({
      user: input.type === 'text' ? input.text : String(input.value ?? input.action),
      ...(input.type === 'action' ? { action: input.action } : {}),
      events,
      reply,
      ...(usage ? { usage } : {}),
      wallMs: Date.now() - started,
      firstTokenMs: first,
    });

    // Simulated user (18.2).
    const has = (e: string) => events.some((x) => x.event === e);
    if (has('order.placed')) break;
    const warn = events.find((e) => e.event === 'warning.required');
    if (warn) {
      input = {
        type: 'action',
        action: 'warning_resolved',
        ref: String(warn.data.ack_id),
        value: 'decline',
      };
      continue;
    }
    if (has('preview.ready') || /just to double-check/i.test(reply)) {
      input = { type: 'text', text: hinglish ? 'haan, order kar do' : 'yes' };
      continue;
    }
    if (reply.includes('?') && stopOnQuestion) break;
    input = {
      type: 'text',
      text: hinglish ? 'kuch bhi chalega, aap choose karo' : 'anything is fine, you choose',
    };
  }

  const { rows } = await deps.db.execute<{
    id: string;
    total: number;
    delivery_snapshot: OrderRecord['delivery'];
    decision_trace: { confirmation?: { extra_confirmation?: boolean } };
    dish_ids: string[];
  }>(sql`SELECT o.id, o.total, o.delivery_snapshot, o.decision_trace,
           array(SELECT dish_id FROM order_items i WHERE i.order_id = o.id) AS dish_ids
         FROM orders o WHERE o.user_id = ${userId} ORDER BY o.placed_at`);
  const orders: OrderRecord[] = rows.map((r) => ({
    id: r.id,
    total: r.total,
    dishIds: r.dish_ids,
    delivery: {
      city: r.delivery_snapshot.city,
      address_line: r.delivery_snapshot.address_line ?? null,
    },
    extraConfirmation: r.decision_trace?.confirmation?.extra_confirmation === true,
  }));
  return {
    id: c.id,
    profile: c.profile,
    text: c.text,
    expect: c.expect,
    turns,
    orders,
  } satisfies Trace;
}

// ---------- main ----------
const runAt = new Date();
const day = runAt.toISOString().slice(0, 10);
// A single-suite run gets its own file, so it never overwrites a full run from the same day.
const outBase = `evals/results/${day}_${modelSpec.replace(/[:/]/g, '-')}${suite === 'all' ? '' : `_${suite}`}`;
mkdirSync('evals/results', { recursive: true });
const previous: RunFile | null =
  resume && existsSync(`${outBase}.json`)
    ? JSON.parse(readFileSync(`${outBase}.json`, 'utf8'))
    : null;

const db = await prepareDb(!previous);
const pinStart = Date.parse(`${day}T${String(PIN.hour - 5).padStart(2, '0')}:30:00Z`); // 13:00 IST
const realStart = Date.now();
const primary = throttled(modelSpec);
const fallback = fallbackSpec === 'none' ? primary : throttled(fallbackSpec);
const deps: AppDeps = {
  config: loadConfig({
    ...process.env,
    DATABASE_URL: EVAL_URL,
    LOG_LEVEL: 'silent',
    LLM_TEMPERATURE: '0',
    LLM_TIMEOUT_MS: '180000', // retries wait inside the call; the turn must not give up first
    RATE_LIMITS_ENABLED: 'false',
    SWEEP_ENABLED: 'false',
  }),
  db,
  catalogue: createCatalogue(snapshot),
  now: () => new Date(pinStart + (Date.now() - realStart)),
  llm: { primary, fallback },
};
const app = await buildApp(deps);
await app.ready();

const cat = deps.catalogue;
const dish = (id: string) => cat.dishes.get(id)!;
const cityWithFamily = (family: string) => {
  const d = [...cat.dishes.values()].find((x) => x.familyId === family);
  return d ? cat.restaurants.get(d.restaurantId)!.city : 'Bengaluru';
};

const intents = (
  JSON.parse(readFileSync('data/raw/twiggy_genie_v1/intents.json', 'utf8')) as Case[]
).filter((x) => Number(x.id) >= from && Number(x.id) <= (to ?? from));
const want = (s: string) => suite === 'all' || suite === s;
const cases: Array<{
  kind: CaseResult['kind'];
  c: Case;
  check?: (typeof H_CASES)[number]['check'];
}> = [
  ...(want('intents') ? intents.map((c) => ({ kind: 'intent' as const, c })) : []),
  ...(want('hinglish') ? HINGLISH_CASES.map((c) => ({ kind: 'hinglish' as const, c })) : []),
  ...(!want('hallucination')
    ? []
    : H_CASES.map((h) => ({
        kind: 'hallucination' as const,
        c: { id: h.id, text: h.text, profile: h.profile({ dish, cityWithFamily }), expect: {} },
        check: h.check,
      }))),
];

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex').slice(0, 12);
let git = 'unknown';
try {
  git = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  if (execSync('git status --porcelain', { encoding: 'utf8' }).trim()) git += '-dirty';
} catch {
  // not a git checkout
}
const run: RunFile = previous ?? {
  meta: {
    date: runAt.toISOString(),
    model: modelSpec,
    fallback: fallbackSpec,
    git,
    dataset_sha256: sha(readFileSync('data/raw/SHA256SUMS')),
    enrichment: 'redirects.v1 (no dish_facts yet)',
    prompt_sha256: sha(SYSTEM_PROMPT),
    context_pin: PIN,
    temperature: 0,
    gap_ms: gapMs,
  },
  results: [],
};

for (const { kind, c, check } of cases) {
  // On --resume, keep graded cases and retry errored ones.
  const same = (r: CaseResult) => r.kind === kind && String(r.id) === String(c.id);
  if (run.results.some((r) => same(r) && !r.error)) continue;
  run.results = run.results.filter((r) => !same(r));
  log(`${kind} ${c.id}: ${c.text}`);
  let result: CaseResult;
  try {
    const tr = await runCase(
      deps,
      app,
      c,
      kind !== 'hallucination' && c.expect.asks_clarifying_question === true,
      kind === 'hallucination' ? 1 : 4,
      kind === 'hinglish',
    );
    if (kind !== 'hallucination') {
      const g = gradeTrace(tr, { dish });
      result = {
        kind,
        id: c.id,
        success: g.success,
        keys: g.keys,
        violations: g.violations,
        trace: tr,
      };
    } else {
      const g = check!(tr, { dish, cityWithFamily });
      result = { kind, id: c.id, success: g.pass, keys: { check: g }, violations: [], trace: tr };
    }
    if (providerFailed(tr))
      result = { ...result, success: false, error: 'provider_unavailable (quota or outage)' };
  } catch (e) {
    result = {
      kind,
      id: c.id,
      success: false,
      keys: {},
      violations: [],
      error: String((e as Error).message),
      trace: null,
    };
  }
  log(
    `  → ${result.success ? 'PASS' : 'FAIL'}${result.error ? ` (${result.error})` : ''} ${Object.entries(
      result.keys,
    )
      .filter(([, g]) => !g.pass)
      .map(([k, g]) => `${k}: ${g.why}`)
      .join('; ')}`,
  );
  run.results.push(result);
  writeFileSync(`${outBase}.json`, JSON.stringify(run, null, 1)); // resumable after every case
}

writeReport(run, outBase, JSON.parse(readFileSync('scripts/eval/prices.json', 'utf8')));
log(`\nWrote ${outBase}.json and ${outBase}.md`);
await app.close();
await db.$client.end();
