/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Two entry points: the side panel page and the background service worker.
// public/manifest.json is copied to dist/ as-is. The service worker must keep a
// fixed file name because the manifest points at it.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        sidepanel: 'sidepanel.html',
        print: 'print.html',
        offscreen: 'offscreen.html',
        background: 'src/background.ts',
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
