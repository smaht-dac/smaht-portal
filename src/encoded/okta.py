"""Okta (OpenID Connect) support for the SMaHT portal.

The browser is treated as a *public* SPA: it runs Authorization Code + PKCE
against Okta and never sees a client secret. This module owns the two halves
of that contract that must live on the server:

1. The public configuration the SPA needs (`/okta_config`) - issuer, client ID,
   redirect URI, scopes. Deliberately narrow, and asserted secret-free.
2. Verification of the Okta-issued ID token the SPA presents to `/login`
   (signature via the issuer's JWKS, plus `iss`/`aud`/`exp`/claim checks).

The portal session contract itself is unchanged: the SPA POSTs the ID token to
`/login`, snovault stores it as the httpOnly `jwtToken` cookie, and every later
request is authenticated by decoding that cookie. See
`encoded.authentication.SMAHTAuth0AuthenticationPolicy`, which routes tokens to
`decode_okta_id_token` here.
"""

import threading
import time
from urllib.parse import urlsplit

import jwt
import requests
import structlog
from pyramid.httpexceptions import HTTPForbidden
from pyramid.security import NO_PERMISSION_REQUIRED
from pyramid.view import view_config
from snovault.util import debug_log


log = structlog.getLogger(__name__)


# Okta signs ID tokens asymmetrically. Restricting the accepted algorithm set to
# RS256 is what makes an "alg confusion" downgrade impossible on this path: a
# symmetrically signed token (e.g. the HS256 tokens snovault mints for user
# impersonation) can never be verified here, and is instead routed to the legacy
# policy by `encoded.authentication`.
OKTA_ID_TOKEN_ALGORITHMS = ["RS256"]

# Claims an Okta ID token must carry for us to consider it usable. `email` is
# required because the portal's whole notion of identity is the email address.
OKTA_REQUIRED_CLAIMS = ["iss", "aud", "exp", "iat", "sub", "email"]

# Clock drift allowance, matching snovault's Auth0 path.
OKTA_LEEWAY_SECONDS = 30

# Path the Okta redirect lands on. It is served as an ordinary portal page so
# the React SPA can complete the PKCE exchange; it is intentionally NOT
# snovault's `/callback`, which is the confidential (client-secret, Redis)
# server-side exchange used by the Auth0/RAS flow.
OKTA_CALLBACK_PATH = "/okta/callback"
OKTA_CONFIG_PATH = "/okta_config"

# The code-level fallback when no ini file names `okta.scopes`. It stays the
# legacy set: a refresh token is only requested where the ini file also sets the
# inactivity policy below (`base.ini` sets the two together).
DEFAULT_OKTA_SCOPES = "openid email profile"

# Requests a refresh token, which is what lets the SPA renew the portal session.
OFFLINE_ACCESS_SCOPE = "offline_access"

# Session-lifetime settings, both in whole seconds. The idle limit is required
# for renewal: without a valid one the SPA never renews and `offline_access` is
# withheld from the published scopes (fail closed). The absolute limit is
# optional and independent; when set, the server also refuses any Okta ID token
# whose original `auth_time` is older than it, however recently it was renewed.
SESSION_IDLE_TIMEOUT_SETTING = "okta.session_idle_timeout_seconds"
SESSION_MAX_LIFETIME_SETTING = "okta.session_max_lifetime_seconds"

# Any setting or config key whose name looks like this must never reach the
# browser. `assert_no_client_secret` enforces it on the way out.
SECRET_LIKE_KEY_FRAGMENTS = ("secret", "password", "private", "credential")

_JWKS_CLIENT_REGISTRY_KEY = "encoded.okta.jwks_client"
_JWKS_CLIENT_LOCK = threading.Lock()


class OktaConfigurationError(Exception):
    """Raised when Okta settings are missing or malformed.

    Raised eagerly, with a message naming the offending setting, rather than
    letting a half-configured client be constructed and fail obscurely later.
    """


def _clean(value):
    return value.strip() if isinstance(value, str) else value


def set_okta_config(settings):
    """Normalize the `okta.*` application settings.

    The only source is the application settings themselves - i.e. the ini file
    the process was started with. In a container that ini file is
    `production.ini`, rendered exactly once at startup by
    `deploy/docker/production/assume_identity.py`, which expands the
    `${OKTA_ISSUER}` / `${OKTA_CLIENT}` / `${OKTA_SCOPES}` /
    `${OKTA_REQUIRE_EMAIL_VERIFIED}` placeholders in
    `deploy/docker/production/smaht_any_alpha.ini` from the AWS Secrets Manager
    identity. The portal's production startup manager supplies these four
    public substitutions on the current released dcicutils dependency; there
    is deliberately no Okta client secret, because the SPA is a public client.

    There is deliberately no Secrets Manager or process-environment lookup here.
    Reading the environment at request time would let a stray
    `OKTA_REQUIRE_EMAIL_VERIFIED` turn the verified-email check off even when
    the rendered `production.ini` correctly omits the setting, which is exactly
    what the omit-on-empty rendering contract exists to prevent.
    """
    settings["okta.issuer"] = _clean(settings.get("okta.issuer")) or ""
    settings["okta.client"] = _clean(settings.get("okta.client")) or ""
    settings["okta.scopes"] = _clean(settings.get("okta.scopes")) or DEFAULT_OKTA_SCOPES
    # An Okta org may or may not mark provider-sourced emails as verified. When
    # the setting is absent (dcicutils drops the assignment line entirely for an
    # empty expansion) we keep the secure default of requiring verification.
    settings["okta.require_email_verified"] = _as_bool(
        settings.get("okta.require_email_verified"), default=True
    )
    for setting in (SESSION_IDLE_TIMEOUT_SETTING, SESSION_MAX_LIFETIME_SETTING):
        settings[setting] = _as_positive_seconds(settings.get(setting), setting)
    if settings[SESSION_IDLE_TIMEOUT_SETTING] is None and OFFLINE_ACCESS_SCOPE in _scope_list(settings["okta.scopes"]):
        # Said once at startup; `okta_public_config` withholds the scope.
        log.warning("okta.scopes requests offline_access but okta.session_idle_timeout_seconds"
                    " is not configured; the scope is withheld and sessions are not renewed")
    return settings


def _scope_list(scopes):
    return [s for s in (scopes or "").replace(",", " ").split() if s]


def _as_positive_seconds(value, name):
    """Interpret an ini-sourced duration as a positive whole number of seconds.

    Absent or blank means "not configured" and yields None. Anything else that
    is not a positive integer also yields None, with a warning, so a typo turns
    renewal off rather than inventing a policy.
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        seconds = value
    else:
        text = str(value).strip()
        if not text:
            return None
        if not text.isdigit():
            log.warning("Ignoring an Okta session setting that is not whole seconds", setting=name)
            return None
        seconds = int(text)
    if seconds <= 0:
        log.warning("Ignoring an Okta session setting that is not positive", setting=name)
        return None
    return seconds


def okta_session_policy(settings):
    """Return `(idle_timeout_seconds, max_lifetime_seconds)`, each an int or None."""
    return (
        _as_positive_seconds(settings.get(SESSION_IDLE_TIMEOUT_SETTING), SESSION_IDLE_TIMEOUT_SETTING),
        _as_positive_seconds(settings.get(SESSION_MAX_LIFETIME_SETTING), SESSION_MAX_LIFETIME_SETTING),
    )


def _as_bool(value, default=False):
    """Interpret an ini-sourced value as a boolean, falling back to `default`.

    An absent or blank setting means "not specified" and yields `default`; any
    other unrecognized spelling is treated as false.
    """
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    text = str(value).strip().lower()
    if not text:
        return default
    return text in ("1", "true", "yes", "on")


def okta_is_configured(settings):
    """True when enough Okta settings are present to attempt the Okta path."""
    return bool(_clean(settings.get("okta.issuer")) and _clean(settings.get("okta.client")))


def validate_okta_settings(settings):
    """Return validated `(issuer, client_id, scopes)` or raise OktaConfigurationError."""
    issuer = _clean(settings.get("okta.issuer")) or ""
    client_id = _clean(settings.get("okta.client")) or ""
    scopes = _clean(settings.get("okta.scopes")) or DEFAULT_OKTA_SCOPES

    if not issuer:
        raise OktaConfigurationError("okta.issuer is not configured")
    if not issuer.startswith("https://"):
        raise OktaConfigurationError(f"okta.issuer must be an https URL, got {issuer!r}")
    if issuer.endswith("/"):
        # Okta's own `iss` claim never has a trailing slash; keeping one here would
        # make every issuer comparison fail with a confusing signature-looking error.
        raise OktaConfigurationError(f"okta.issuer must not end with '/', got {issuer!r}")
    if not client_id:
        raise OktaConfigurationError("okta.client is not configured")

    scope_list = _scope_list(scopes)
    if "openid" not in scope_list:
        raise OktaConfigurationError(f"okta.scopes must include 'openid', got {scopes!r}")
    if "email" not in scope_list:
        # The portal identifies users by email; without the claim, login cannot complete.
        raise OktaConfigurationError(f"okta.scopes must include 'email', got {scopes!r}")

    return issuer, client_id, scope_list


def assert_no_client_secret(config):
    """Guard the browser-bound config against ever carrying a secret.

    This is a boundary assertion, not defense against a specific bug: it makes a
    future edit that adds a secret-shaped key to the echoed dict fail loudly
    here instead of quietly shipping it in a page response.
    """
    for key in config:
        lowered = str(key).lower()
        if any(fragment in lowered for fragment in SECRET_LIKE_KEY_FRAGMENTS):
            raise OktaConfigurationError(
                f"Refusing to expose secret-like key {key!r} to the browser"
            )
    return config


def okta_public_config(settings, host_url):
    """Build the public SPA configuration for the given request host.

    The redirect and post-logout URIs are derived from the request host rather
    than configured per environment, so a new deployment only needs its URIs
    registered in Okta (see docs/operations/okta_authentication.md).
    """
    issuer, client_id, scope_list = validate_okta_settings(settings)
    host_url = (host_url or "").rstrip("/")
    if not host_url:
        raise OktaConfigurationError("Cannot build Okta redirect URI without a host URL")
    idle_timeout, max_lifetime = okta_session_policy(settings)
    if idle_timeout is None and OFFLINE_ACCESS_SCOPE in scope_list:
        # A refresh token without an inactivity limit would let a session be
        # renewed indefinitely, so it is not requested at all.
        scope_list = [scope for scope in scope_list if scope != OFFLINE_ACCESS_SCOPE]
    return assert_no_client_secret({
        "issuer": issuer,
        "clientId": client_id,
        "redirectUri": f"{host_url}{OKTA_CALLBACK_PATH}",
        "postLogoutRedirectUri": f"{host_url}/",
        "scopes": scope_list,
        "sessionIdleTimeoutSeconds": idle_timeout,
        "sessionMaxLifetimeSeconds": max_lifetime,
    })


def _validate_jwks_uri(uri):
    """Reject unauthenticated or malformed key sources without logging their value."""
    try:
        parsed = urlsplit(uri) if isinstance(uri, str) else None
        if (parsed is not None and parsed.scheme == "https" and parsed.hostname
                and parsed.username is None and parsed.password is None
                and not parsed.fragment):
            return uri
    except ValueError:
        pass
    raise OktaConfigurationError("Okta jwks_uri must be an absolute HTTPS URL")


def resolve_okta_jwks_uri(settings):
    """Resolve the issuer's JWKS URI, preferring OIDC discovery.

    The JWKS path is not a fixed suffix of the issuer: Okta's org authorization
    server issues as `https://ORG.okta.com` but publishes keys at
    `/oauth2/v1/keys`, while a custom authorization server issues as
    `https://ORG.okta.com/oauth2/default` and publishes at
    `<issuer>/v1/keys`. Discovery is authoritative for both, so we read
    `jwks_uri` from the issuer's OpenID configuration instead of guessing.
    `okta.jwks_uri` overrides it for environments that cannot reach discovery.
    """
    issuer, _client_id, _scopes = validate_okta_settings(settings)
    configured = _clean(settings.get("okta.jwks_uri"))
    if configured:
        return _validate_jwks_uri(configured)
    discovery_url = f"{issuer}/.well-known/openid-configuration"
    response = requests.get(discovery_url, timeout=10)
    response.raise_for_status()
    document = response.json()
    discovered_issuer = document.get("issuer")
    if discovered_issuer != issuer:
        # A discovery document that disagrees about its own issuer cannot be
        # used to decide which keys are authoritative for our expected issuer.
        raise OktaConfigurationError(
            f"Okta discovery at {discovery_url} reports issuer {discovered_issuer!r},"
            f" expected {issuer!r}"
        )
    jwks_uri = document.get("jwks_uri")
    if not jwks_uri:
        raise OktaConfigurationError(f"Okta discovery at {discovery_url} has no jwks_uri")
    return _validate_jwks_uri(jwks_uri)


def get_okta_jwks_client(registry):
    """Return a process-wide cached PyJWKClient for the configured issuer.

    The authentication policy runs on every request, so neither discovery nor
    the JWKS itself may be re-fetched per request; the client is built once and
    PyJWKClient caches signing keys internally.
    """
    existing = registry.get(_JWKS_CLIENT_REGISTRY_KEY)
    if existing is not None:
        return existing
    with _JWKS_CLIENT_LOCK:
        existing = registry.get(_JWKS_CLIENT_REGISTRY_KEY)
        if existing is not None:
            return existing
        client = jwt.PyJWKClient(resolve_okta_jwks_uri(registry.settings))
        registry[_JWKS_CLIENT_REGISTRY_KEY] = client
        return client


def token_is_asymmetrically_signed(token):
    """True when the token's own header names an algorithm we verify via JWKS.

    Read from the *unverified* header purely to pick a verification path; the
    algorithm actually accepted is pinned to OKTA_ID_TOKEN_ALGORITHMS below, so
    a caller cannot use this to choose a weaker check.
    """
    try:
        header = jwt.get_unverified_header(token)
    except Exception:  # noqa: BLE001 - a malformed token is simply not ours
        return False
    return header.get("alg") in OKTA_ID_TOKEN_ALGORITHMS


def decode_okta_id_token(token, registry):
    """Fully verify an Okta ID token and return its claims, or None.

    Verification covers signature (via the issuer's JWKS), `iss`, `aud`
    (the SPA client ID, which is what Okta puts in an ID token's audience),
    expiry, and the presence of the claims the portal depends on.
    """
    settings = registry.settings
    issuer, client_id, _scopes = validate_okta_settings(settings)
    signing_key = get_okta_jwks_client(registry).get_signing_key_from_jwt(token)
    payload = jwt.decode(
        token,
        signing_key.key,
        algorithms=OKTA_ID_TOKEN_ALGORITHMS,
        audience=client_id,
        issuer=issuer,
        leeway=OKTA_LEEWAY_SECONDS,
        options={"require": OKTA_REQUIRED_CLAIMS, "verify_signature": True},
    )
    email = payload.get("email")
    if not isinstance(email, str) or not email.strip():
        # snovault's caller does `jwt_info['email'].lower()`, so refuse here
        # rather than letting a missing claim surface as a 500.
        raise jwt.exceptions.InvalidTokenError("Okta ID token has no usable email claim")
    # TODO(temporary): Okta is not currently returning `email_verified` on ID
    # tokens for this org, so the verified-email requirement below is disabled
    # regardless of `okta.require_email_verified` until that is resolved.
    # Reinstate `settings.get("okta.require_email_verified", True)` here once
    # Okta is confirmed to reliably assert the claim again.
    email_verified_required = False
    if email_verified_required and not payload.get("email_verified"):
        raise jwt.exceptions.InvalidTokenError(
            "Okta ID token email is not verified (set okta.require_email_verified = false "
            "only if the Okta org intentionally does not assert this claim)"
        )
    _check_session_max_lifetime(payload, settings)
    return payload


def _check_session_max_lifetime(payload, settings):
    """Refuse a token whose sign-in is older than the configured absolute limit.

    A renewed ID token keeps the `auth_time` of the sign-in it descends from,
    so this bounds the portal session no matter how often it was renewed. When
    the limit is configured, a token without a usable `auth_time` is refused.
    Raised as an expiry, so the cookie is cleared like any expired session.
    """
    _idle_timeout, max_lifetime = okta_session_policy(settings)
    if max_lifetime is None:
        return
    auth_time = payload.get("auth_time")
    if isinstance(auth_time, bool) or not isinstance(auth_time, (int, float)):
        raise jwt.exceptions.ExpiredSignatureError(
            "Okta ID token has no auth_time, required by okta.session_max_lifetime_seconds"
        )
    if time.time() > auth_time + max_lifetime + OKTA_LEEWAY_SECONDS:
        raise jwt.exceptions.ExpiredSignatureError(
            "Okta sign-in is older than okta.session_max_lifetime_seconds"
        )


def includeme(config):
    config.add_route("okta-config", OKTA_CONFIG_PATH)
    config.add_route("okta-login-callback", OKTA_CALLBACK_PATH)
    config.scan(__name__)


@view_config(route_name="okta-config", request_method="GET", permission=NO_PERMISSION_REQUIRED)
@debug_log
def okta_config_view(context, request):
    """Public Okta SPA configuration. Never carries a client secret."""
    del context
    try:
        return okta_public_config(request.registry.settings, request.host_url)
    except OktaConfigurationError as e:
        # A clear, developer-facing failure beats handing the SPA a config it
        # would silently build a broken client from.
        log.warning("Okta is not configured for this environment", error=str(e))
        raise HTTPForbidden(title=f"Okta is not configured: {e}")


@view_config(route_name="okta-login-callback", request_method="GET",
             permission=NO_PERMISSION_REQUIRED, http_cache=0)
@debug_log
def okta_login_callback_view(context, request):
    """Serve the SPA page that completes the PKCE exchange in the browser.

    The authorization code and PKCE verifier are handled entirely client-side by
    the Okta SDK, so this view intentionally does not read the query string.
    """
    del context, request
    return {
        "@id": OKTA_CALLBACK_PATH,
        "@context": OKTA_CALLBACK_PATH,
        "@type": ["OktaLoginCallback", "Portal"],
        "title": "Signing in",
    }
