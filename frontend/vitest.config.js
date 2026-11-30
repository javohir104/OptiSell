import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Unit / integration tests (npm test). Kept apart from vite.config.js so the app build is unchanged.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['src/test/setup.js'],
    // Integration tests start the real backend in memory; one file at a time keeps ports and
    // module state simple.
    fileParallelism: false,
    testTimeout: 20000,
  },
});
