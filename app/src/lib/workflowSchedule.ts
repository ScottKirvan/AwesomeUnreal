import { parse } from 'yaml';

interface WorkflowShape {
  on?: { schedule?: Array<{ cron?: unknown }> };
}

// Reads the schedule of a GitHub Actions workflow, so a hand-started run can size its
// slice from the same cron line as the scheduled runs. Which workflow file to read is
// the caller's choice (the CLI's --schedule-file).
export function cronFromWorkflow(workflowYaml: string): string {
  let workflow: unknown;
  try {
    workflow = parse(workflowYaml);
  } catch (err) {
    throw new Error(`Workflow has no schedule: it is not valid YAML (${(err as Error).message})`);
  }
  const on = (workflow as WorkflowShape | null)?.on;
  const schedule = typeof on === 'object' && on !== null ? on.schedule : undefined;
  if (!Array.isArray(schedule) || schedule.length === 0) {
    throw new Error('Workflow has no schedule trigger to take the runs per day from');
  }
  if (schedule.length !== 1 || typeof schedule[0]?.cron !== 'string') {
    throw new Error('Workflow schedule must have exactly one cron line to take the runs per day from');
  }
  return schedule[0].cron;
}
