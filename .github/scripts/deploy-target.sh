#!/usr/bin/env bash
# Chooses where a run deploys, for deploy.yml and code-review.yml. Push, schedule and
# repository_dispatch runs are production; a manual run (workflow_dispatch) is the target
# it chose. Production deploys only from main. Writes site_env and wrangler_env (empty for
# production, the top-level wrangler config) to $GITHUB_OUTPUT.
# Reads EVENT_NAME, DEPLOY_TARGET and the runner's GITHUB_REF.
set -euo pipefail

case "${EVENT_NAME:-}" in
  push | schedule | repository_dispatch) target=production ;;
  workflow_dispatch) target="${DEPLOY_TARGET:-}" ;;
  *)
    echo "::error title=Deploy target::No deploy target for a \"${EVENT_NAME:-}\" run."
    exit 1
    ;;
esac
case "$target" in
  staging) wrangler_env=staging ;;
  production)
    if [[ "${GITHUB_REF:-}" != "refs/heads/main" ]]; then
      echo "::error title=Deploy target::production deploys only from refs/heads/main, not ${GITHUB_REF:-}. Run it on main, or choose staging."
      exit 1
    fi
    wrangler_env=''
    ;;
  *)
    echo "::error title=Deploy target::Unknown deploy target \"$target\"; choose staging or production."
    exit 1
    ;;
esac
echo "Deploying $target from ${GITHUB_REF:-}."
echo "site_env=$target" >> "$GITHUB_OUTPUT"
echo "wrangler_env=$wrangler_env" >> "$GITHUB_OUTPUT"
