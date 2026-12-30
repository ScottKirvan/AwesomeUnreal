import type { DeployOutcome } from '../../../app/src/lib/adminQueue.js';
import type { Outbound } from '../github.js';
import { canStartWorkflows, startWorkflow, type WorkflowEnv } from '../workflows.js';

export const DEPLOY_WORKFLOW = 'deploy.yml';

export type DeployEnv = WorkflowEnv;

export const canStartDeploy = canStartWorkflows;

// deploy.yml's workflow_dispatch, as autoQA's published verdict starts it: an incremental
// enrichment, which reads this target's listed submissions from D1.
export function startDeploy(env: DeployEnv, outbound: Outbound, now: number = Date.now()): Promise<DeployOutcome> {
  return startWorkflow(env, outbound, DEPLOY_WORKFLOW, { enrich_mode: 'incremental', deploy_target: env.SITE_ENV }, now);
}
