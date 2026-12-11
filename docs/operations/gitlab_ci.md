# GitLab CI pilot (HMS GitLab)

`.gitlab-ci.yml` replicates the GitHub Actions CI jobs on HMS GitLab
(`https://gitlab.srce.hms.harvard.edu/smaht/smaht-portal`). It runs **alongside** GitHub
Actions, which stays the CI of record. It deploys nothing: the SRCE deployment CodeBuild
projects keep their current path, and `buildspec.yml` is unchanged.

**Status:** this is a pilot. The pipeline has been checked against GitLab's CI JSON schema and
the job rules evaluated locally, but it has **not run on HMS GitLab yet**. Until a real GitLab
run passes, do not treat it as equivalent to GitHub CI.

## What is replicated

| GitHub Actions | GitLab job | Notes |
| --- | --- | --- |
| `main.yml` UNIT: Postgres 11, `make build`, `make remote-test`, always-run `wipe-test-indices` | `unit` | `script` + `after_script` (`.gitlab/ci/unit-*.sh`) |
| `main.yml` DOCKER: `touch deploy/docker/local/docker_development.ini`, `docker build .` | `docker` | Gets no AWS credentials: the GitHub job configures them but never uses them |
| `cypress-integration-{data,staging,devtest,wolf}.yml` | `cypress-{data,staging,devtest,wolf}` | `parallel: 5`, recorded to Cypress Cloud |
| Checkmarx commit status | none (pending) | See [Checkmarx](#checkmarx-pending) |

## Turning it on

Nothing runs until a maintainer sets the project CI/CD variable `SMAHT_GITLAB_CI_ENABLED=true`.
Until then, mirroring this file to GitLab cannot leave jobs stuck waiting for a runner that
does not exist yet.

The steps below are GitLab, AWS and tenant administration. This change does not perform any of
them.

## Trust model: which code can reach AWS and secrets

- Merge-request pipelines (including forks) and external pull-request pipelines are dropped by
  `workflow:rules`. Fork projects are also excluded by `SMAHT_CANONICAL_PROJECT_PATH`.
- `unit` and `docker` run only for a **protected branch** of the canonical project, from a push,
  **Run pipeline**, or the API. Schedules never run them.
- Cypress jobs run only on protected refs, from a schedule, **Run pipeline**, or the API.
- Store every secret as a **protected, masked** CI/CD variable. GitLab then exposes it only to
  pipelines on protected refs.
- YAML rules are not a security boundary: anyone who can push a branch can edit
  `.gitlab-ci.yml` on it. Enforce the real boundary in AWS. Use `SMAHT_AWS_AUTH=oidc`, with an
  IAM trust policy pinned to protected branches (below), and keep the runner's own AWS role
  nearly empty.
- If the GitLab project is a pull mirror of GitHub, trust in a protected GitLab branch
  reduces to who can push that branch name on GitHub. Keep the pilot branch pattern protected
  on both sides.

**Protected pilot route.** Run trusted pipelines from `main`, or from a pilot branch pattern
such as `gitlab-pilot/*`. Protect that pattern in GitLab (**Settings > Repository > Protected
branches**) with *Allowed to push and merge: Maintainers*. Include it in the AWS trust policy.
To test a GitHub PR's code, a maintainer reviews it, pushes it to `gitlab-pilot/<name>`, and
runs the pipeline there.

## Runners (`SMAHT_CI_EXECUTOR`)

Set `SMAHT_CI_EXECUTOR` as a project variable. It is read by `include:rules`, which cannot see
`.gitlab-ci.yml` defaults. Leaving it unset means `codebuild`.

### `codebuild` (default): dedicated CodeBuild-hosted GitLab runner

`.gitlab/ci/executor-codebuild.yml` tags `unit` and `docker` with
`codebuild-${SMAHT_CODEBUILD_PROJECT}-$CI_PROJECT_ID-$CI_PIPELINE_IID-$CI_JOB_NAME` and
`image:${SMAHT_CODEBUILD_IMAGE}`. That tag shape is
[required by CodeBuild](https://docs.aws.amazon.com/codebuild/latest/userguide/sample-gitlab-runners.html).
`ubuntu-7.0` is `aws/codebuild/standard:7.0` (Ubuntu 22.04, like GitHub's `ubuntu-22.04`).

AWS-side setup (not performed here):

1. Create a **new** CodeBuild project of type **Runner project**, provider **GitLab Self
   Managed**, named like `SMAHT_CODEBUILD_PROJECT` (default `smaht-portal-gitlab-ci`).
   - Do not reuse either SRCE deploy project or its role.
   - Reuse the existing CodeConnections connection `gitlab-srce`, which is AVAILABLE.
   - Runner builds need the `create_runner` and `manage_runner` scopes from the GitLab OAuth
     app. AWS documents that an existing connection is not re-prompted for new scopes. If
     registration fails, re-authorize as the AWS tutorial describes.
2. Repository `smaht/smaht-portal`. Webhook event `WORKFLOW_JOB_QUEUED`.
3. Environment: Linux, `aws/codebuild/standard:7.0`, **privileged mode on** (the `docker` job
   starts Docker itself).
4. Service role: CloudWatch Logs only when `SMAHT_AWS_AUTH=oidc`. The jobs then get AWS access
   only through the OIDC role. Do not grant ECR push.
5. CodeBuild runs jobs with the **shell executor** inside the build container, so `image:` and
   `services:` do not apply. The scripts install PostgreSQL, select Node 20 (the image defaults
   to Node 24) and use pyenv's Python 3.11.

### `docker`: an existing GitLab Runner with the Docker executor

Set `SMAHT_CI_EXECUTOR=docker` and `SMAHT_RUNNER_TAG=<tag>`.

- `unit` uses `python:3.11-bookworm`.
- `docker` uses `docker:27` with a `docker:27-dind` service, so that runner must allow
  privileged containers.

### Cypress runners

Cypress needs no AWS access and no privileged mode, so it always uses a Docker-executor runner
(image `SMAHT_CYPRESS_IMAGE`). By default that is any instance runner that takes untagged jobs.
Set `SMAHT_CYPRESS_RUNNER_TAG` to choose one.

### Running as non-root

GitLab's Docker executor and CodeBuild both run jobs as root, but PostgreSQL's `initdb`
refuses root. GitHub's runner is a non-root user. `unit-setup.sh` therefore:

- creates the `smahtci` user and a Python 3.11 virtualenv at `/opt/smaht-ci-venv`;
- `chown`s the checkout to that user;
- adds directory-search permission along the interpreter's path, which may be under `/root/.pyenv`
  on CodeBuild.

The build, tests and cleanup then run as `smahtci` through `runuser`.

## AWS authentication (`SMAHT_AWS_AUTH`)

### `oidc` (default, recommended)

The `unit` job requests a GitLab ID token (`id_tokens: SMAHT_AWS_ID_TOKEN`, audience
`SMAHT_AWS_OIDC_AUDIENCE`). `lib.sh` exports `AWS_ROLE_ARN` and `AWS_WEB_IDENTITY_TOKEN_FILE`.
boto3 then assumes the role with `AssumeRoleWithWebIdentity` and refreshes the session itself.
`after_script` repeats this because it runs in a fresh shell.

AWS setup (not performed here):

1. Create an IAM OIDC identity provider for `https://gitlab.srce.hms.harvard.edu`.
   - Client ID (audience): `https://gitlab.srce.hms.harvard.edu`.
   - The discovery document was publicly reachable on 2026-12-11; AWS also has to reach its
     `jwks_uri`.
2. Create a CI test role. Its trust policy must pin `sub` to protected refs. On self-managed
   GitLab, `sub` is the only GitLab claim AWS can use as a condition key
   ([GitLab docs](https://docs.gitlab.com/ci/cloud_services/aws/)).

   ```json
   {
     "Effect": "Allow",
     "Principal": {"Federated": "arn:aws:iam::<account>:oidc-provider/gitlab.srce.hms.harvard.edu"},
     "Action": "sts:AssumeRoleWithWebIdentity",
     "Condition": {
       "StringEquals": {"gitlab.srce.hms.harvard.edu:aud": "https://gitlab.srce.hms.harvard.edu"},
       "StringLike": {"gitlab.srce.hms.harvard.edu:sub": [
         "project_path:smaht/smaht-portal:ref_type:branch:ref:main",
         "project_path:smaht/smaht-portal:ref_type:branch:ref:gitlab-pilot/*"
       ]}
     }
   }
   ```

3. Give the role the same CI-test-only permissions as the GitHub `AWS_OIDC_ROLE_ARN` role:
   - the testing OpenSearch domain named in the Makefile's `remote-test` target;
   - the test S3 buckets;
   - test SQS queues.

   GitHub passes that role as `S3_UPLOAD_ROLE_ARN`. GitLab does the same unless
   `SMAHT_S3_UPLOAD_ROLE_ARN` is set, so the role must also trust itself for `sts:AssumeRole`.
   Never grant production resources.
4. Set `SMAHT_AWS_ROLE_ARN` (and optionally `SMAHT_S3_UPLOAD_ROLE_ARN`) as protected CI/CD
   variables.

### `runner`

Jobs use the runner's ambient credentials: the CodeBuild service role, or an instance profile.
Set `SMAHT_S3_UPLOAD_ROLE_ARN`.

Every job that reaches that runner gets the role, including jobs a branch author adds by
editing YAML. Use this only on a runner whose webhook or registration accepts jobs from
protected refs alone.

## Test index isolation and cleanup

`TEST_JOB_ID` is `smaht-test-indexing-gl-${CI_PIPELINE_ID}-${CI_JOB_ID}-`.

- **Unique per job:** `CI_JOB_ID` is unique on the GitLab instance.
- **Never matches GitHub's names:** the `-gl-` segment keeps it apart from GitHub's
  `smaht-test-indexing-<run_number>--` names.
- **Used as-is:** snovault uses an ID containing `-test-` verbatim.
- **Safe wildcard:** the trailing `-` stops the cleanup's `<id>*` delete from matching a longer
  ID.
- **SQS length:** derived SQS queue names stay under the 80-character limit.

`after_script` runs `poetry run wipe-test-indices` against the OpenSearch host it reads from the
Makefile's `remote-test` target, so cleanup cannot drift from the tested host. It runs even when
the job fails. On current GitLab it also runs when the job is canceled, subject to the runner's
after-script timeout (5 minutes by default). Like the GitHub workflow, it does not delete the
test SQS queues.

## Cypress

Replicates the four `cypress-integration-*.yml` workflows: Chrome, 5 parallel recorded
instances, Cypress Cloud project `5p1xo7`.

- **Manual run** (GitHub `workflow_dispatch`): **Build > Pipelines > Run pipeline** on `main`,
  with `SMAHT_CYPRESS_TARGET` set to `data`, `staging`, `devtest` or `wolf`.
- **Schedules** (**Build > Pipeline schedules**; not created by this change). GitHub cron is
  UTC, so set the schedule timezone to **UTC**:

  | Description | Cron | Timezone | Target branch | Variable |
  | --- | --- | --- | --- | --- |
  | Cypress - Data | `0 5 * * 1-6` | UTC | `main` | `SMAHT_CYPRESS_TARGET=data` |
  | Cypress - Staging | `0 8 * * 1-5` | UTC | `main` | `SMAHT_CYPRESS_TARGET=staging` |

  While the GitHub schedules stay active, active GitLab schedules record every run twice to
  Cypress Cloud. Leave them inactive until you decide to switch.
- **Variables** (protected, masked):

  | Variable | Used for |
  | --- | --- |
  | `SMAHT_CYPRESS_RECORD_KEY` | GitHub `CYPRESS_KEY` |
  | `SMAHT_AUTH0_CLIENT` / `SMAHT_AUTH0_SECRET` | GitHub `Auth0Client` / `Auth0Secret`, for data, staging and wolf |
  | `SMAHT_AUTH0_CLIENT_TEST` / `SMAHT_AUTH0_SECRET_TEST` | GitHub `Auth0Client_Test` / `Auth0Secret_Test`, for devtest |

**Legacy Auth0 vs Okta limitation.** The suite signs in by minting an HS256 token with the
environment's legacy `auth0.secret`, using `/auth0_config` (see `cy.signJWT` in
`deploy/post_deploy_testing/cypress/support/commands.js`). The portal still accepts such tokens
for impersonation (see `SMAHTAuth0AuthenticationPolicy` in `src/encoded/authentication.py`).
This has three consequences:

- Cypress does **not** exercise the Okta Authorization Code + PKCE browser login.
- Cypress stops being able to sign in on any environment that drops `auth0.secret` or
  `/auth0_config`.
- `SMAHT_AUTH0_SECRET` can sign in as any portal user on the target environments. Keep it
  protected, and never expose it to merge-request pipelines.

## Checkmarx (pending)

The GitHub check is not a workflow in this repository. It is a commit status named `Checkmarx`
that Checkmarx One posts through its SCM integration. Its details link points to
`us.ast.checkmarx.net`, project `e9cf671f-a7fd-493f-900d-663a40a13bee`.

A GitLab equivalent needs Checkmarx One tenant administration that this change cannot do or
infer, so **no GitLab Checkmarx job is added**. Either path below needs a tenant admin:

- **SCM integration**, as on GitHub: add an integration for the self-managed GitLab host in
  Checkmarx One. This needs a GitLab credential with the access Checkmarx requires for webhooks
  and merge-request/commit feedback. It also needs `gitlab.srce.hms.harvard.edu` to be reachable
  from Checkmarx's US cloud, and the GitLab project linked to the existing Checkmarx project or
  a new one.
- **CI-based scan** with Checkmarx's official GitLab CI integration (AST CLI). This needs:
  - the tenant name and base URI;
  - an OAuth client (ID and secret) with scan permissions, stored as protected, masked
    variables;
  - the target Checkmarx project name.

  Once those exist, a scan job can be added to this pipeline.

## Variables reference

| Variable | Default | Where |
| --- | --- | --- |
| `SMAHT_GITLAB_CI_ENABLED` | unset (pipeline off) | project variable |
| `SMAHT_CI_EXECUTOR` | `codebuild` | project variable |
| `SMAHT_CODEBUILD_PROJECT` | `smaht-portal-gitlab-ci` | `.gitlab-ci.yml` / project |
| `SMAHT_CODEBUILD_IMAGE` | `ubuntu-7.0` | `.gitlab-ci.yml` / project |
| `SMAHT_RUNNER_TAG` | none | project (docker executor) |
| `SMAHT_CYPRESS_RUNNER_TAG` | none | project (optional) |
| `SMAHT_CYPRESS_IMAGE` | `cypress/browsers:node-20.18.0-chrome-130...` | `.gitlab-ci.yml` / project |
| `SMAHT_AWS_AUTH` | `oidc` | `.gitlab-ci.yml` / project |
| `SMAHT_AWS_OIDC_AUDIENCE` | `https://gitlab.srce.hms.harvard.edu` | `.gitlab-ci.yml` / project |
| `SMAHT_AWS_ROLE_ARN` | none | protected variable (oidc) |
| `SMAHT_S3_UPLOAD_ROLE_ARN` | `SMAHT_AWS_ROLE_ARN` (oidc) | protected variable (required for runner) |
| `SMAHT_CANONICAL_PROJECT_PATH` | `smaht/smaht-portal` | `.gitlab-ci.yml` |
| `SMAHT_PG_VERSION` / `SMAHT_NODE_MAJOR` | `11` / `20` | `.gitlab-ci.yml` |
| `SMAHT_CYPRESS_TARGET` | empty | Run pipeline form / schedule |
| Cypress and Auth0 secrets | none | protected, masked variables |

## Before calling it live

1. Run a pipeline on `main` (or a protected pilot branch) with `unit` and `docker` passing, and
   confirm the `smaht-test-indexing-gl-*` indices are gone afterwards.
2. Run one Cypress target manually and confirm it records to Cypress Cloud.
3. Check the merged configuration with GitLab's **CI Lint** (or `glab ci lint`) on the HMS
   project. It was not run for this change because no authenticated GitLab access was available.
