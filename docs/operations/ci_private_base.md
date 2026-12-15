# Production DHI base image and CI access

Production ships on the private Docker Hardened Images base
`dhi.io/python:3.11-debian13-sfw-dev` (Debian 13 trixie, Python 3.11, Socket
Firewall dev variant; a multi-arch index covering amd64 and arm64). It tracks
that floating tag, so each build picks up the current hardened image: the tag is
resolved fresh to its digest on every build and the build uses that exact digest.
The `Dockerfile`'s default `BASE_IMAGE` is the
public `python:3.11.16-slim-bookworm` only so that a plain `docker build .` works
without registry auth; a public-base build is portable evidence, not validation of
the production image.

## Production build (CodeBuild)

`buildspec.yml` reads `DHI_USERNAME`/`DHI_TOKEN` from the JSON Secrets Manager
secret `dhi-registry-credentials` (keys `username` and `token`); the CodeBuild
service role needs `secretsmanager:GetSecretValue` on it. The token reaches
`docker login dhi.io` on stdin only.

`deploy/docker/production/dhi_base_image.sh` owns the base reference:

- `validate` runs before `docker login` and needs no registry access. It accepts
  only `dhi.io/python:3.11-debian13-sfw-dev`, optionally followed by
  `@sha256:<64 lowercase hex>`; any other registry, repository, tag or variant,
  or a malformed digest, aborts the build.
- `resolve` runs in the build command. It `docker pull`s the floating tag (so a
  tag cached on a reused CodeBuild host is never trusted), takes the digest that
  pull reported, logs `resolved <tag> to sha256:<digest>`, and prints
  `<tag>@sha256:<digest>`. The build then runs `docker build --pull` with that
  immutable reference as `BASE_IMAGE` and records it in the image label
  `org.opencontainers.image.base.name`. A failed pull or an absent or ambiguous
  digest aborts the build.

So a missing secret, an unexpected image, or a failed login or pull aborts the
build; it can never fall back to the public base or to a stale cached one.

CodeBuild project environment variables override these buildspec values, which is
how a deployment can name its own secret. Projects that were set up when the
buildspec pinned a digest may still override `DHI_BASE_IMAGE` with
`dhi.io/python:3.11-debian13-sfw-dev@sha256:...`. Such a digest is logged
(`ignoring pinned digest ...`) and dropped rather than honored, so an old
override cannot freeze builds on a stale base; removing the override is still
the clean fix. There is deliberately no way to pin a digest through
`DHI_BASE_IMAGE`; the digest each build used is in its log and image label.

`deploy/docker/production/install_nginx_debian.sh` installs the same pinned
nginx.org build for whichever supported release the base image reports (bookworm
for the public default, trixie for the DHI base) and fails on any other release,
so a base that moves to an unsupported Debian release fails the build instead of
mixing suites. Moving to a different DHI tag means updating it in
`dhi_base_image.sh`, `buildspec.yml` and `.github/workflows/main.yml` together
(contract tests keep them equal).

## CI

The DOCKER matrix job in `.github/workflows/main.yml` first builds and smoke-tests
the public default base (no credentials), then authenticates to `dhi.io` with
`docker/login-action`, resolves the floating tag with `dhi_base_image.sh resolve`
(the digest goes to the job summary), and builds and smoke-tests the production
DHI base on that digest. Keep
`DHI_USERNAME` and `DHI_TOKEN` in GitHub Actions secrets accessible to
`smaht-dac/smaht-portal`; the account/token must be entitled to pull that base.
Without them the "Authenticate Docker Hardened Images" step fails, which is the
correct signal that the production image is unvalidated. `fail-fast: false` keeps
that failure from cancelling the UNIT job.

Provision values through GitHub Secrets or AWS Secrets Manager only, never source,
logs, or chat. Fork PRs cannot use repository secrets; validate trusted changes
through the existing trusted branch workflow, not by exposing secrets to untrusted
PR code.

These contracts are checked in
`deploy/docker/production/tests/test_container_contracts.py`.
