import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/lib/security.ts', 'src/lib/format.ts', 'src/lib/categorizer.ts'],
      reporter: ['text', 'html'],
    },
  },
});
