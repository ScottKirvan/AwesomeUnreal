import { describe, expect, it } from 'vitest';
import config from '../vitest.config.js';

type Project = { test?: { name?: string; maxWorkers?: number } };

describe('the Worker vitest config', () => {
  const projects = (config.test?.projects ?? []) as Project[];
  const project = (name: string) => projects.find((p) => p.test?.name === name)?.test;

  it('then the CPU-time tests run one file at a time, even when CI runs other files in parallel', () => {
    expect(project('cpu')?.maxWorkers).toBe(1);
  });

  it('then the other tests take the run-wide worker count', () => {
    expect(project('worker')?.maxWorkers).toBeUndefined();
  });
});
