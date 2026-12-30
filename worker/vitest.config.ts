import { defineConfig } from 'vitest/config';

const CPU_TESTS = 'test/*Cpu.test.ts';
const timeouts = { testTimeout: 60_000, hookTimeout: 120_000 };

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'worker', include: ['test/**/*.test.ts'], exclude: [CPU_TESTS], ...timeouts } },
      // The CPU figures are timings, so they run after every other file, one file at a time,
      // with no other workerd competing for the machine.
      { test: { name: 'cpu', include: [CPU_TESTS], sequence: { groupOrder: 1 }, maxWorkers: 1, ...timeouts } },
    ],
  },
});
