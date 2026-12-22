// Vercel entry: exports the Fastify app. Exact wiring is verified in the M0 deploy spike.
import { buildApp } from './app.js';
import { createDeps } from './bootstrap.js';

const app = await buildApp(createDeps());
await app.ready();
export default app;
