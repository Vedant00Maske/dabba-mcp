// Smoke test a running server over real HTTP with the MCP SDK client: pnpm tsx scripts/mcp-smoke.ts [base]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = process.argv[2] ?? 'http://localhost:3000';
const tokenRes = await fetch(`${base}/api/eval/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
});
const { token } = (await tokenRes.json()) as { token: string };
const client = new Client({ name: 'mcp-smoke', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }),
);
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return r.structuredContent as Record<string, unknown>;
};
const { tools } = await client.listTools();
console.log('tools:', tools.length);
console.log('get_menu R001 ok:', (await call('get_menu', { restaurant_id: 'R001' })).ok);
console.log('add D0001:', JSON.stringify((await call('add_to_cart', { dish_id: 'D0001' })).ok));
console.log(
  'add D0002 (nonveg):',
  JSON.stringify((await call('add_to_cart', { dish_id: 'D0002' })).error),
);
const p = await call('preview_order');
console.log('preview total:', p.total, 'deliver_to:', p.deliver_to);
const placed = await call('place_order', { confirmation_id: p.confirmation_id });
console.log('placed:', JSON.stringify((placed.order as { status: string }).status));
await client.close();
