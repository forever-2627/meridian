import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    projects: [
      {
        test: {
          name: 'unit',
          globals: true,
          environment: 'node',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.fixture.test.ts'],
        },
      },
      {
        test: {
          name: 'fixtures',
          globals: true,
          environment: 'node',
          include: ['src/**/*.fixture.test.ts'],
        },
      },
    ],
  },
});
