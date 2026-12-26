import type { SiteEnvironment } from '../../../site-address.mjs';

export interface RefreshDispatch {
  ref: string;
  inputs: { enrich_mode: 'single'; target: string; deploy_target: SiteEnvironment };
}

// The body of the deploy.yml workflow_dispatch that refreshes one resource. The deploy
// target is the environment the page was built for, so a staging page never queues a
// production deploy. It is always sent, because the workflow's own default is staging;
// the workflow refuses an unknown one. Only the type is imported: the browser bundle must
// not carry every environment's address.
export function refreshDispatch({
  resourceId,
  ref,
  deployTarget,
}: {
  resourceId: string;
  ref: string;
  deployTarget: string | null;
}): RefreshDispatch {
  if (!deployTarget) throw new Error('The refresh button has no deploy target');
  return {
    ref,
    inputs: { enrich_mode: 'single', target: resourceId, deploy_target: deployTarget as SiteEnvironment },
  };
}
