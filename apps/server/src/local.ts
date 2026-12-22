// Local development: the same app with listen().
import { buildApp } from './app.js';
import { createDeps } from './bootstrap.js';

const deps = createDeps();
const app = await buildApp(deps);
await app.listen({ port: deps.config.PORT, host: '127.0.0.1' });
