import { describe, expect, it } from 'vitest';
import { cronFromWorkflow } from '../src/lib/workflowSchedule.js';

describe('cronFromWorkflow', () => {
  it('returns the cron line of a workflow with one schedule', () => {
    const yaml = `on:\n  push:\n  schedule:\n    - cron: '30 */6 * * *'\njobs: {}\n`;
    expect(cronFromWorkflow(yaml)).toBe('30 */6 * * *');
  });

  it('rejects a workflow with no schedule trigger', () => {
    expect(() => cronFromWorkflow('on:\n  push:\njobs: {}\n')).toThrow(/no schedule/i);
  });

  it('rejects a workflow with more than one cron line, whose runs per day would be ambiguous', () => {
    const yaml = `on:\n  schedule:\n    - cron: '0 0 * * *'\n    - cron: '0 12 * * *'\n`;
    expect(() => cronFromWorkflow(yaml)).toThrow(/exactly one cron/i);
  });

  it('rejects text that is not a workflow', () => {
    expect(() => cronFromWorkflow('just some text')).toThrow(/no schedule/i);
  });
});
