import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { buildId, stampServiceWorker } from './client/src/pwa/buildId';

const BUILD = buildId(new Date());

// The cache name in the worker must change with every build without anyone editing it.
function stampWorker(id: string): Plugin {
  let from = '';
  let to = '';
  return {
    name: 'saathi-stamp-worker',
    apply: 'build',
    configResolved(config) {
      from = path.join(config.publicDir, 'sw.js');
      to = path.resolve(config.root, config.build.outDir, 'sw.js');
    },
    writeBundle() {
      fs.writeFileSync(to, stampServiceWorker(fs.readFileSync(from, 'utf8'), id));
    },
  };
}

export default defineConfig({
  root: 'client',
  plugins: [react(), stampWorker(BUILD)],
  define: { __BUILD_ID__: JSON.stringify(BUILD) },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
  build: { outDir: 'dist', emptyOutDir: true },
  // The build machine on the free plan is slow: a test gets 30 s there before it counts as hung.
  test: { include: ['src/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
