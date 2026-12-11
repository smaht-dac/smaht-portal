# shellcheck shell=bash
# Shared helpers for the GitLab CI scripts in this directory.
#
# Source this file; do not execute it. GitLab runs `script` and `after_script`
# in separate shells, so every entry point re-sources it to rebuild PATH, the
# Python virtualenv and the AWS credential environment.
#
# See docs/operations/gitlab_ci.md for the variables these helpers read.

: "${SMAHT_CI_USER:=smahtci}"
: "${SMAHT_CI_VENV:=/opt/smaht-ci-venv}"
: "${SMAHT_PG_VERSION:=11}"
: "${SMAHT_NODE_MAJOR:=20}"
: "${SMAHT_AWS_AUTH:=oidc}"
: "${AWS_DEFAULT_REGION:=us-east-1}"
export SMAHT_CI_USER SMAHT_CI_VENV SMAHT_PG_VERSION SMAHT_NODE_MAJOR SMAHT_AWS_AUTH AWS_DEFAULT_REGION

smaht_log() {
    printf '[smaht-ci] %s\n' "$*" >&2
}

smaht_die() {
    smaht_log "ERROR: $*"
    exit 1
}

# Run a command as root, using sudo only when the job is not already root.
smaht_as_root() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    else
        sudo "$@"
    fi
}

# PATH and virtualenv used by the UNIT job's build, test and cleanup commands.
smaht_unit_env() {
    export PATH="${SMAHT_CI_VENV}/bin:/usr/lib/postgresql/${SMAHT_PG_VERSION}/bin:${PATH}"
    export VIRTUAL_ENV="${SMAHT_CI_VENV}"
}

# Configure AWS credentials for the current shell.
#
#   oidc   - exchange this job's GitLab ID token (SMAHT_AWS_ID_TOKEN, minted by the
#            job's id_tokens block) for the role in SMAHT_AWS_ROLE_ARN. botocore reads
#            AWS_ROLE_ARN + AWS_WEB_IDENTITY_TOKEN_FILE natively and refreshes the
#            session itself, so long test runs do not outlive their credentials.
#   runner - use the credentials the runner already provides (the CodeBuild
#            project's service role, or an instance profile).
#
# S3_UPLOAD_ROLE_ARN is the role the tests assume for temporary S3 credentials.
# GitHub Actions passes the OIDC role itself; do the same unless it is set apart.
smaht_aws_auth() {
    case "${SMAHT_AWS_AUTH}" in
        oidc)
            [ -n "${SMAHT_AWS_ROLE_ARN:-}" ] || smaht_die "SMAHT_AWS_AUTH=oidc needs SMAHT_AWS_ROLE_ARN (a protected CI/CD variable)."
            [ -n "${SMAHT_AWS_ID_TOKEN:-}" ] || smaht_die "SMAHT_AWS_AUTH=oidc needs the job's SMAHT_AWS_ID_TOKEN id_token."
            local token_dir="/tmp/smaht-aws-${CI_JOB_ID:-local}"
            (umask 077 && mkdir -p "${token_dir}" && printf '%s' "${SMAHT_AWS_ID_TOKEN}" > "${token_dir}/web-identity-token")
            # The tests and cleanup run as the unprivileged CI user, which must read the token.
            if [ "$(id -u)" -eq 0 ] && id -u "${SMAHT_CI_USER}" >/dev/null 2>&1; then
                chown -R "${SMAHT_CI_USER}" "${token_dir}"
            fi
            export AWS_ROLE_ARN="${SMAHT_AWS_ROLE_ARN}"
            export AWS_WEB_IDENTITY_TOKEN_FILE="${token_dir}/web-identity-token"
            export AWS_ROLE_SESSION_NAME="gitlab-${CI_PROJECT_ID:-0}-${CI_JOB_ID:-0}"
            export S3_UPLOAD_ROLE_ARN="${SMAHT_S3_UPLOAD_ROLE_ARN:-${SMAHT_AWS_ROLE_ARN}}"
            ;;
        runner)
            [ -n "${SMAHT_S3_UPLOAD_ROLE_ARN:-}" ] || smaht_die "SMAHT_AWS_AUTH=runner needs SMAHT_S3_UPLOAD_ROLE_ARN (a protected CI/CD variable)."
            export S3_UPLOAD_ROLE_ARN="${SMAHT_S3_UPLOAD_ROLE_ARN}"
            ;;
        *)
            smaht_die "Unknown SMAHT_AWS_AUTH '${SMAHT_AWS_AUTH}' (expected oidc or runner)."
            ;;
    esac
    export AWS_DEFAULT_REGION
}

# Run a command as the unprivileged CI user, keeping the job environment.
# PostgreSQL's initdb and postgres refuse to run as root, and the GitLab
# Docker executor and the CodeBuild shell executor both run jobs as root.
smaht_as_ci_user() {
    if [ "$(id -u)" -ne 0 ]; then
        "$@"
        return
    fi
    # runuser without --login keeps the environment except HOME/SHELL/USER/LOGNAME,
    # which are set for the target user.
    runuser -u "${SMAHT_CI_USER}" -- "$@"
}

# The remote OpenSearch host that `make remote-test` targets, read from the
# Makefile so the cleanup step can never drift from the host the tests used.
smaht_remote_test_es() {
    awk '
        /^remote-test:/ { in_target = 1; next }
        in_target && /^[^\t]/ { exit }
        in_target {
            for (i = 1; i < NF; i++) if ($i == "--es") { print $(i + 1); exit }
        }
    ' "${CI_PROJECT_DIR:-.}/Makefile"
}
