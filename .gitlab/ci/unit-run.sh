#!/usr/bin/env bash
# UNIT job body: the "Install Deps" and "QA (UNIT)" steps of
# .github/workflows/main.yml (make build, then make remote-test against the
# shared AWS test OpenSearch domain). Run unit-setup.sh first.
set -euo pipefail

# shellcheck source=.gitlab/ci/lib.sh
. "$(dirname "$0")/lib.sh"

case "${TEST_JOB_ID:-}" in
    *-test-*-) ;;
    # snovault uses TEST_JOB_ID verbatim as the index/queue prefix only when it
    # contains "-test-"; the trailing "-" keeps the cleanup wildcard from matching
    # a longer ID that merely starts with this one.
    *) smaht_die "TEST_JOB_ID must contain '-test-' and end with '-' (got '${TEST_JOB_ID:-}')." ;;
esac

smaht_unit_env
smaht_log "TEST_JOB_ID=${TEST_JOB_ID}"

smaht_as_ci_user make build
smaht_aws_auth
smaht_as_ci_user make remote-test
