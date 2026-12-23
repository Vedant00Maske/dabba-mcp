// Multi-turn Genie check against a running server (PLAN.md M5): pnpm genie:chat [base-url]
// Signs up a throwaway user, plays a short order conversation and prints what happened each turn.
const base = process.argv[2] ?? 'http://localhost:3000';
const origin = 'http://localhost:5173';
const cookies = new Map<string, string>();

async function call(path: string, body: unknown) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
    body: JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const i = kv!.indexOf('=');
    cookies.set(kv!.slice(0, i), kv!.slice(i + 1));
  }
  return res;
}

type Ev = { event: string; data: Record<string, unknown> };
function parse(body: string): Ev[] {
  return body
    .split('\n\n')
    .filter((b) => b.startsWith('event: '))
    .map((b) => {
      const [e, d] = b.split('\n');
      return { event: e!.slice(7), data: JSON.parse(d!.slice(6)) };
    });
}

const signup = await call('/api/auth/signup', {
  email: `genie-check-${Date.now()}@example.test`,
  password: 'correct horse battery staple',
  city: 'Bengaluru',
  diet: 'veg',
  allergens: ['peanut'],
  default_budget: 600,
});
if (signup.status !== 201) throw new Error(`signup failed: ${await signup.text()}`);

const turns = process.argv.slice(3).length
  ? process.argv.slice(3)
  : [
      'something spicy under 300 within 45 minutes',
      'add the first one you suggested',
      'ok show me the final total',
      'yes',
    ];

let conversation: string | undefined;
let failures = 0;
for (const text of turns) {
  const started = Date.now();
  const res = await call('/api/chat', {
    ...(conversation ? { conversation_id: conversation } : {}),
    input: { type: 'text', text },
  });
  const events = parse(await res.text());
  conversation ??= events.find((e) => e.event === 'conversation')?.data.conversation_id as
    string | undefined;
  const of = (n: string) => events.filter((e) => e.event === n).map((e) => e.data);
  const chip = (r: Record<string, unknown>) => `«${r.name}${r.price ? ` ₹${r.price}` : ''}»`;
  // Deltas and refs arrive in order: a ref event stands where its token was.
  let reply = events
    .map((e) =>
      e.event === 'message.delta' ? e.data.text : e.event === 'message.ref' ? chip(e.data) : '',
    )
    .join('');
  const correction = of('message.correction').at(-1);
  if (correction) {
    const refs = new Map(
      ((correction.refs as Array<Record<string, unknown>>) ?? []).map((r) => [r.token, chip(r)]),
    );
    reply = (correction.text as string).replace(
      /\[\[(D\d{4}|R\d{3})\]\]/g,
      (t) => (refs.get(t) as string) ?? t,
    );
  }
  console.log(`\n> ${text}   (${Date.now() - started} ms)`);
  for (const t of of('tool.end'))
    console.log(`  tool ${t.name}: ${t.code ?? t.outcome} — ${t.summary}`);
  for (const p of of('preview.ready'))
    console.log(`  preview: total ₹${(p.preview as { total: number }).total}`);
  for (const o of of('order.placed'))
    console.log(`  ORDER PLACED: ₹${(o.order as { total: number }).total}`);
  if (correction) console.log(`  corrected: ${(correction.reasons as string[]).join(', ')}`);
  for (const e of of('error')) {
    failures++;
    console.log(`  ERROR ${e.code}: ${e.message}`);
  }
  const u = of('usage')[0];
  if (u) console.log(`  tokens: ${u.tokens_in} in / ${u.tokens_out} out`);
  console.log(`  genie${u ? ` [${u.model}]` : ' [fast path]'}: ${reply}`);
}
process.exit(failures ? 1 : 0);
