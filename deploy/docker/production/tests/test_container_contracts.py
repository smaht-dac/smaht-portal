"""Container configuration contracts and executable startup-template behavior."""

import configparser
import os
import re
import shlex
import subprocess
import time
import tomllib

import pytest
import yaml

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
OKTA_TEMPLATE = "deploy/docker/production/smaht_any_alpha.ini"


def _read(rel):
    with open(os.path.join(REPO, rel), encoding="utf-8") as fh:
        return fh.read()


PRODUCTION_DHI_BASE_IMAGE = "dhi.io/python:3.11-debian13-sfw-dev"
# The digest the CodeBuild projects were previously pinned to; an override still
# carrying it must not freeze builds.
STALE_DHI_DIGEST = "sha256:c7288562a4492de0c1f1ff851e7eee1f2d0cd4f9e5ae5fef0701188344c7be83"
DHI_BASE_SCRIPT = "deploy/docker/production/dhi_base_image.sh"
NGINX_INSTALL_SCRIPT = "deploy/docker/production/install_nginx_debian.sh"


def _ci_docker_steps():
    workflow = yaml.safe_load(_read(".github/workflows/main.yml"))
    return workflow["jobs"]["build"]


@pytest.mark.unit
def test_ci_builds_the_production_dhi_base_after_authenticating():
    job = _ci_docker_steps()
    assert job["strategy"]["fail-fast"] is False
    steps = job["steps"]
    names = [step.get("name") for step in steps]
    login = next(step for step in steps if step.get("uses") == "docker/login-action@v3")
    public = steps[names.index("Docker Build")]
    dhi = steps[names.index("Docker Build (production DHI base)")]
    dhi_smoke = steps[names.index("Non-root nginx request-body smoke test (production DHI base)")]
    # The portable public-base build needs no credentials, so it runs first.
    assert steps.index(public) < steps.index(login) < steps.index(dhi) < steps.index(dhi_smoke)
    docker_only = "${{ matrix.test_type == 'DOCKER' }}"
    assert login["if"] == public["if"] == dhi["if"] == dhi_smoke["if"] == docker_only
    assert login["with"] == {
        "registry": "dhi.io",
        "username": "${{ secrets.DHI_USERNAME }}",
        "password": "${{ secrets.DHI_TOKEN }}",
    }
    assert dhi["env"]["DHI_BASE_IMAGE"] == PRODUCTION_DHI_BASE_IMAGE
    # Resolve the floating tag fresh, then build on that exact digest.
    resolve = f'DHI_BASE_REF=$(sh {DHI_BASE_SCRIPT} resolve "$DHI_BASE_IMAGE")'
    assert resolve in dhi["run"]
    assert dhi["run"].index(resolve) < dhi["run"].index("docker build --pull")
    assert '--build-arg BASE_IMAGE="$DHI_BASE_REF"' in dhi["run"]
    assert "smaht-portal:ci-dhi" in dhi["run"] and "smaht-portal:ci-dhi" in dhi_smoke["run"]


@pytest.mark.unit
def test_production_codebuild_ships_the_dhi_base_and_fails_closed():
    spec = yaml.safe_load(_read("buildspec.yml"))
    assert spec["env"]["variables"]["DHI_BASE_IMAGE"] == PRODUCTION_DHI_BASE_IMAGE
    assert spec["env"]["secrets-manager"] == {
        "DHI_USERNAME": "dhi-registry-credentials:username",
        "DHI_TOKEN": "dhi-registry-credentials:token",
    }
    pre_build, build = spec["phases"]["pre_build"], spec["phases"]["build"]
    assert pre_build["on-failure"] == build["on-failure"] == "ABORT"
    guard = f'sh {DHI_BASE_SCRIPT} validate "$DHI_BASE_IMAGE"'
    login = next(c for c in pre_build["commands"] if "docker login dhi.io" in c)
    # The image reference is validated before any registry credential is used.
    assert pre_build["commands"].index(guard) < pre_build["commands"].index(login)
    # The token reaches docker on stdin, never on the command line.
    assert "--password-stdin" in login and '"$DHI_TOKEN" |' in login
    builds = [c for c in build["commands"] if "docker build" in c]
    # One self-contained command: resolve the tag fresh, then build on that exact
    # digest, so nothing depends on shell state carried between buildspec commands.
    assert builds == [
        f'DHI_BASE_REF=$(sh {DHI_BASE_SCRIPT} resolve "$DHI_BASE_IMAGE")'
        ' && echo "Building the Docker image on $DHI_BASE_REF..."'
        ' && docker build --pull --build-arg BASE_IMAGE="$DHI_BASE_REF"'
        ' --label org.opencontainers.image.base.name="$DHI_BASE_REF"'
        ' -t $IMAGE_REPO_NAME:$IMAGE_TAG .'
    ]


def _run_dhi_base_script(mode, value, tmp_path, pull_output="", pull_status=0, repo_digests="",
                         log_name="docker.log"):
    """Run the DHI base script with a fake `docker` that records its arguments."""
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir(exist_ok=True)
    (tmp_path / "pull.out").write_text(pull_output)
    (tmp_path / "inspect.out").write_text(repo_digests)
    docker = fake_bin / "docker"
    docker.write_text(
        "#!/bin/sh\n"
        f'echo "$*" >> "{tmp_path / log_name}"\n'
        'case "$1" in\n'
        f'  pull) cat "{tmp_path / "pull.out"}"; exit {pull_status} ;;\n'
        f'  image) cat "{tmp_path / "inspect.out"}" ;;\n'
        '  *) exit 99 ;;\n'
        'esac\n'
    )
    docker.chmod(0o755)
    result = subprocess.run(
        ["sh", os.path.join(REPO, DHI_BASE_SCRIPT), mode, value],
        env={"PATH": f"{fake_bin}{os.pathsep}{os.defpath}"},
        capture_output=True, text=True,
    )
    log = tmp_path / log_name
    calls = log.read_text().splitlines() if log.exists() else []
    return result, calls


@pytest.mark.unit
@pytest.mark.parametrize("value,normalized", [
    (PRODUCTION_DHI_BASE_IMAGE, False),
    (f"{PRODUCTION_DHI_BASE_IMAGE}@{STALE_DHI_DIGEST}", True),   # old CodeBuild override
    (f"{PRODUCTION_DHI_BASE_IMAGE}@sha256:{'a' * 64}", True),     # any digest pinned on the tag
])
def test_dhi_base_guard_accepts_the_floating_tag_and_drops_pinned_digests(value, normalized, tmp_path):
    result, calls = _run_dhi_base_script("validate", value, tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout == PRODUCTION_DHI_BASE_IMAGE + "\n"
    assert ("ignoring pinned digest" in result.stderr) is normalized
    assert calls == []  # validation never touches the registry


@pytest.mark.unit
@pytest.mark.parametrize("value", [
    "",
    "python:3.11.16-slim-bookworm",
    "docker.io/python@sha256:" + "0" * 64,
    "dhi.io/python@sha256:" + "0" * 64,                      # digest without the tag
    "dhi.io/python:3.12-debian13-sfw-dev",                   # other Python
    "dhi.io/python:3.11-debian12-sfw-dev",                   # other Debian release
    "dhi.io/python:3.11-debian13-dev",                       # other variant
    "dhi.io/python:3.11-debian13-sfw-dev-extra",
    "dhi.io/node:3.11-debian13-sfw-dev",                     # other repository
    "evil.example/python:3.11-debian13-sfw-dev",             # other registry
    "dhi.io.evil.example/python:3.11-debian13-sfw-dev",
    PRODUCTION_DHI_BASE_IMAGE + " ",
    PRODUCTION_DHI_BASE_IMAGE + ";id",
    PRODUCTION_DHI_BASE_IMAGE + "@sha256:",
    PRODUCTION_DHI_BASE_IMAGE + "@sha256:" + "0" * 63,
    PRODUCTION_DHI_BASE_IMAGE + "@sha256:" + "0" * 65,
    PRODUCTION_DHI_BASE_IMAGE + "@sha256:" + "A" * 64,
    PRODUCTION_DHI_BASE_IMAGE + "@sha256:" + "0" * 63 + "\n",
    PRODUCTION_DHI_BASE_IMAGE + "@sha512:" + "0" * 64,
])
@pytest.mark.parametrize("mode", ["validate", "resolve"])
def test_dhi_base_guard_rejects_anything_else_before_using_docker(mode, value, tmp_path):
    result, calls = _run_dhi_base_script(mode, value, tmp_path)
    assert result.returncode != 0
    assert result.stdout == ""
    assert calls == []


FRESH_DIGEST = "f" * 64


@pytest.mark.unit
@pytest.mark.parametrize("value", [PRODUCTION_DHI_BASE_IMAGE, f"{PRODUCTION_DHI_BASE_IMAGE}@{STALE_DHI_DIGEST}"])
def test_dhi_base_resolve_pulls_the_tag_fresh_and_pins_the_pulled_digest(value, tmp_path):
    pull = (f"3.11-debian13-sfw-dev: Pulling from python\nDigest: sha256:{FRESH_DIGEST}\n"
            f"Status: Downloaded newer image for {PRODUCTION_DHI_BASE_IMAGE}\n{PRODUCTION_DHI_BASE_IMAGE}\n")
    # A reused (cached) host still has the stale digest recorded; it must not win.
    cached = f"dhi.io/python@{STALE_DHI_DIGEST}\n"
    result, calls = _run_dhi_base_script("resolve", value, tmp_path, pull_output=pull, repo_digests=cached)
    assert result.returncode == 0, result.stderr
    assert result.stdout == f"{PRODUCTION_DHI_BASE_IMAGE}@sha256:{FRESH_DIGEST}\n"
    assert f"resolved {PRODUCTION_DHI_BASE_IMAGE} to sha256:{FRESH_DIGEST}" in result.stderr
    # Always pulls the floating tag, never the override's stale digest.
    assert calls == [f"pull {PRODUCTION_DHI_BASE_IMAGE}"]


@pytest.mark.unit
def test_dhi_base_resolve_falls_back_to_an_unambiguous_repo_digest(tmp_path):
    repo_digests = f"dhi.io/python@sha256:{FRESH_DIGEST}\nother.example/python@{STALE_DHI_DIGEST}\n"
    result, calls = _run_dhi_base_script("resolve", PRODUCTION_DHI_BASE_IMAGE, tmp_path,
                                         pull_output="Status: Image is up to date\n", repo_digests=repo_digests)
    assert result.returncode == 0, result.stderr
    assert result.stdout == f"{PRODUCTION_DHI_BASE_IMAGE}@sha256:{FRESH_DIGEST}\n"
    assert calls[0] == f"pull {PRODUCTION_DHI_BASE_IMAGE}"


@pytest.mark.unit
@pytest.mark.parametrize("pull_output,pull_status,repo_digests", [
    (f"Digest: sha256:{FRESH_DIGEST}\n", 1, ""),                   # pull failed: no cached fallback
    ("", 0, ""),                                                    # no digest anywhere
    ("", 0, f"dhi.io/python@sha256:{FRESH_DIGEST}\ndhi.io/python@{STALE_DHI_DIGEST}\n"),  # ambiguous cache
    ("", 0, "dhi.io/python@sha256:abc\n"),                         # malformed
    ("", 0, f"dhiXio/python@sha256:{FRESH_DIGEST}\n"),              # lookalike repository
    (f"Digest: sha256:{FRESH_DIGEST}\nDigest: {STALE_DHI_DIGEST}\n", 0, ""),  # ambiguous pull output
])
def test_dhi_base_resolve_fails_closed(pull_output, pull_status, repo_digests, tmp_path):
    result, _ = _run_dhi_base_script("resolve", PRODUCTION_DHI_BASE_IMAGE, tmp_path, pull_output=pull_output,
                                     pull_status=pull_status, repo_digests=repo_digests)
    assert result.returncode != 0
    assert result.stdout == ""


@pytest.mark.unit
def test_nginx_install_script_ensures_the_adm_group_before_installing_packages():
    """nginx.org's postinst chowns /var/log/nginx to nginx:adm; the DHI base lacks adm."""
    script = _read(NGINX_INSTALL_SCRIPT)
    ensure = "{ grep -q '^adm:' /etc/group || addgroup --system adm; }"
    assert ensure in script
    assert script.index(ensure) < script.index("$nginxPackages \\\n                        gettext-base")


def _run_nginx_installer(tmp_path, os_release_text):
    """Run the real installer up to its first package step (a stubbed addgroup)."""
    os_release = tmp_path / "os-release"
    os_release.write_text(os_release_text)
    stub = tmp_path / "bin"
    stub.mkdir(exist_ok=True)
    (stub / "addgroup").write_text('#!/bin/sh\necho "reached-install PKG_RELEASE=$PKG_RELEASE"\nexit 97\n')
    (stub / "addgroup").chmod(0o755)
    return subprocess.run(
        ["bash", os.path.join(REPO, NGINX_INSTALL_SCRIPT)],
        env={"OS_RELEASE_FILE": str(os_release), "PATH": f"{stub}{os.pathsep}{os.defpath}"},
        capture_output=True, text=True,
    )


@pytest.mark.unit
@pytest.mark.parametrize("codename", ["bullseye", "buster", "sid", ""])
def test_nginx_install_script_refuses_unsupported_debian_releases(codename, tmp_path):
    result = _run_nginx_installer(tmp_path, f"VERSION_CODENAME={codename}\n")
    assert result.returncode == 1
    assert "unsupported base image Debian release" in result.stderr
    assert "reached-install" not in result.stdout


@pytest.mark.unit
def test_nginx_install_script_refuses_a_missing_codename(tmp_path):
    result = _run_nginx_installer(tmp_path, "ID=debian\n")
    assert result.returncode == 1
    assert "reached-install" not in result.stdout


@pytest.mark.unit
@pytest.mark.parametrize("os_release,codename", [
    # Shapes of the real files: Debian slim bookworm, and the DHI Debian 13 base.
    ('PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nVERSION_ID="12"\nVERSION_CODENAME=bookworm\nID=debian\n',
     "bookworm"),
    ('PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nVERSION_ID="13"\nVERSION_CODENAME=trixie\nID=debian\n',
     "trixie"),
])
def test_nginx_install_script_pins_packages_for_the_detected_release(os_release, codename, tmp_path):
    result = _run_nginx_installer(tmp_path, os_release)
    assert f"reached-install PKG_RELEASE=1~{codename}" in result.stdout, result.stderr
    assert "unsupported" not in result.stderr


@pytest.mark.unit
def test_log_shipper_quietly_tails_all_app_files(tmp_path):
    """Execute the configured shipper against relocated worker log files."""
    config = configparser.ConfigParser(interpolation=None)
    config.read_string(_read("deploy/docker/production/supervisord.conf"))
    worker_paths = {
        config[section]["stdout_logfile"]
        for section in config.sections()
        if section.startswith("program:smaht")
    }
    assert len(worker_paths) == 5
    relocated = {
        path: str(tmp_path / os.path.basename(path)) for path in worker_paths
    }
    for path in relocated.values():
        with open(path, "w"):
            pass
    args = [
        relocated.get(arg, arg)
        for arg in shlex.split(config["program:log-shipper"]["command"])
    ]
    process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        time.sleep(0.2)
        for index, path in enumerate(sorted(relocated.values())):
            with open(path, "a") as log_file:
                log_file.write(f'{{"event":{index}}}\n')
        time.sleep(1.2)
    finally:
        process.terminate()
        output, _ = process.communicate(timeout=2)

    assert sorted(output.splitlines()) == [
        f'{{"event":{index}}}' for index in range(len(worker_paths))
    ]


def _render_template(**okta_env):
    """Render the production.ini output contract using the startup consumer."""
    import io

    from dcicutils.env_utils import EnvUtils
    from dcicutils.misc_utils import override_environ

    from deploy.docker.production.assume_identity import SMAHTDockerIniFileManager

    EnvUtils.set_declared_data(EnvUtils.SAMPLE_TEMPLATE_FOR_CGAP_TESTING)

    class _Manager(SMAHTDockerIniFileManager):
        TEMPLATE_DIR = os.path.join(REPO, "deploy", "ini_files")
        PYPROJECT_FILE_NAME = os.path.join(REPO, "pyproject.toml")

    env = {"ENCODED_OKTA_ISSUER": None, "ENCODED_OKTA_CLIENT": None,
           "ENCODED_OKTA_SCOPES": None, "ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED": None,
           "IDENTITY": None, "ENV_NAME": "smaht-test"}
    env.update(okta_env)
    out = io.StringIO()
    with override_environ(**env):
        _Manager.build_ini_stream_from_template(os.path.join(REPO, OKTA_TEMPLATE), out)
    return out.getvalue()


def _setting(rendered, key):
    m = re.search(r"^%s\s*=\s*(.*)$" % re.escape(key), rendered, re.MULTILINE)
    return None if m is None else m.group(1).strip()


@pytest.mark.unit
def test_okta_settings_are_materialized_into_production_ini():
    rendered = _render_template(
        ENCODED_OKTA_ISSUER="https://example.okta.com/oauth2/default",
        ENCODED_OKTA_CLIENT="0oa1example2client3id",
        ENCODED_OKTA_SCOPES="openid email profile",
        ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED="false",
    )
    assert _setting(rendered, "okta.issuer") == "https://example.okta.com/oauth2/default"
    assert _setting(rendered, "okta.client") == "0oa1example2client3id"
    assert _setting(rendered, "okta.scopes") == "openid email profile"
    assert _setting(rendered, "okta.require_email_verified") == "false"
    assert _setting(rendered, "auth0.domain") == "hms-dbmi.auth0.com"


@pytest.mark.unit
@pytest.mark.parametrize("supplied", [None, "", "   ", "maybe", "yes", "1"])
def test_require_email_verified_line_is_omitted_unless_boolean(supplied):
    rendered = _render_template(ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED=supplied)
    assert _setting(rendered, "okta.require_email_verified") is None
    assert "okta.require_email_verified" not in rendered


@pytest.mark.unit
@pytest.mark.parametrize("supplied,expected", [("true", "true"), ("True", "true"),
                                               ("false", "false"), ("F", "false")])
def test_require_email_verified_line_is_rendered_when_boolean(supplied, expected):
    rendered = _render_template(ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED=supplied)
    assert _setting(rendered, "okta.require_email_verified") == expected


@pytest.mark.unit
def test_unconfigured_okta_renders_no_okta_settings():
    rendered = _render_template()
    assert "okta." not in rendered
    assert "auth0.domain = hms-dbmi.auth0.com" in rendered


@pytest.mark.unit
def test_dcicutils_resolves_to_a_released_version():
    """The Okta bindings live in the portal, so dcicutils needs no beta pin."""
    lock = tomllib.loads(_read("poetry.lock"))
    versions = [package["version"] for package in lock["package"] if package["name"] == "dcicutils"]
    assert len(versions) == 1
    assert re.fullmatch(r"\d+\.\d+\.\d+", versions[0]), versions


@pytest.mark.unit
@pytest.mark.parametrize("supplied,expected", [
    (True, "true"), (False, "false"), ("true", "true"), ("F", "false"),
    (None, ""), ("", ""), ("maybe", ""), ("yes", ""), ("1", ""),
])
def test_startup_bridge_normalizes_require_email_verified(supplied, expected):
    from deploy.docker.production.assume_identity import SMAHTDockerIniFileManager

    assert SMAHTDockerIniFileManager.okta_require_email_verified_setting(supplied) == expected


@pytest.mark.unit
def test_startup_bridge_ignores_a_stray_unprefixed_okta_variable(monkeypatch):
    """Only the identity's ENCODED_OKTA_* values reach production.ini."""
    monkeypatch.setenv("OKTA_REQUIRE_EMAIL_VERIFIED", "false")
    rendered = _render_template()
    assert "okta.require_email_verified" not in rendered
