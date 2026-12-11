#!/usr/bin/env bash
# Cypress job body: the cypress-io/github-action step of the
# .github/workflows/cypress-integration-*.yml workflows, recorded to Cypress
# Cloud in parallel across the job's `parallel:` instances.
#
# Cypress Cloud groups the parallel instances by GitLab's CI_PIPELINE_ID, which
# it reads itself, the way the GitHub action relies on GITHUB_RUN_ID.
set -euo pipefail

: "${SMAHT_CYPRESS_TARGET:?SMAHT_CYPRESS_TARGET must name the environment under test}"

case "${SMAHT_CYPRESS_TARGET}" in
    data) base_url=https://data.smaht.org/ ;;
    staging) base_url=https://staging.smaht.org/ ;;
    devtest) base_url=https://devtest.smaht.org/ ;;
    wolf) base_url=https://wolf.smaht.org/ ;;
    *) echo "Unknown SMAHT_CYPRESS_TARGET '${SMAHT_CYPRESS_TARGET}' (data, staging, devtest or wolf)" >&2; exit 1 ;;
esac

# Devtest has its own Auth0 application (GitHub secrets Auth0Client_Test /
# Auth0Secret_Test); every other target shares Auth0Client / Auth0Secret.
if [ "${SMAHT_CYPRESS_TARGET}" = devtest ]; then
    auth0_client="${SMAHT_AUTH0_CLIENT_TEST:-}"
    auth0_secret="${SMAHT_AUTH0_SECRET_TEST:-}"
    names="SMAHT_AUTH0_CLIENT_TEST/SMAHT_AUTH0_SECRET_TEST"
else
    auth0_client="${SMAHT_AUTH0_CLIENT:-}"
    auth0_secret="${SMAHT_AUTH0_SECRET:-}"
    names="SMAHT_AUTH0_CLIENT/SMAHT_AUTH0_SECRET"
fi
if [ -z "${auth0_client}" ] || [ -z "${auth0_secret}" ] || [ -z "${SMAHT_CYPRESS_RECORD_KEY:-}" ]; then
    echo "Set ${names} and SMAHT_CYPRESS_RECORD_KEY as protected, masked CI/CD variables." >&2
    exit 1
fi

export CYPRESS_RECORD_KEY="${SMAHT_CYPRESS_RECORD_KEY}"
export CYPRESS_Auth0Client="${auth0_client}"
export CYPRESS_Auth0Secret="${auth0_secret}"

node --version
npm ci
npx cypress verify
npx cypress run \
    --project ./deploy/post_deploy_testing \
    --record \
    --parallel \
    --browser chrome \
    --config "baseUrl=${base_url}"
