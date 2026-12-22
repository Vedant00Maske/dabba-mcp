import { defineConfig } from 'tsup';

// One bundle for the function: workspace packages are inlined, npm deps stay external.
export default defineConfig({
  entry: ['src/index.ts', 'src/local.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  noExternal: [/^@twiggy\//],
});
