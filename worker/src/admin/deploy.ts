import type { DeployOutcome } from '../../../app/src/lib/adminQueue.js';
import { call, GitHubError, type GitHubApp, type InstallationScope, installationToken, type Outbound } from '../github.js';

// Starting a deploy is the only thing the Worker asks of this repository, so it uses the
// refresh GitHub App (cloudflare.md §5): installed only here, with Actions read/write and
// nothing else, apart from the submission App. `[Proposed — unconfirmed]`
export const DEPLOY_REPO = 'ScottKirvan/AwesomeUnreal';
export const DEPLOY_WORKFLOW = 'deploy.yml';
export const DEPLOY_SCOPE: InstallationScope = { repository: DEPLOY_REPO, permissions: { actions: 'write' } };
export const DISPATCH_TIMEOUT_MS = 5000;

export interface DeployEnv {
  SITE_ENV: string;
  GITHUB_REFRESH_APP_CLIENT_ID?: string;
  GITHUB_REFRESH_APP_PRIVATE_KEY?: string;
  // The branch this Worker was deployed from, which `wrangler deploy --var` sets in
  // deploy.yml; staging redeploys it, so a branch under test stays on staging.
  DEPLOY_REF?: string;
}

export function refreshApp(env: DeployEnv): GitHubApp | null {
  const clientId = env.GITHUB_REFRESH_APP_CLIENT_ID?.trim();
  const privateKey = env.GITHUB_REFRESH_APP_PRIVATE_KEY;
  return clientId && privateKey ? { clientId, privateKey } : null;
}

// Production deploys only from main (deploy.yml and check-deploy-config refuse anything else).
export function deployRef(env: DeployEnv): string | null {
  if (env.SITE_ENV === 'production') return 'main';
  return env.DEPLOY_REF?.trim() || null;
}

export function canStartDeploy(env: DeployEnv): boolean {
  return refreshApp(env) !== null && deployRef(env) !== null;
}

// deploy.yml's workflow_dispatch, as autoQA's published verdict starts it: an incremental
// enrichment, which reads this target's listed submissions from D1.
// https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event
export async function startDeploy(env: DeployEnv, outbound: Outbound, now: number = Date.now()): Promise<DeployOutcome> {
  const app = refreshApp(env);
  const ref = deployRef(env);
  if (!app || !ref) return { status: 'not_configured' };
  const signal = AbortSignal.timeout(DISPATCH_TIMEOUT_MS);
  try {
    const token = await installationToken(app, outbound, signal, now, DEPLOY_SCOPE);
    await call(outbound, 'dispatch', `/repos/${DEPLOY_REPO}/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`, token, signal, {
      ref,
      inputs: { enrich_mode: 'incremental', deploy_target: env.SITE_ENV },
    });
    return { status: 'started' };
  } catch (error) {
    const message =
      error instanceof GitHubError ? `GitHub answered ${error.status} to the ${error.step} request`
      : signal.aborted ? `GitHub did not answer within ${DISPATCH_TIMEOUT_MS / 1000} seconds`
      : 'GitHub could not be reached';
    return { status: 'failed', message };
  }
}
