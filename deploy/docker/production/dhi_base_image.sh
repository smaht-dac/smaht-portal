#!/bin/sh
# Validate and resolve the production Docker Hardened Images (dhi.io) base image.
#
# Production tracks the floating tag below so every build picks up the current
# hardened image; the tag is resolved to an immutable digest once per build and
# the build then uses that exact digest, so the image cannot change mid-build.
#
#   dhi_base_image.sh validate REF   Print the floating tag REF names, or fail.
#                                    Needs no registry access; run it before login.
#   dhi_base_image.sh resolve REF    Validate REF, `docker pull` the floating tag
#                                    fresh (never trusting a cached local tag),
#                                    and print TAG@sha256:<digest> it resolved to.
#
# REF must be exactly the floating tag, or the floating tag pinned to a digest.
# A pinned digest (for example an older CodeBuild project-level override) is
# logged and dropped so it cannot silently freeze builds on a stale base. Any
# other registry, repository, tag or variant, or a malformed digest, is rejected.
# Logs go to stderr; stdout carries only the resulting reference.
set -eu

DHI_BASE_TAG="dhi.io/python:3.11-debian13-sfw-dev"
# The tag's repository as a sed pattern (dots escaped), for matching RepoDigests.
DHI_BASE_REPOSITORY_PATTERN="$(printf '%s\n' "${DHI_BASE_TAG%:*}" | sed 's/\./\\./g')"

die() {
    echo "dhi_base_image: $*" >&2
    exit 1
}

is_sha256_hex() {
    [ "${#1}" -eq 64 ] || return 1
    case "$1" in
        *[!0123456789abcdef]*) return 1 ;;
    esac
}

normalize() {
    case "$1" in
        "$DHI_BASE_TAG") ;;
        "$DHI_BASE_TAG"@sha256:*)
            pinned="${1#"$DHI_BASE_TAG"@sha256:}"
            is_sha256_hex "$pinned" || die "malformed digest in DHI_BASE_IMAGE; expected $DHI_BASE_TAG[@sha256:<64 lowercase hex>]"
            echo "dhi_base_image: ignoring pinned digest sha256:$pinned (stale override?); resolving $DHI_BASE_TAG fresh" >&2
            ;;
        *) die "DHI_BASE_IMAGE must be $DHI_BASE_TAG (optionally @sha256:<digest>), got '$1'" ;;
    esac
    printf '%s\n' "$DHI_BASE_TAG"
}

resolve() {
    tag="$(normalize "$1")"
    echo "dhi_base_image: pulling $tag to resolve its current digest" >&2
    pull_output="$(docker pull "$tag")" || die "docker pull $tag failed"
    printf '%s\n' "$pull_output" >&2
    digest="$(printf '%s\n' "$pull_output" | sed -n 's/^Digest: sha256:\([0123456789abcdef]\{64\}\)$/\1/p')"
    if [ -z "$digest" ]; then
        # Fall back to the image's recorded repo digests; a reused build host can
        # hold several for this repository, so only an unambiguous one is used.
        digest="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$tag" \
            | sed -n "s|^$DHI_BASE_REPOSITORY_PATTERN@sha256:\([0123456789abcdef]\{64\}\)\$|\1|p" | sort -u)"
    fi
    [ -n "$digest" ] || die "could not determine the digest docker pull resolved for $tag"
    [ "$(printf '%s\n' "$digest" | wc -l)" -eq 1 ] || die "ambiguous digests for $tag: $(echo $digest)"
    is_sha256_hex "$digest" || die "malformed digest for $tag"
    echo "dhi_base_image: resolved $tag to sha256:$digest" >&2
    printf '%s@sha256:%s\n' "$tag" "$digest"
}

[ "$#" -eq 2 ] || die "usage: $0 validate|resolve REF"
case "$1" in
    validate) normalize "$2" ;;
    resolve) resolve "$2" ;;
    *) die "usage: $0 validate|resolve REF" ;;
esac
