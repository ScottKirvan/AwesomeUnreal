import { call, GitHubError, type GitHubApp, type InstallationScope, installationToken, type Outbound } from './github.js';

// The Worker starts workflows in this repository with the refresh GitHub App
// (cloudflare.md §5): installed only here, with Actions read/write and nothing else.
// `[Proposed — unconfirmed]`
export const WORKFLOW_REPO = 'ScottKirvan/AwesomeUnreal';
export const WORKFLOW_SCOPE: InstallationScope = { repository: WORKFLOW_REPO, permissions: { actions: 'write' } };
export const DISPATCH_TIMEOUT_MS = 5000;

export interface WorkflowEnv {
  SITE_ENV: string;
  GITHUB_REFRESH_APP_CLIENT_ID?: string;
  GITHUB_REFRESH_APP_PRIVATE_KEY?: string;
  // The branch this Worker was deployed from, which `wrangler deploy --var` sets in
  // deploy.yml; staging runs workflows from it, so a branch under test stays on staging.
  DEPLOY_REF?: string;
}

export type WorkflowOutcome = { status: 'started' } | { status: 'not_configured' } | { status: 'failed'; message: string };

export function refreshApp(env: WorkflowEnv): GitHubApp | null {
  const clientId = env.GITHUB_REFRESH_APP_CLIENT_ID?.trim();
  const privateKey = env.GITHUB_REFRESH_APP_PRIVATE_KEY;
  return clientId && privateKey ? { clientId, privateKey } : null;
}

// Production runs only from main (deploy.yml and check-deploy-config refuse anything else).
export function workflowRef(env: WorkflowEnv): string | null {
  if (env.SITE_ENV === 'production') return 'main';
  return env.DEPLOY_REF?.trim() || null;
}

export function canStartWorkflows(env: WorkflowEnv): boolean {
  return refreshApp(env) !== null && workflowRef(env) !== null;
}

// https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
export async function startWorkflow(
  env: WorkflowEnv,
  outbound: Outbound,
  workflow: string,
  inputs: Record<string, string>,
  now: number = Date.now(),
): Promise<WorkflowOutcome> {
  const app = refreshApp(env);
  const ref = workflowRef(env);
  if (!app || !ref) return { status: 'not_configured' };
  const signal = AbortSignal.timeout(DISPATCH_TIMEOUT_MS);
  try {
    const token = await installationToken(app, outbound, signal, now, WORKFLOW_SCOPE);
    await call(outbound, 'dispatch', `/repos/${WORKFLOW_REPO}/actions/workflows/${workflow}/dispatches`, token, signal, { ref, inputs });
    return { status: 'started' };
  } catch (error) {
    const message =
      error instanceof GitHubError ? `GitHub answered ${error.status} to the ${error.step} request`
      : signal.aborted ? `GitHub did not answer within ${DISPATCH_TIMEOUT_MS / 1000} seconds`
      : 'GitHub could not be reached';
    return { status: 'failed', message };
  }
}
