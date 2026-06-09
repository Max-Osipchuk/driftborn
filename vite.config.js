import { defineConfig } from 'vite';

export default defineConfig({
  base: '/driftborn/',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200
  }
});
