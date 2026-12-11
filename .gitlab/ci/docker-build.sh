#!/usr/bin/env bash
# DOCKER job body: the "Docker Build" step of .github/workflows/main.yml.
# The Dockerfile needs BuildKit (`# syntax=` and RUN --mount), as buildspec.yml notes.
set -euo pipefail

export DOCKER_BUILDKIT=1
# Cheap substitute for prepare-docker: the Dockerfile copies this ignored file.
touch deploy/docker/local/docker_development.ini
docker version
docker build .
