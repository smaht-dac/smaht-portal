# Okta login (Authorization Code with PKCE)

Portal login is an Okta OpenID Connect redirect flow run by the React SPA. All
values below are **synthetic examples**; substitute your own tenant's.

## The flow

1. The browser fetches `GET /okta_config` (public: issuer, client ID, redirect
   URI, post-logout URI, scopes — never a secret).
2. Clicking **Login / Register** calls `signInWithRedirect()`, which sends the
   browser to Okta with a PKCE `code_challenge`, `state`, and `nonce`.
3. Okta redirects back to `{origin}/okta/callback`. That path is served as an
   ordinary portal page whose React view completes the code→token exchange
   **in the browser** using the PKCE verifier. The server never sees the code.
4. The SPA POSTs the resulting **ID token** to `/login`, which stores it as the
   httpOnly `jwtToken` cookie; `/session-properties` then reports the in-system
   user. This is the portal's pre-existing session contract. The one addition
   is that `/login` refuses a restricted email address with HTTP 403 before
   saving the cookie (see *Accounts the portal refuses* below).
5. Every later request is authenticated by verifying that cookie against the
   issuer's JWKS (see *Token verification* below).

The browser is a **public** client: there is no client secret in the React
source, in `/okta_config`, in the bundle, or in this repository.

### Logout and browser SDK lifetime

Logout deletes the portal cookie first, then calls Okta `signOut` with
`clearTokensBeforeRedirect: true`. This preserves the ID-token logout hint while
removing local tokens before navigation. `signOut` revokes the refresh token and
then the access token before it redirects; when the portal `/logout` fails and
there is no redirect, `performFullLogout` revokes them itself. A logout clicked
before `/okta_config` has answered has no client to revoke with: the tokens are
still deleted from the browser, and Okta expires the refresh token under its own
policy. Homepage restoration also rejects and
clears `pendingRemove` tokens left by an older page; it must never exchange them
for a new portal cookie.

Constructing the shared browser client does not start background SDK services,
and the SDK's own token renewal is switched off (`autoRenew: false`) even where
services do run; renewal is the portal's (see *Session renewal and inactivity*).
The callback page's `OktaCallbackSecurity` boundary owns that lifetime: its nested
Okta `Security` starts services, and the boundary stops them on exit or when a
portal-session error replaces the callback.
Ordinary navigation uses token storage directly, so logout safety does not depend
on a later `tokenManager.start()` clearing pending tokens.

### Accounts the portal refuses, or whose registration is cancelled

`/login` refuses some accounts outright with HTTP 403, such as a restricted
email address, before saving any cookie. Saving it first would lock the user
out: the authentication policy refuses every request that carries a restricted
user's token, `/logout` included, until the token expires. An account Okta
knows and the portal does not gets the self-registration form instead, which
the user may close. Either way Okta keeps its own session for that account, and
while the session lasts it signs the same account straight back in.

After a refusal, or a cancelled registration, the browser therefore keeps the
account's Okta tokens, and page loads stop retrying `/login` with them, which
would repeat the refusal or offer the registration form again. The SPA records
the declined ID token's signature in localStorage, so only that exact token is
ever treated as declined; any other login, or a later attempt with that
account, takes the normal path. None of this grants access: the server checks
restricted emails on `/login` and on every request, and an unregistered account
has no portal user. If localStorage cannot record a cancelled registration, its
tokens are cleared instead, and the next login is a plain redirect.

Okta's logout needs the declined ID token as its logout hint, and it can only
return to a registered sign-out redirect URI, the homepage. So a
**Login / Register** click, or the callback page's **Log in with a different
account** button offered after a refusal, signs out of Okta first, and
`OktaLoginController` on the homepage then starts the login that was waiting
for it. One click reaches Okta's sign-in page after a brief stop at the
homepage.

That stop stays hidden behind a sign-in card. The sign-out passes Okta a
`state` of `smaht-switch-account`, which Okta returns as a query parameter, so
the server renders the homepage under `OktaSignOutReturnOverlay` from the first
paint. This is the sign-out request's own `state`, which only selects that
card and authorizes nothing; the login request's `state` is still the SDK's
random, checked value. The waiting login itself is in sessionStorage, which
only the browser can read, so the overlay goes away when no login is waiting
or it cannot start. The callback page uses the same card (`OktaSignInCard`),
so the portal's steps between Okta's pages look like one sign-in page.

If Okta cannot be reached to sign out, the tokens are cleared anyway, so the
callback page's button gives way to its plain homepage link and the next login
is a plain redirect. If the token has expired, login also falls back to a plain
redirect. Either way, a refusal shows the callback page's button again, and an
unregistered account gets the registration form again. An upstream identity
provider's own session, such as Google's, survives Okta's sign-out and can still
pick the same account.

## Session renewal and inactivity

Before renewal, the portal session ended when its Okta ID token expired (Okta
issues them for one hour; the server verifies `exp` with 30 seconds of leeway,
and the `jwtToken` cookie itself has no `Max-Age`). There was no
portal-side inactivity limit and no absolute session cap. Okta's own sign-on and
refresh-token policies are configured by the Okta administrators and are not
visible in this repository.

With renewal, `OktaSessionKeeper` (mounted in the navigation bar for a
logged-in user) does the following in every open portal tab:

- **Records activity** from trusted user input only (`pointerdown`, `keydown`,
  `wheel`, `touchstart`, `mousemove`), shared across tabs in localStorage.
  Timers, network requests, page loads, session restoration and renewal itself
  never count. An interactive sign-in starts the clock.
- **Renews** five minutes before the ID token expires: the SDK's
  refresh-token grant (`token.renewTokensWithRefresh`, never the hidden-iframe
  fallback) returns a new ID token and a rotated refresh token, and only the ID
  token is POSTed to `/login`, which re-verifies it exactly as for a login and
  replaces the cookie. `/session-properties` must then report the same user, or
  the session is ended. The refresh token is never sent to the portal.
- **Ends the session** at the inactivity limit (or the absolute limit): it deletes
  the portal cookie, revokes the refresh and access tokens, and tells the user.
  Okta's own sign-on session is left to Okta's session policy; the explicit
  **Log Out** also ends that.

The limits hold even with every tab closed: a renewal is never made if the new
token would outlive the inactivity deadline (last activity + limit) or the
absolute deadline, so an abandoned cookie stops working by the deadline. A page
loaded after the ID token expired (for example after a sleep) restores the
session by renewal only within those limits; past them the tokens are revoked
and nothing is restored, even an unexpired ID token. Input after the deadline
cannot revive a session.

Tabs coordinate through the Web Locks API, so one refresh token is spent once;
a browser without Web Locks does not renew (its session ends at ID-token expiry,
as before). A logout in any tab during a renewal makes the renewal revoke and
discard what it obtained, and undo a cookie it had just set. A renewed token for
a different subject or email is refused. A portal session for another account
than the Okta tokens' (an administrator impersonating a user) is never renewed.
If Okta rejects the refresh token (`invalid_grant`), the SDK drops it and the
session ends at ID-token expiry. If the cookie update fails, page restoration
retries it with the renewed token.

| Setting | Required | Notes |
| --- | --- | --- |
| `okta.session_idle_timeout_seconds` | for renewal | positive whole seconds; `base.ini` sets `28800` (8 hours) |
| `okta.session_max_lifetime_seconds` | no | optional absolute cap from sign-in (`auth_time`); unset in `base.ini` |

Fail closed: without a valid inactivity limit (absent, blank, `0`, negative or
not whole seconds) the SPA never renews or enforces inactivity, and the server
withholds `offline_access` from the published scopes, so no refresh token is
issued. When the absolute cap is set, the server also refuses any Okta ID token
whose `auth_time` is older than the cap (or that has no `auth_time`), and clears
the cookie as for an expired one; the two limits are separate and whichever is
reached first applies. These settings implement the configured policy; whether
they satisfy a given compliance control is for the system's security
documentation, not this code.

### Rollout

`base.ini` sets the two together:

```ini
okta.scopes = openid email profile offline_access
okta.session_idle_timeout_seconds = 28800
```

`deploy/docker/production/smaht_any_alpha.ini` renders `okta.scopes` from the
identity's `ENCODED_OKTA_SCOPES`, and an empty or absent value omits the line,
so the identity decides:

| Environment | `ENCODED_OKTA_SCOPES` | Result |
| --- | --- | --- |
| Okta app has the Refresh Token grant (rotating) | absent, or `openid email profile offline_access` | refresh token issued; sessions renew within 8 hours of inactivity |
| Okta app without the Refresh Token grant | `openid email profile` | today's behavior: no refresh token, session ends at ID-token expiry |

An identity that already sets `ENCODED_OKTA_SCOPES` keeps exactly that value:
to enable renewal there, change it to `openid email profile offline_access`
once the Okta administrators have enabled the grant. According to Okta's
support documentation, an app without the Refresh Token grant returns no refresh
token even when `offline_access` is requested, so sign-in keeps working. That
has not been confirmed against these tenants, and a custom authorization server
whose access-policy rule restricts scopes may refuse the request outright. Until
the Okta administrators confirm it in the test tenant, every identity not yet
enabled for refresh tokens should set `ENCODED_OKTA_SCOPES` to
`openid email profile` explicitly rather than rely on the absent-value default.
The inactivity limit comes from `base.ini` and needs no identity key.

The Okta administrators own the Okta side: on the SPA app, enable the
**Refresh Token** grant with **refresh token rotation** (Okta's default grace
period for reuse is fine; tabs do not reuse a token); on a custom authorization
server, allow the Refresh Token grant and `offline_access` in the access policy
rule; set the refresh token's **"expire if not used every"** to 8 hours or less.
The inactivity limit is enforced by the browser: a refresh token taken from
localStorage could otherwise mint ID tokens that `/login` accepts. Because the
SPA stops using the refresh token once the user is idle, that Okta setting is
what backstops the 8-hour limit at the server. Refresh tokens live in the
browser's localStorage with the other Okta tokens, which is also why rotation
matters.

## Registering the application in Okta

Create an **OIDC → Single-Page Application** with:

| Setting | Value |
| --- | --- |
| Grant types | Authorization Code; Refresh Token with rotation for session renewal |
| Sign-in redirect URIs | `https://<portal-host>/okta/callback` |
| Sign-out redirect URIs | `https://<portal-host>/` |
| Scopes | `openid`, `email`, `profile`; `offline_access` for session renewal |
| Client authentication | **None** (PKCE required) |

One redirect and one sign-out URI is needed **per origin** the portal is served
from, including `http://localhost:8000` for local development. A missing
redirect URI shows up as an Okta error page before the portal is ever reached;
a missing sign-out URI makes logout fail at the Okta redirect (the portal
session is still cleared first — see `OktaLogoutController`).

The source migration currently carries a temporary exception: the Okta ID-token
path does not enforce `email_verified`, because this org was not returning that
claim at extraction time. Signature, issuer, audience, expiry, required-claim,
and usable-email checks remain enforced. The `okta.require_email_verified`
setting is retained for the intended policy and must be restored in
`encoded.okta.decode_okta_id_token` once the org reliably asserts the claim;
until then, operators must treat the Okta tenant's email verification policy as
an external prerequisite.

## Configuration

`encoded.okta.set_okta_config` reads these from the application settings — the
ini file the process was started with — and from nothing else. There is no
Secrets Manager or process-environment lookup at runtime.

| Setting | Template placeholder | Identity key | Required | Notes |
| --- | --- | --- | --- | --- |
| `okta.issuer` | `${OKTA_ISSUER}` | `ENCODED_OKTA_ISSUER` | yes | `https://…`, **no** trailing slash |
| `okta.client` | `${OKTA_CLIENT}` | `ENCODED_OKTA_CLIENT` | yes | public SPA client ID |
| `okta.scopes` | `${OKTA_SCOPES}` | `ENCODED_OKTA_SCOPES` | no | `base.ini`: `openid email profile offline_access` (code fallback without an ini value: `openid email profile`); must include `openid` and `email` |
| `okta.require_email_verified` | `${OKTA_REQUIRE_EMAIL_VERIFIED}` | `ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED` | no | intended default `true`; temporarily not enforced (see exception above) |
| `okta.jwks_uri` | — | — | no | overrides OIDC discovery |
| `okta.session_idle_timeout_seconds` | — | — | for renewal | `base.ini`: `28800`; see *Session renewal and inactivity* |
| `okta.session_max_lifetime_seconds` | — | — | no | optional absolute cap; unset |

There is deliberately **no** Okta client secret: the browser is a public client
running Authorization Code with PKCE, so there is nothing to configure or leak.

Example (synthetic) for `development.ini`:

```ini
okta.issuer = https://example.okta.com/oauth2/default
okta.client = 0oa1example2client3id
```

`development.ini` inherits the scopes and the inactivity limit from `base.ini`.

### How the container gets them

`deploy/docker/production/smaht_any_alpha.ini` carries the four `${OKTA_*}`
placeholders above. Every production entrypoint runs `python -m assume_identity`
exactly once before serving, which reads the AWS Secrets Manager identity named
by `IDENTITY` and expands the template into `production.ini`. The portal's
`SMAHTDockerIniFileManager` supplies these four public substitutions on the
current released `dcicutils` dependency; no dependency pin or lockfile churn
is needed for this extraction.

`ENCODED_OKTA_REQUIRE_EMAIL_VERIFIED` is the one with a subtlety: the portal
startup bridge expands it to `true`/`false` only when the identity actually supplies a boolean,
and to the empty string otherwise. An empty expansion makes `dcicutils` drop the
whole `okta.require_email_verified = …` line from the generated `production.ini`,
so the portal retains its intended secure default for when the check is
re-enabled. An absent, blank, or unparseable value therefore cannot change the
current temporary exception or the future intended policy.

With `okta.issuer` or `okta.client` absent, Okta is simply "not configured":
`/okta_config` returns 403, the login button renders disabled as
*Login Unavailable*, and the legacy Auth0/RAS path is untouched.

`/okta_config` derives `redirectUri` from `request.host_url`, so behind the load
balancer the scheme must be correct or Okta rejects the URI as unregistered.
That comes from the `egg:PasteDeploy#prefix` middleware in the `[pipeline:main]`
section honouring `X-Forwarded-Proto` — the same mechanism snovault's `/login`
already relies on for its `secure` cookie flag.

## Token verification

`SMAHTAuth0AuthenticationPolicy.get_token_info` routes on the token's own `alg`
header and the two families never cross:

* **RS256** → `encoded.okta.decode_okta_id_token`: signature checked against
  the issuer's JWKS (URI from OIDC discovery, cached per process), plus `iss`,
  `aud` (the SPA client ID), `exp`/`iat` with 30s leeway, and the required
  claims `iss aud exp iat sub email`. Accepted algorithms are pinned to
  `["RS256"]`.
* **HS256** → snovault's existing shared-secret verification, unchanged. This
  is what the legacy Auth0/RAS flow and the admin *impersonate user* feature
  use.

Because the Okta path accepts only RS256 and the legacy path keeps the shared
secret as its key, an algorithm-confusion downgrade has nowhere to land. An
asymmetrically signed token arriving at an environment with no Okta issuer is
refused rather than passed to the shared-secret decode.

`base.ini` names `encoded.authentication.SMAHTAuth0AuthenticationPolicy` (it
previously named the snovault base class, which skipped both the Okta path and
the NIH CADR restricted-email check that tests have always exercised).

## Why the callback page's `@id` matters

`/okta/callback` returns `@id: '/okta/callback'` with no query string. Snovault's
`canonical_redirect` subscriber only redirects when a context's `@id` disagrees
with the request path, and treats an empty canonical query string as "any query
string is fine", so `?code=…&state=…` reaches the SPA intact. Changing that `@id`
to carry a query string would make the redirect fire and strip the authorization
code. `src/encoded/tests/test_okta.py::TestCanonicalRedirect` pins this.

## Content Security Policy

`buildContentSecurityPolicy` in `static/components/contentSecurityPolicy.js`,
which `app.js` emits, allows `connect-src` to `https://*.okta.com`,
`https://*.oktapreview.com`, and the organization's custom issuer domains, for
the token exchange, token revocation, and discovery/JWKS fetches. An issuer on
any other host needs adding there, or login fails on deployed origins only.

## Okta-hosted expired sign-in recovery

The SRCE-hosted sign-in page owns the terminal **Back to sign in** link shown
after an expired transaction. The Okta Sign-In Widget can point that link to the
organization root, which starts the generic Okta Dashboard flow instead of
returning a SMaHT user to the portal. The SMaHT-only snippet
[`okta-hosted-page-expired-back-link.js`](okta-hosted-page-expired-back-link.js)
rewrites only that terminal org-root link. It leaves the widget's in-flow
`data-se="cancel"` link untouched.

Before using the snippet, save the currently published hosted page as a
rollback copy. Replace `SMAHT_CLIENT` with the SMaHT SPA client ID for the
specific Okta tenant, then set `SMAHT_ORIGINS` to exactly that client's
registered portal origins whose sign-in redirect URI is
`{origin}/okta/callback`. Do not include hosts from another tenant or an origin
without that callback registration. Add the function and its wiring line to the
hosted sign-in page after `oktaSignIn` is created and outside any app-specific
block; this placement lets it use the remembered SMaHT origin when an expired
view has no app context. Preview the page, then publish it through the tenant's
normal admin workflow.

The portal origin is taken from Okta's request context only when the app ID,
callback path, and origin all match the configured allowlist. On a context-free
expired view, the snippet uses a same-tab `sessionStorage` value that it
previously recorded and revalidates against that same allowlist. A different
app clears the remembered value. With no valid context, it leaves the widget's
default link unchanged. Verify that an expired SMaHT transaction returns to
the correct portal origin, that the in-flow cancel remains in-page, and that
other apps retain their own behavior. A linked Google test identity is needed
to reproduce the full expired Google sign-in sequence; the supplied local
synthetic harness covers valid SMaHT context, remembered context, wrong
origin/path, another app, tampered storage, no context, and preservation of the
in-flow cancel control.

For rollback, restore the saved hosted-page version and verify the published
version marker. Apply and verify the test-tenant configuration before adapting
the values for another tenant; production and staging must use their own
registered client IDs and callback-origin allowlists.

## Code layout

| File | Role |
| --- | --- |
| `src/encoded/okta.py` | settings, `/okta_config`, `/okta/callback` page route, ID-token verification |
| `src/encoded/authentication.py` | policy routing between the Okta and legacy paths; Okta branch of self-registration |
| `src/encoded/project/authentication.py` | `/login` refusing a restricted email address before the cookie is saved |
| `static/components/auth/oktaConfig.js` | pure config validation; the no-client-secret assertion |
| `static/components/auth/oktaClient.js` | the single browser-only `OktaAuth` instance |
| `static/components/auth/oktaSession.js` | `/login` + `/session-properties` + `/logout`; the declined-account record |
| `static/components/auth/OktaLoginController.js` | redirect login, reload restoration, self-registration, the login waiting for a sign-out |
| `static/components/auth/OktaLoginCallbackView.js` | `/okta/callback` page (`@okta/okta-react`); switching accounts after a refusal |
| `static/components/auth/OktaLogoutController.js` | portal-then-Okta logout; the sign-out that switches accounts |
| `static/components/auth/OktaSignInCard.js` | sign-in card for the callback page and the sign-out return overlay |
| `static/components/auth/oktaSessionRenewal.js` | inactivity/absolute policy, cross-tab renewal, session end |
| `static/components/auth/OktaSessionKeeper.js` | runs that policy on every logged-in page |

`react-router-dom` is installed only because `@okta/okta-react` imports it at
module scope for its (unused) `SecureRoute`; the portal wires no router.

Tests: `src/encoded/tests/test_okta.py`,
`src/encoded/tests/test_authentication.py`,
`src/encoded/static/components/__tests__/oktaAuth.test.js`,
`src/encoded/static/components/__tests__/oktaLogoutLifecycle.test.js` (real locked
SDK, persistent storage across simulated logout/reload, no IdP/network), and
`src/encoded/static/components/__tests__/oktaSessionRenewal.test.js` (real locked
SDK against a synthetic in-process IdP and signing key: rotation, revocation,
inactivity, reload/wake, cross-tab and logout races).
