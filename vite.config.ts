import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: 'src/web',
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:4317',
      '/events': 'http://127.0.0.1:4317',
    },
  },
  test: {
    root: repoRoot,
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
