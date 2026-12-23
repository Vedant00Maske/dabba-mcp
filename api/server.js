// Vercel Function: hands every /api/* and /mcp request (see vercel.json rewrites) to the Fastify app.
// The app is built by `pnpm build` (tsup → apps/server/dist) before Vercel bundles this file.
import app from '../apps/server/dist/index.js';

export default async function handler(req, res) {
  await app.ready();
  app.server.emit('request', req, res);
}
