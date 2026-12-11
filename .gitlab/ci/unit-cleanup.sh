#!/usr/bin/env bash
# UNIT after_script: the always-run "Cleanup" step of .github/workflows/main.yml,
# which deletes this job's indices from the shared test OpenSearch domain.
#
# GitLab runs after_script in a fresh shell (so credentials are acquired again)
# even when the job failed or, on current GitLab, was canceled. A failure here
# never changes the job result, so it only warns.
set -uo pipefail

# shellcheck source=.gitlab/ci/lib.sh
. "$(dirname "$0")/lib.sh"

smaht_unit_env

if [ -z "${TEST_JOB_ID:-}" ]; then
    smaht_log "WARNING: TEST_JOB_ID is unset; nothing to clean up."
    exit 0
fi
if [ ! -x "${SMAHT_CI_VENV}/bin/poetry" ]; then
    smaht_log "Poetry was never installed (the job stopped before make build); no test indices to clean up."
    exit 0
fi

es_host="$(smaht_remote_test_es)"
if [ -z "${es_host}" ]; then
    smaht_log "WARNING: could not read the remote-test OpenSearch host from the Makefile; indices ${TEST_JOB_ID}* were not wiped."
    exit 0
fi

# smaht_aws_auth exits on a configuration error; probe it in a subshell first so
# the warning below is printed instead.
if ! (smaht_aws_auth); then
    smaht_log "WARNING: AWS credentials unavailable; indices ${TEST_JOB_ID}* on ${es_host} were not wiped."
    exit 0
fi
smaht_aws_auth

smaht_log "Wiping indices ${TEST_JOB_ID}* on ${es_host}"
if ! smaht_as_ci_user poetry run wipe-test-indices "${TEST_JOB_ID}" "${es_host}"; then
    smaht_log "WARNING: wipe-test-indices failed; indices ${TEST_JOB_ID}* may remain on ${es_host}."
fi
exit 0
