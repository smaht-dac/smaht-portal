#!/usr/bin/env bash
# Prepare a root-run GitLab job (Docker executor or CodeBuild shell executor) for
# the UNIT test suite: PostgreSQL server binaries, Node.js, a Python 3.11
# virtualenv, and an unprivileged user to run the build and tests as.
#
# Mirrors the "Install/Link Postgres" step of .github/workflows/main.yml, with a
# signed-by keyring instead of the deprecated apt-key and the codename read from
# /etc/os-release (lsb_release is absent from Debian container images).
set -euo pipefail

# shellcheck source=.gitlab/ci/lib.sh
. "$(dirname "$0")/lib.sh"

[ "$(id -u)" -eq 0 ] || command -v sudo >/dev/null 2>&1 \
    || smaht_die "unit-setup.sh needs root or sudo to install packages."

install_postgres() {
    local codename keyring
    # shellcheck disable=SC1091
    codename="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
    [ -n "${codename}" ] || smaht_die "Cannot read VERSION_CODENAME from /etc/os-release."
    keyring=/usr/share/keyrings/postgresql-pgdg.asc

    smaht_log "Installing PostgreSQL ${SMAHT_PG_VERSION} from apt.postgresql.org (${codename}-pgdg)"
    export DEBIAN_FRONTEND=noninteractive
    smaht_as_root apt-get update
    smaht_as_root apt-get install -y --no-install-recommends ca-certificates curl
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | smaht_as_root tee "${keyring}" >/dev/null
    echo "deb [signed-by=${keyring}] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main" \
        | smaht_as_root tee /etc/apt/sources.list.d/pgdg.list >/dev/null
    # The tests start their own server with initdb; do not create or start a default cluster.
    smaht_as_root mkdir -p /etc/postgresql-common
    echo 'create_main_cluster = false' | smaht_as_root tee /etc/postgresql-common/createcluster.conf >/dev/null
    smaht_as_root apt-get update
    smaht_as_root apt-get install -y --no-install-recommends \
        "postgresql-${SMAHT_PG_VERSION}" "postgresql-client-${SMAHT_PG_VERSION}"
    smaht_as_root ln -sf "/usr/lib/postgresql/${SMAHT_PG_VERSION}/bin/initdb" /usr/local/bin/initdb
}

node_major() {
    command -v node >/dev/null 2>&1 || return 0
    node --version | sed -E 's/^v([0-9]+).*/\1/'
}

install_node() {
    if [ "$(node_major)" = "${SMAHT_NODE_MAJOR}" ]; then
        smaht_log "Node.js $(node --version) already active"
        return
    fi
    if command -v n >/dev/null 2>&1; then
        # CodeBuild standard images manage Node.js with n (installed under /usr/local).
        smaht_log "Activating Node.js ${SMAHT_NODE_MAJOR} with n"
        smaht_as_root n "${SMAHT_NODE_MAJOR}"
        hash -r
    else
        local arch base tarball sums
        case "$(uname -m)" in
            x86_64) arch=x64 ;;
            aarch64 | arm64) arch=arm64 ;;
            *) smaht_die "Unsupported architecture $(uname -m) for Node.js." ;;
        esac
        base="https://nodejs.org/dist/latest-v${SMAHT_NODE_MAJOR}.x"
        sums="$(curl -fsSL "${base}/SHASUMS256.txt")"
        tarball="$(printf '%s\n' "${sums}" | awk -v a="linux-${arch}.tar.xz" '$2 ~ a"$" { print $2; exit }')"
        [ -n "${tarball}" ] || smaht_die "No linux-${arch} Node.js ${SMAHT_NODE_MAJOR} tarball listed at ${base}."
        smaht_log "Installing ${tarball}"
        curl -fsSL -o "/tmp/${tarball}" "${base}/${tarball}"
        (cd /tmp && printf '%s\n' "${sums}" | grep " ${tarball}\$" | sha256sum -c -)
        smaht_as_root tar -xJf "/tmp/${tarball}" -C /usr/local --strip-components=1 \
            --exclude CHANGELOG.md --exclude LICENSE --exclude README.md
        rm -f "/tmp/${tarball}"
        hash -r
    fi
    [ "$(node_major)" = "${SMAHT_NODE_MAJOR}" ] \
        || smaht_die "Expected Node.js ${SMAHT_NODE_MAJOR}, found $(node --version 2>/dev/null || echo none)."
}

find_python311() {
    local candidate
    for candidate in python3.11 python3 python; do
        if command -v "${candidate}" >/dev/null 2>&1 \
            && "${candidate}" -c 'import sys; sys.exit(sys.version_info[:2] != (3, 11))' 2>/dev/null; then
            command -v "${candidate}"
            return
        fi
    done
    if command -v pyenv >/dev/null 2>&1; then
        # CodeBuild standard images ship several pyenv versions.
        local version
        version="$(pyenv versions --bare | grep -E '^3\.11(\.|$)' | sort -V | tail -1 || true)"
        if [ -n "${version}" ]; then
            echo "$(pyenv root)/versions/${version}/bin/python3.11"
            return
        fi
    fi
    smaht_die "Python 3.11 is required (CI parity with .github/workflows/main.yml) but was not found."
}

# Let the unprivileged user execute an interpreter that lives under a private
# directory such as /root/.pyenv. Only directory search (x) is added, and only
# inside the disposable job environment.
open_path_to() {
    local dir
    dir="$(dirname "$(readlink -f "$1")")"
    while [ "${dir}" != "/" ]; do
        smaht_as_root chmod o+x "${dir}"
        dir="$(dirname "${dir}")"
    done
}

create_ci_user_and_venv() {
    local python owner
    python="$(find_python311)"
    smaht_log "Using $("${python}" --version) at ${python}"

    if [ "$(id -u)" -eq 0 ]; then
        owner="${SMAHT_CI_USER}"
        if ! id -u "${owner}" >/dev/null 2>&1; then
            useradd --create-home --shell /bin/bash "${owner}"
        fi
        open_path_to "${python}"
    else
        # A non-root runner (for example a dedicated VM user with sudo) runs everything as itself.
        owner="$(id -un)"
    fi
    smaht_as_root "${python}" -m venv "${SMAHT_CI_VENV}"
    smaht_as_root chown -R "${owner}" "${SMAHT_CI_VENV}"
    # make build writes into the checkout (node_modules, poetry.toml, generated INI files).
    smaht_as_root chown -R "${owner}" "${CI_PROJECT_DIR:-$PWD}"
}

install_postgres
install_node
create_ci_user_and_venv
smaht_log "UNIT environment ready"
