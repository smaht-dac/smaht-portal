import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The default Jest environment here is `node` (there is no jest config and no
// jsdom), so these tests exercise the adapter modules directly and render the
// callback view's presentational pieces to static markup - the same shape as
// the other suites in this directory, including their use of `jest.mock` to
// keep the ESM-published shared-portal-components and Okta SDKs out of the
// module graph.

const alertsQueued = [];

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => ({
    JWT: {
        saveUserInfoLocalStorage: () => true,
        remove: () => true,
        getUserInfo: () => null,
        getUserDetails: () => ({}),
    },
    ajax: {
        fetch: () => Promise.reject(new Error('ajax.fetch must be injected in tests')),
        promise: () => Promise.reject(new Error('ajax.promise must be injected in tests')),
        load: () => {},
    },
    analytics: { setUserID: () => {}, event: () => {} },
    // Jest runs in the `node` environment, which is genuinely server-side.
    isServerSide: () => true,
    navigate: () => {},
    logger: { error: () => {} },
}));

jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts', () => ({
    Alerts: {
        queue: (alert) => alertsQueued.push(alert),
        deQueue: () => {},
        LoginFailed: { title: 'Login Failed' },
    },
}));

jest.mock('@okta/okta-auth-js', () => ({
    OktaAuth: function OktaAuth(config) {
        this.config = config;
    },
}));

jest.mock('@okta/okta-react', () => ({
    Security: ({ children }) => children,
    LoginCallback: () => null,
}));

const {
    OKTA_CALLBACK_PATH,
    OKTA_LOGIN_START_FAILED_EVENT,
    OKTA_SWITCH_ACCOUNT_STATE,
    OktaConfigError,
    assertNoClientSecret,
    buildOktaAuthConfig,
    isOktaConfigured,
    normalizeScopes,
    SECRET_LIKE_KEY_FRAGMENTS,
} = require('../auth/oktaConfig');

const {
    PortalSessionError,
    declineOktaSignIn,
    establishPortalSession,
    isOktaSignInDeclined,
    performPortalLogout,
    profileUrlFromUserInfo,
    unverifiedEmailFromIdToken,
} = require('../auth/oktaSession');

const { createOktaAuthClient } = require('../auth/oktaClient');
const {
    performFullLogout,
    switchOktaAccount,
    takeLoginAfterSignOut,
} = require('../auth/OktaLogoutController');
const {
    LOGIN_FAILED_ALERT,
    LOGIN_UNAVAILABLE_ALERT,
    OktaLoginController,
} = require('../auth/OktaLoginController');
const {
    default: OktaLoginCallbackView,
    CallbackError,
    OktaCallbackSecurity,
} = require('../auth/OktaLoginCallbackView');
const { OktaSignOutReturnOverlay } = require('../auth/OktaSignInCard');

const VALID_RAW_CONFIG = Object.freeze({
    // Synthetic values only; these are not a real Okta tenant.
    issuer: 'https://example.okta.com/oauth2/default',
    clientId: '0oa1example2client3id',
    redirectUri: 'https://portal.example.org/okta/callback',
    postLogoutRedirectUri: 'https://portal.example.org/',
    scopes: ['openid', 'email', 'profile'],
});

/** Minimal unsigned JWT-shaped string carrying `claims`. Never verified here. */
function fakeJwt(claims, signature = 'signature') {
    const encode = (obj) =>
        Buffer.from(JSON.stringify(obj))
            .toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
    return [encode({ alg: 'RS256' }), encode(claims), signature].join('.');
}

describe('oktaConfig - configuration validation', () => {
    it('builds an Authorization Code + PKCE config from a valid response', () => {
        const config = buildOktaAuthConfig(VALID_RAW_CONFIG, {
            origin: 'https://portal.example.org',
        });
        expect(config.issuer).toBe(VALID_RAW_CONFIG.issuer);
        expect(config.clientId).toBe(VALID_RAW_CONFIG.clientId);
        expect(config.redirectUri).toBe(VALID_RAW_CONFIG.redirectUri);
        expect(config.pkce).toBe(true);
        expect(config.responseType).toEqual(['code']);
        expect(config.scopes).toEqual(['openid', 'email', 'profile']);
    });

    it('derives the redirect URI from the origin when the server omits it', () => {
        const { redirectUri, ...withoutRedirect } = VALID_RAW_CONFIG;
        const config = buildOktaAuthConfig(withoutRedirect, {
            origin: 'https://portal.example.org/',
        });
        expect(config.redirectUri).toBe(
            'https://portal.example.org' + OKTA_CALLBACK_PATH
        );
    });

    it('fails loudly rather than building a client without an issuer', () => {
        const { issuer, ...noIssuer } = VALID_RAW_CONFIG;
        expect(() => buildOktaAuthConfig(noIssuer, {})).toThrow(OktaConfigError);
        expect(() => buildOktaAuthConfig(noIssuer, {})).toThrow(/issuer/);
    });

    it('rejects a non-https issuer', () => {
        expect(() =>
            buildOktaAuthConfig(
                { ...VALID_RAW_CONFIG, issuer: 'http://example.okta.com' },
                {}
            )
        ).toThrow(/https/);
    });

    it('rejects a trailing slash on the issuer, which would break iss comparison', () => {
        expect(() =>
            buildOktaAuthConfig(
                { ...VALID_RAW_CONFIG, issuer: 'https://example.okta.com/oauth2/default/' },
                {}
            )
        ).toThrow(/must not end with/);
    });

    it('rejects a missing client ID', () => {
        const { clientId, ...noClient } = VALID_RAW_CONFIG;
        expect(() => buildOktaAuthConfig(noClient, {})).toThrow(/clientId/);
    });

    it('rejects an empty or non-object response', () => {
        expect(() => buildOktaAuthConfig(null, {})).toThrow(OktaConfigError);
        expect(() => buildOktaAuthConfig('nope', {})).toThrow(OktaConfigError);
    });

    it('reports incomplete configuration without throwing', () => {
        expect(isOktaConfigured(VALID_RAW_CONFIG)).toBe(true);
        expect(isOktaConfigured({ issuer: 'https://example.okta.com' })).toBe(false);
        expect(isOktaConfigured({})).toBe(false);
        expect(isOktaConfigured(null)).toBe(false);
    });
});

describe('oktaConfig - scopes', () => {
    it.each([
        'openid email profile', 'openid, email', null, undefined,
        ['openid', 'email', 123], ['openid', 'email', ''],
        ['openid', 'email', ' profile'], ['openid', 'email', 'profile,groups'],
    ].map((scopes) => [scopes]))('rejects noncanonical scopes: %j', (scopes) => {
        expect(() => normalizeScopes(scopes)).toThrow(OktaConfigError);
    });

    it('requires openid so an ID token is actually issued', () => {
        expect(() => normalizeScopes(['email'])).toThrow(/openid/);
    });

    it('requires email because the portal identifies users by email', () => {
        expect(() => normalizeScopes(['openid'])).toThrow(/email/);
    });
});

describe('oktaConfig - no client secret reaches the browser', () => {
    it.each(SECRET_LIKE_KEY_FRAGMENTS)(
        'refuses a config key containing "%s"',
        (fragment) => {
            expect(() =>
                assertNoClientSecret({ ...VALID_RAW_CONFIG, ['okta' + fragment]: 'x' })
            ).toThrow(OktaConfigError);
        }
    );

    it('refuses the exact keys the Okta SDK would use for a confidential client', () => {
        expect(() =>
            buildOktaAuthConfig({ ...VALID_RAW_CONFIG, clientSecret: 'shh' }, {})
        ).toThrow(/public client/);
        expect(() =>
            buildOktaAuthConfig({ ...VALID_RAW_CONFIG, client_secret: 'shh' }, {})
        ).toThrow(/public client/);
    });

    it('produces a config with no secret-shaped key at all', () => {
        const config = buildOktaAuthConfig(VALID_RAW_CONFIG, {});
        Object.keys(config).forEach((key) => {
            SECRET_LIKE_KEY_FRAGMENTS.forEach((fragment) => {
                expect(key.toLowerCase()).not.toContain(fragment);
            });
        });
        // The SDK only sends a client_secret when this option is present.
        expect(config.clientSecret).toBeUndefined();
    });
});

describe('oktaClient', () => {
    it('constructs the SDK client with exactly the validated config', () => {
        const seen = [];
        function FakeOktaAuth(config) {
            seen.push(config);
        }
        const config = buildOktaAuthConfig(VALID_RAW_CONFIG, {});
        createOktaAuthClient(config, FakeOktaAuth);
        expect(seen).toHaveLength(1);
        expect(seen[0]).toBe(config);
        expect(seen[0].pkce).toBe(true);
    });

    it('refuses to construct a client when the SDK is not a constructor', () => {
        const config = buildOktaAuthConfig(VALID_RAW_CONFIG, {});
        expect(() => createOktaAuthClient(config, {})).toThrow(OktaConfigError);
    });
});

describe('oktaSession - establishing the portal session', () => {
    const idToken = fakeJwt({ email: 'someone@example.org' });

    function fetchStub(responses) {
        const calls = [];
        const fetchImpl = (url, options) => {
            calls.push({ url, options });
            const next = responses[url];
            if (typeof next === 'function') return Promise.resolve(next());
            // `{ reject }` stands for a request that SPC's ajax rejects
            if (next && 'reject' in next) return Promise.reject(next.reject);
            return Promise.resolve(next);
        };
        return { calls, fetchImpl };
    }

    it('POSTs the ID token to /login then reads /session-properties', async () => {
        const { calls, fetchImpl } = fetchStub({
            '/login': { saved_cookie: true },
            '/session-properties': {
                details: { email: 'someone@example.org', uuid: 'u-1' },
                user_actions: [{ id: 'profile', href: '/users/u-1/' }],
            },
        });
        const userInfo = await establishPortalSession({ idToken, fetchImpl });
        expect(calls[0].url).toBe('/login');
        expect(calls[0].options.method).toBe('POST');
        expect(JSON.parse(calls[0].options.body)).toEqual({ id_token: idToken });
        expect(calls[1].url).toBe('/session-properties');
        expect(userInfo.details.email).toBe('someone@example.org');
        expect(profileUrlFromUserInfo(userInfo)).toBe('/users/u-1/');
    });

    it('surfaces a 401 from /session-properties as the registration signal', async () => {
        const { fetchImpl } = fetchStub({
            '/login': { saved_cookie: true },
            '/session-properties': { code: 401, title: 'Login Failure' },
        });
        await expect(establishPortalSession({ idToken, fetchImpl })).rejects.toMatchObject(
            { name: 'PortalSessionError', code: 401 }
        );
    });

    it('fails when /login did not save the cookie', async () => {
        const { fetchImpl } = fetchStub({ '/login': { saved_cookie: false } });
        await expect(
            establishPortalSession({ idToken, fetchImpl })
        ).rejects.toMatchObject({ type: 'login-failed' });
    });

    it('reports why /login refused the token', async () => {
        const restrictedTitle =
            'According to NIH cybersecurity guidelines, you must log in to the SMaHT Data Portal ' +
            'with your institutional/organizational email address.';
        const { calls, fetchImpl } = fetchStub({
            '/login': { code: 403, title: restrictedTitle },
        });
        await expect(
            establishPortalSession({ idToken, fetchImpl })
        ).rejects.toMatchObject({ code: 403, message: restrictedTitle, type: 'login-failed' });
        expect(calls.map((call) => call.url)).toEqual(['/login']);
    });

    // SPC's ajax rejects with the XMLHttpRequest itself when a reply is not JSON,
    // which the callback page used to show as "[object XMLHttpRequest]"
    it('reports an error page from /login with its HTTP status', async () => {
        const gatewayPage = { status: 502, responseText: '<html>502 Bad Gateway</html>' };
        const { fetchImpl } = fetchStub({ '/login': { reject: gatewayPage } });
        await expect(establishPortalSession({ idToken, fetchImpl })).rejects.toMatchObject({
            name: 'PortalSessionError',
            message: 'Something went wrong while logging you in (error 502).',
            type: 'no-portal-response',
        });
    });

    it('reports an error page from /session-properties with its HTTP status', async () => {
        const { fetchImpl } = fetchStub({
            '/login': { saved_cookie: true },
            '/session-properties': { reject: { status: 504, responseText: '' } },
        });
        await expect(establishPortalSession({ idToken, fetchImpl })).rejects.toMatchObject({
            message: 'Something went wrong while logging you in (error 504).',
            type: 'no-portal-response',
        });
    });

    it('reports a request that got no reply at all', async () => {
        // SPC's ajax rejects with the ProgressEvent of the request's error event
        const { fetchImpl } = fetchStub({ '/login': { reject: { type: 'error' } } });
        await expect(establishPortalSession({ idToken, fetchImpl })).rejects.toMatchObject({
            message: 'Could not reach the portal to log you in.',
            type: 'no-portal-response',
        });
    });

    it('does not take a 403 error page for the portal refusing the account', async () => {
        // A firewall or gateway can answer 403, which would otherwise offer to switch accounts
        const { fetchImpl } = fetchStub({
            '/login': { reject: { status: 403, responseText: '<html>Forbidden</html>' } },
        });
        const error = await establishPortalSession({ idToken, fetchImpl }).catch((e) => e);
        expect(error.message).toBe('Something went wrong while logging you in (error 403).');
        expect(error.code).toBeNull();
    });

    it('fails when the session carries no email', async () => {
        const { fetchImpl } = fetchStub({
            '/login': { saved_cookie: true },
            '/session-properties': { details: {}, user_actions: [] },
        });
        await expect(
            establishPortalSession({ idToken, fetchImpl })
        ).rejects.toMatchObject({ type: 'no-user-details' });
    });

    it('refuses to call /login without a token', async () => {
        const { calls, fetchImpl } = fetchStub({});
        await expect(
            establishPortalSession({ idToken: null, fetchImpl })
        ).rejects.toMatchObject({ type: 'no-token' });
        expect(calls).toHaveLength(0);
    });

    it('reads the email claim for registration without verifying the token', () => {
        expect(unverifiedEmailFromIdToken(idToken)).toBe('someone@example.org');
        expect(unverifiedEmailFromIdToken(fakeJwt({ sub: 'no-email' }))).toBeNull();
        expect(unverifiedEmailFromIdToken('not-a-jwt')).toBeNull();
        expect(unverifiedEmailFromIdToken(null)).toBeNull();
    });
});

describe('oktaSession - logout', () => {
    it('drops the portal cookie', async () => {
        const calls = [];
        await performPortalLogout({
            fetchImpl: (url) => {
                calls.push(url);
                return Promise.resolve({ deleted_cookie: true });
            },
        });
        expect(calls).toEqual(['/logout']);
    });

    it('reports a failed portal logout', async () => {
        await expect(
            performPortalLogout({
                fetchImpl: () => Promise.resolve({ deleted_cookie: false }),
            })
        ).rejects.toBeInstanceOf(PortalSessionError);
    });
});

describe('OktaLogoutController - full logout', () => {
    const okLogout = () => Promise.resolve({ deleted_cookie: true });

    it('clears the portal session before signing out of Okta', async () => {
        const order = [];
        const oktaAuth = {
            signOut: (options) => {
                expect(options).toEqual({ clearTokensBeforeRedirect: true });
                order.push('okta');
                return Promise.resolve();
            },
            tokenManager: {
                getTokensSync: () => ({}),
                clear: () => order.push('clear'),
            },
        };
        const result = await performFullLogout({
            oktaAuth,
            fetchImpl: (url) => {
                order.push('portal:' + url);
                return okLogout();
            },
        });
        expect(order).toEqual(['clear', 'portal:/logout', 'okta', 'clear']);
        expect(result).toEqual({ portalLoggedOut: true, oktaSignOutStarted: true });
    });

    it('clears local Okta tokens when the Okta sign-out cannot be reached', async () => {
        let cleared = false;
        const result = await performFullLogout({
            oktaAuth: {
                signOut: () => Promise.reject(new Error('network down')),
                tokenManager: {
                    getTokensSync: () => ({}),
                    clear: () => {
                        cleared = true;
                    },
                },
            },
            fetchImpl: okLogout,
        });
        expect(cleared).toBe(true);
        expect(result.portalLoggedOut).toBe(true);
        expect(result.oktaSignOutStarted).toBe(false);
    });

    it.each([
        () => Promise.reject(new Error('network down')),
        () => Promise.resolve({ deleted_cookie: false }),
    ])('clears tokens but retains a portal logout failure', async (fetchImpl) => {
        const oktaAuth = {
            tokenManager: { getTokensSync: () => ({}), clear: jest.fn() },
            signOut: jest.fn(),
        };
        await expect(performFullLogout({ oktaAuth, fetchImpl })).rejects.toThrow();
        expect(oktaAuth.tokenManager.clear).toHaveBeenCalledTimes(2);
        expect(oktaAuth.signOut).not.toHaveBeenCalled();
    });

    it.each([true, false])('clears stored tokens before config arrives (portal success=%s)', async (success) => {
        const priorWindow = global.window;
        const priorDocument = global.document;
        const local = { 'okta-token-storage': 'synthetic-token', unrelated: 'keep' };
        const session = { 'okta-token-storage': 'synthetic-fallback' };
        global.window = {
            localStorage: { removeItem: (key) => { delete local[key]; } },
            sessionStorage: { removeItem: (key) => { delete session[key]; } },
        };
        global.document = { cookie: '' };
        try {
            const logout = performFullLogout({
                oktaAuth: null,
                fetchImpl: () => Promise.resolve({ deleted_cookie: success }),
            });
            if (success) await logout;
            else await expect(logout).rejects.toThrow();
            expect(local).toEqual({ unrelated: 'keep' });
            expect(session).toEqual({});
            expect(global.document.cookie).toContain('okta-token-storage=;');
            expect(global.document.cookie).toContain('Max-Age=0');
        } finally {
            global.window = priorWindow;
            global.document = priorDocument;
        }
    });

    it('still logs out of the portal when Okta was never configured', async () => {
        const result = await performFullLogout({ oktaAuth: null, fetchImpl: okLogout });
        expect(result).toEqual({ portalLoggedOut: true, oktaSignOutStarted: false });
    });
});

describe('OktaLoginController - login redirect', () => {
    function makeController(props, oktaAuth) {
        const controller = new OktaLoginController({
            updateAppSessionState: () => {},
            children: null,
            ...props,
        });
        controller.setState = (nextState, callback) => {
            controller.state = { ...controller.state, ...nextState };
            if (typeof callback === 'function') callback();
        };
        // A browser holding no Okta tokens, unless the test says otherwise
        controller.oktaAuth = oktaAuth
            ? { tokenManager: { getTokensSync: () => ({}), hasExpired: () => false }, ...oktaAuth }
            : null;
        return controller;
    }

    it('records where the user was, then starts the Okta redirect', () => {
        const seen = { originalUri: null, redirected: false };
        const controller = makeController(
            { href: 'https://portal.example.org/browse/?type=File' },
            {
                setOriginalUri: (uri) => {
                    seen.originalUri = uri;
                },
                signInWithRedirect: () => {
                    seen.redirected = true;
                    return Promise.resolve();
                },
            }
        );
        controller.showLock();
        expect(seen.originalUri).toBe('https://portal.example.org/browse/?type=File');
        expect(seen.redirected).toBe(true);
        expect(controller.state.isLoading).toBe(true);
    });

    it('does nothing when the client has not been built yet', () => {
        const controller = makeController({ href: '/' }, null);
        expect(() => controller.showLock()).not.toThrow();
        expect(controller.state.isLoading).toBe(false);
    });

    it('does not start a redirect when configuration failed', () => {
        let redirected = false;
        const controller = makeController(
            { href: '/' },
            {
                setOriginalUri: () => {},
                signInWithRedirect: () => {
                    redirected = true;
                    return Promise.resolve();
                },
            }
        );
        controller.state = { ...controller.state, configError: 'okta.issuer is not configured' };
        controller.showLock();
        expect(redirected).toBe(false);
    });

    it('clears the spinner when the user comes back from Okta via the back/forward cache', () => {
        const controller = makeController(
            { href: '/' },
            {
                setOriginalUri: () => {},
                signInWithRedirect: () => Promise.resolve(),
            }
        );
        controller.showLock();
        expect(controller.state.isLoading).toBe(true);
        controller.onPageShow({ persisted: true });
        expect(controller.state.isLoading).toBe(false);
    });

    it('ignores a pageshow that is not a back/forward cache restore', () => {
        const controller = makeController(
            { href: '/' },
            {
                setOriginalUri: () => {},
                signInWithRedirect: () => Promise.resolve(),
            }
        );
        controller.showLock();
        controller.onPageShow({ persisted: false });
        expect(controller.state.isLoading).toBe(true);
    });

    it('leaves a spinner it did not start for the redirect alone', () => {
        // e.g. a session restore in flight when the page is restored from cache
        const controller = makeController({ href: '/' }, null);
        controller.state = { ...controller.state, isLoading: true };
        controller.onPageShow({ persisted: true });
        expect(controller.state.isLoading).toBe(true);
    });

    it('shows a login in progress on the callback page, which is finishing one', () => {
        const onCallback = makeController({
            href: 'https://portal.example.org/okta/callback?code=abc&state=xyz',
        });
        const elsewhere = makeController({ href: 'https://portal.example.org/browse/' });
        expect(onCallback.state.isLoading).toBe(true);
        expect(elsewhere.state.isLoading).toBe(false);
    });

    it('lets the user log in again once the callback page reports a failure', () => {
        const controller = makeController({
            href: 'https://portal.example.org/okta/callback?code=abc&state=xyz',
        });
        controller.onCallbackFailed();
        expect(controller.state.isLoading).toBe(false);
    });

    it('returns to the homepage, not the spent callback URL, when retrying from the callback page', () => {
        let originalUri = null;
        const controller = makeController(
            { href: 'https://portal.example.org/okta/callback?code=abc&state=xyz' },
            {
                setOriginalUri: (uri) => {
                    originalUri = uri;
                },
                signInWithRedirect: () => Promise.resolve(),
            }
        );
        controller.showLock();
        expect(originalUri).toBe('/');
    });
});

describe('OktaLoginController - restoring the session on page load', () => {
    function makeController(props, oktaAuth) {
        const controller = new OktaLoginController({
            updateAppSessionState: () => {},
            children: null,
            ...props,
        });
        controller.setState = (nextState, callback) => {
            controller.state = { ...controller.state, ...nextState };
            if (typeof callback === 'function') callback();
        };
        controller.oktaAuth = oktaAuth;
        return controller;
    }

    it('does not attempt a restore when the portal session already exists', () => {
        let read = false;
        const controller = makeController(
            { session: true },
            {
                tokenManager: {
                    getTokensSync: () => {
                        read = true;
                        return { idToken: { idToken: 'token' } };
                    },
                },
            }
        );
        controller.restorePortalSession();
        expect(read).toBe(false);
    });

    it('leaves the session to the callback page when on it', () => {
        let read = false;
        const controller = makeController(
            { session: false, href: 'https://portal.example.org/okta/callback?code=abc' },
            {
                tokenManager: {
                    getTokensSync: () => {
                        read = true;
                        return { idToken: { idToken: 'token' } };
                    },
                },
            }
        );
        controller.restorePortalSession();
        expect(read).toBe(false);
    });

    it('does nothing when the browser holds no Okta tokens', () => {
        const controller = makeController(
            { session: false },
            { tokenManager: { getTokensSync: () => ({}) } }
        );
        controller.restorePortalSession();
        expect(controller.state.isLoading).toBe(false);
    });

    it('attempts the restore at most once per mount', () => {
        let reads = 0;
        const controller = makeController(
            { session: false },
            {
                tokenManager: {
                    getTokensSync: () => {
                        reads += 1;
                        return {};
                    },
                },
            }
        );
        controller.restorePortalSession();
        controller.restorePortalSession();
        expect(reads).toBe(1);
    });

    it('offers registration when Okta knows the user but the portal does not', () => {
        const idToken = fakeJwt({ email: 'newcomer@example.org' });
        const controller = makeController(
            { session: false },
            { getIdToken: () => idToken, tokenManager: { clear: () => {} } }
        );
        controller.beginRegistration(idToken);
        expect(controller.state.unverifiedUserEmail).toBe('newcomer@example.org');
        expect(typeof controller.onRegistrationCompleteBoundWithToken).toBe('function');
    });

    it('drops the Okta tokens when the browser cannot record a cancelled registration', () => {
        // No window here, so no localStorage to record it in
        let cleared = false;
        const idToken = fakeJwt({ email: 'newcomer@example.org' });
        const controller = makeController(
            { session: false },
            {
                tokenManager: {
                    clear: () => {
                        cleared = true;
                    },
                },
            }
        );
        controller.beginRegistration(idToken);
        controller.onRegistrationCancelBoundWithToken();
        // Otherwise the next page load would offer registration again
        expect(cleared).toBe(true);
        expect(controller.state.unverifiedUserEmail).toBeNull();
    });
});

describe('OktaLoginCallbackView - rendering', () => {
    it('renders a pending state during server-side render, never an SDK client', () => {
        const markup = renderToStaticMarkup(
            React.createElement(OktaLoginCallbackView, { context: {} })
        );
        expect(markup).toContain('okta-login-callback');
        expect(markup).toContain('icon-spin');
    });

    it('renders a useful message when the callback fails', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: new Error('state parameter did not match'),
            })
        );
        expect(markup).toContain('Login failed');
        expect(markup).toContain('state parameter did not match');
    });

    it('shows a generic message, not "[object ...]", for an error with no text', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, { error: { status: 502 } })
        );
        expect(markup).toContain('An unknown error occurred.');
        expect(markup).not.toContain('[object');
    });

    it('renders an Okta errorSummary when that is all the SDK reports', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: { errorSummary: 'PKCE code verifier missing' },
            })
        );
        expect(markup).toContain('PKCE code verifier missing');
    });

    it('suggests logging in again when the account was not refused', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, { error: new Error('state parameter did not match') })
        );
        expect(markup).toContain('try logging in again');
        expect(markup).not.toContain('</button>');
    });

    it('offers to log in with a different account when the portal refused the account', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: new Error('Email address someone@example.org restricted'),
                onSwitchAccount: () => {},
            })
        );
        expect(markup).toContain('Email address someone@example.org restricted');
        expect(markup).toContain('>Log in with a different account</button>');
        // A plain homepage link beside it would keep Okta's session
        expect(markup).not.toContain('href="/"');
        expect(markup).not.toContain('try logging in again');
    });

    it('points a refused account to the Helpdesk for questions', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: Object.assign(new Error('Restricted email address'), { code: 403 }),
                onSwitchAccount: () => {},
            })
        );
        expect(markup).toContain('If you have any questions, please contact the');
        expect(markup).toContain('href="mailto:smhelp@hms-dbmi.atlassian.net?');
        expect(markup).toContain('>SMaHT Helpdesk</a>');
    });

    it('leaves the Helpdesk out of failures that another try can fix', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: new Error('Something went wrong while logging you in (error 502).'),
            })
        );
        expect(markup).not.toContain('Helpdesk');
    });

    it('disables the button while signing out of Okta', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: new Error('Login refused'),
                onSwitchAccount: () => {},
                switchStatus: 'pending',
            })
        );
        expect(markup).toContain('Signing out of Okta…');
        expect(markup).toContain('disabled=""');
    });

    it('suggests logging in again, rather than another try, once signing out of Okta failed', () => {
        const markup = renderToStaticMarkup(
            React.createElement(CallbackError, {
                error: new Error('Login refused'),
                onSwitchAccount: () => {},
                switchStatus: 'failed',
            })
        );
        expect(markup).toContain('Could not sign out of Okta.');
        expect(markup).toContain('try logging in again');
        expect(markup).not.toContain('</button>');
    });
});

const portalUtil = require('@hms-dbmi-bgm/shared-portal-components/es/components/util');
const refusedTitle =
    'According to NIH cybersecurity guidelines, you must log in to the SMaHT Data Portal ' +
    'with your institutional/organizational email address.';

function makeView(oktaAuth) {
    const view = new OktaLoginCallbackView({ context: {} });
    view.setState = (nextState, callback) => {
        view.state = { ...view.state, ...nextState };
        if (typeof callback === 'function') callback();
    };
    view.state = { ...view.state, oktaAuth };
    return view;
}

/** Answer the portal requests `run` makes from `responses`, keyed by URL, and list them */
async function withPortal(responses, run) {
    const priorFetch = portalUtil.ajax.fetch;
    const calls = [];
    portalUtil.ajax.fetch = (url) => {
        calls.push(url);
        const response = responses[url];
        // `{ reject }` stands for a request that SPC's ajax rejects
        if (response && 'reject' in response) return Promise.reject(response.reject);
        return Promise.resolve(response);
    };
    try {
        await run();
        return calls;
    } finally {
        portalUtil.ajax.fetch = priorFetch;
    }
}

/** In-memory stand-in for a browser Storage object */
function memoryStorage() {
    const items = {};
    return {
        getItem: (key) => (key in items ? items[key] : null),
        setItem: (key, value) => {
            items[key] = String(value);
        },
        removeItem: (key) => {
            delete items[key];
        },
    };
}

/** Run `run` in a browser window whose storage starts empty, and which dispatches events */
async function withBrowserStorage(run) {
    const priorWindow = global.window;
    global.window = Object.assign(new EventTarget(), {
        localStorage: memoryStorage(),
        sessionStorage: memoryStorage(),
    });
    try {
        await run();
    } finally {
        global.window = priorWindow;
    }
}

/** Let every promise already settled run its handlers */
function flushPromises() {
    return new Promise((resolve) => setImmediate(resolve));
}

/** ID token of the account the portal refuses in these tests */
const REFUSED_ID_TOKEN = fakeJwt({ email: 'someone@example.org' }, 'refused-signature');

/** A different account's ID token, which the portal never refused */
const OTHER_ID_TOKEN = fakeJwt({ email: 'other@example.org' }, 'other-signature');

/** ID token of an account Okta knows and the portal does not, so it offers registration */
const UNREGISTERED_ID_TOKEN = fakeJwt({ email: 'newcomer@example.org' }, 'unregistered-signature');

/** Have the portal refuse `idToken`, as it does for a restricted email address */
function refuseSignIn(idToken = REFUSED_ID_TOKEN) {
    return establishPortalSession({
        idToken,
        fetchImpl: () => Promise.resolve({ code: 403, title: refusedTitle }),
    }).catch(() => {});
}

/** Okta client holding `idToken`, whose sign-out `signOut` performs */
function signedInClient({ idToken = { idToken: REFUSED_ID_TOKEN }, expired = false, signOut } = {}) {
    let tokens = idToken ? { idToken } : {};
    return {
        tokenManager: {
            getTokensSync: () => tokens,
            hasExpired: () => expired,
            // Clearing really removes the tokens, as in the browser
            clear: jest.fn(() => {
                tokens = {};
            }),
        },
        signOut: jest.fn(signOut || (() => Promise.resolve(true))),
        setOriginalUri: jest.fn(),
        signInWithRedirect: jest.fn(() => Promise.resolve()),
    };
}

/** The homepage as Okta's sign-out returns to it for a waiting login */
const SIGN_OUT_RETURN_HREF = 'https://portal.example.org/?state=' + OKTA_SWITCH_ACCOUNT_STATE;

/** Have a login wait for Okta's sign-out to return, as switching accounts does */
function leaveLoginWaiting() {
    return withPortal({ '/logout': { deleted_cookie: true } }, () =>
        switchOktaAccount({ oktaAuth: signedInClient(), returnTo: '/browse/' })
    );
}

/** Mount the overlay as the page at `href` does, applying `setState` at once */
function mountSignOutReturnOverlay(href = SIGN_OUT_RETURN_HREF) {
    const overlay = new OktaSignOutReturnOverlay({ href });
    overlay.setState = (nextState) => {
        overlay.state = { ...overlay.state, ...nextState };
    };
    overlay.componentDidMount();
    return overlay;
}

describe('oktaSession - remembering a declined login', () => {
    const answer = (responses) => (url) => Promise.resolve(responses[url]);

    it('remembers which token the portal refused', () =>
        withBrowserStorage(async () => {
            expect(isOktaSignInDeclined(REFUSED_ID_TOKEN)).toBe(false);
            await refuseSignIn();
            expect(isOktaSignInDeclined(REFUSED_ID_TOKEN)).toBe(true);
        }));

    it.each([
        ["another account's token", OTHER_ID_TOKEN],
        ['no token', undefined],
        ['a value that is not a token', 'not-a-jwt'],
    ])('never treats %s as refused', (_, idToken) =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            expect(isOktaSignInDeclined(idToken)).toBe(false);
        }));

    it.each([
        [
            'a login succeeds',
            {
                '/login': { saved_cookie: true },
                '/session-properties': { details: { email: 'someone@example.org' } },
            },
        ],
        [
            'the portal offers registration',
            {
                '/login': { saved_cookie: true },
                '/session-properties': { code: 401, title: 'Login Failure' },
            },
        ],
        ['the portal fails for another reason', { '/login': { code: 500, title: 'Server Error' } }],
    ])('forgets a refusal once %s', (_, responses) =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            await establishPortalSession({
                idToken: REFUSED_ID_TOKEN,
                fetchImpl: answer(responses),
            }).catch(() => {});
            expect(isOktaSignInDeclined(REFUSED_ID_TOKEN)).toBe(false);
        }));

    it('remembers which token the user cancelled registering', () =>
        withBrowserStorage(async () => {
            expect(declineOktaSignIn(UNREGISTERED_ID_TOKEN)).toBe(true);
            expect(isOktaSignInDeclined(UNREGISTERED_ID_TOKEN)).toBe(true);
            expect(isOktaSignInDeclined(OTHER_ID_TOKEN)).toBe(false);
        }));

    it('says when a cancelled registration could not be recorded', async () => {
        // No window here, so no localStorage
        expect(declineOktaSignIn(UNREGISTERED_ID_TOKEN)).toBe(false);
        await withBrowserStorage(async () => {
            expect(declineOktaSignIn('not-a-jwt')).toBe(false);
        });
        await withBrowserStorage(async () => {
            // e.g. a full storage quota
            global.window.localStorage.setItem = () => {
                throw new Error('QuotaExceededError');
            };
            expect(declineOktaSignIn(UNREGISTERED_ID_TOKEN)).toBe(false);
        });
    });

    it('forgets a cancelled registration once a login with that account is tried again', () =>
        withBrowserStorage(async () => {
            declineOktaSignIn(UNREGISTERED_ID_TOKEN);
            await establishPortalSession({
                idToken: UNREGISTERED_ID_TOKEN,
                fetchImpl: answer({
                    '/login': { saved_cookie: true },
                    '/session-properties': { code: 401, title: 'Login Failure' },
                }),
            }).catch(() => {});
            expect(isOktaSignInDeclined(UNREGISTERED_ID_TOKEN)).toBe(false);
        }));
});

describe('OktaLogoutController - switching accounts', () => {
    it("ends Okta's session with the account's ID token, then has a login wait for it", () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient();
            let started = null;
            const calls = await withPortal({ '/logout': { deleted_cookie: true } }, async () => {
                started = await switchOktaAccount({ oktaAuth, returnTo: '/browse/' });
            });
            expect(started).toBe(true);
            expect(calls).toEqual(['/logout']);
            // Okta's logout page needs the ID token to know which session to end
            expect(oktaAuth.signOut).toHaveBeenCalledWith({
                idToken: { idToken: REFUSED_ID_TOKEN },
                // Okta hands it back to the homepage, which renders under a sign-in card
                state: OKTA_SWITCH_ACCOUNT_STATE,
                clearTokensBeforeRedirect: true,
            });
            expect(takeLoginAfterSignOut()).toBe('/browse/');
            // It starts once
            expect(takeLoginAfterSignOut()).toBe(null);
        }));

    it.each([
        ['Okta cannot be reached', { deleted_cookie: true }],
        ['the portal logout fails', { deleted_cookie: false }],
    ])('leaves no login waiting when %s', (_, logoutResponse) =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient({
                signOut: () => Promise.reject(new Error('network down')),
            });
            await withPortal({ '/logout': logoutResponse }, () =>
                switchOktaAccount({ oktaAuth }).catch(() => false)
            );
            expect(takeLoginAfterSignOut()).toBe(null);
        }));
});

describe('OktaLoginController - switching accounts', () => {
    function makeController(props, oktaAuth) {
        const controller = new OktaLoginController({
            updateAppSessionState: () => {},
            children: null,
            ...props,
        });
        controller.setState = (nextState, callback) => {
            controller.state = { ...controller.state, ...nextState };
            if (typeof callback === 'function') callback();
        };
        controller.oktaAuth = oktaAuth;
        return controller;
    }

    /** Click login on /browse/ with `oktaAuth`, answering the portal's logout */
    async function clickLogin(oktaAuth) {
        const controller = makeController({ href: 'https://portal.example.org/browse/' }, oktaAuth);
        await withPortal({ '/logout': { deleted_cookie: true } }, async () => {
            controller.showLock();
            await flushPromises();
        });
        return controller;
    }

    it('signs a refused account out of Okta before logging in, since Okta would sign it straight back in', () =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            const oktaAuth = signedInClient();
            const controller = await clickLogin(oktaAuth);
            expect(oktaAuth.signOut).toHaveBeenCalled();
            expect(oktaAuth.signInWithRedirect).not.toHaveBeenCalled();
            // Okta is navigating the page away
            expect(controller.state.isLoading).toBe(true);
            expect(takeLoginAfterSignOut()).toBe('https://portal.example.org/browse/');
        }));

    it('signs out of Okta first when the user cancelled registering the account Okta holds', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient({ idToken: { idToken: UNREGISTERED_ID_TOKEN } });
            const controller = makeController(
                {
                    href: 'https://portal.example.org/browse/',
                    children: React.createElement(function LoginNavItemStub() {
                        return null;
                    }),
                },
                oktaAuth
            );
            controller.beginRegistration(UNREGISTERED_ID_TOKEN);
            // The modal calls it with no arguments when closed
            const [form] = controller.render();
            form.props.onRegistrationCancel();
            expect(controller.state.unverifiedUserEmail).toBeNull();
            expect(oktaAuth.tokenManager.clear).not.toHaveBeenCalled();
            await withPortal({ '/logout': { deleted_cookie: true } }, async () => {
                controller.showLock();
                await flushPromises();
            });
            expect(oktaAuth.signOut).toHaveBeenCalledWith({
                idToken: { idToken: UNREGISTERED_ID_TOKEN },
                state: OKTA_SWITCH_ACCOUNT_STATE,
                clearTokensBeforeRedirect: true,
            });
            expect(oktaAuth.signInWithRedirect).not.toHaveBeenCalled();
            expect(takeLoginAfterSignOut()).toBe('https://portal.example.org/browse/');
        }));

    it('stops offering registration on page loads once the user cancelled it', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient({ idToken: { idToken: UNREGISTERED_ID_TOKEN } });
            declineOktaSignIn(UNREGISTERED_ID_TOKEN);
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            const calls = await withPortal({}, async () => {
                controller.restorePortalSession();
                await flushPromises();
            });
            expect(calls).toEqual([]);
            expect(controller.state.unverifiedUserEmail).toBeNull();
            expect(oktaAuth.tokenManager.clear).not.toHaveBeenCalled();
        }));

    it('logs in directly while the registration form is still open', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient({ idToken: { idToken: UNREGISTERED_ID_TOKEN } });
            await withPortal({}, async () => {
                const controller = makeController({ href: 'https://portal.example.org/browse/' }, oktaAuth);
                controller.beginRegistration(UNREGISTERED_ID_TOKEN);
                controller.showLock();
                await flushPromises();
            });
            expect(oktaAuth.signOut).not.toHaveBeenCalled();
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
        }));

    it.each([
        ['the portal accepted the last login', false, {}],
        ["the refused account's ID token has expired", true, { expired: true }],
        ["the browser holds another account's token", true, { idToken: { idToken: OTHER_ID_TOKEN } }],
    ])('logs in directly when %s', (_, isRefused, client) =>
        withBrowserStorage(async () => {
            if (isRefused) await refuseSignIn();
            const oktaAuth = signedInClient(client);
            await clickLogin(oktaAuth);
            expect(oktaAuth.signOut).not.toHaveBeenCalled();
            expect(oktaAuth.setOriginalUri).toHaveBeenCalledWith('https://portal.example.org/browse/');
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
        }));

    it('ignores another click while the sign-out is under way', () =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            const oktaAuth = signedInClient();
            const controller = makeController({ href: 'https://portal.example.org/browse/' }, oktaAuth);
            await withPortal({ '/logout': { deleted_cookie: true } }, async () => {
                controller.showLock();
                controller.showLock();
                await flushPromises();
            });
            expect(oktaAuth.signOut).toHaveBeenCalledTimes(1);
            expect(oktaAuth.signInWithRedirect).not.toHaveBeenCalled();
        }));

    it('logs in directly on the next click when Okta could not be reached to sign out', () =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            const alertCount = alertsQueued.length;
            const oktaAuth = signedInClient({
                signOut: () => Promise.reject(new Error('network down')),
            });
            const controller = await clickLogin(oktaAuth);
            expect(controller.state.isLoading).toBe(false);
            expect(alertsQueued.slice(alertCount)).toEqual([{ title: 'Login Failed' }]);
            expect(takeLoginAfterSignOut()).toBe(null);
            // The failed attempt cleared the tokens, so the next click cannot end
            // Okta's session. If Okta signs the refused account back in, the portal
            // refuses its new token and the click after that switches accounts.
            await withPortal({}, async () => {
                controller.showLock();
                await flushPromises();
            });
            expect(oktaAuth.signOut).toHaveBeenCalledTimes(1);
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
        }));

    it('drops the waiting login when the user comes back before Okta signs out', () =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            const controller = await clickLogin(signedInClient());
            controller.onPageShow({ persisted: true });
            expect(controller.state.isLoading).toBe(false);
            expect(takeLoginAfterSignOut()).toBe(null);
        }));

    it("starts the waiting login once Okta's sign-out returns, instead of a restore", () =>
        withBrowserStorage(async () => {
            await withPortal({ '/logout': { deleted_cookie: true } }, () =>
                switchOktaAccount({ oktaAuth: signedInClient(), returnTo: '/browse/' })
            );
            const oktaAuth = signedInClient({ idToken: null });
            const getTokens = jest.spyOn(oktaAuth.tokenManager, 'getTokensSync');
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            controller.onClientReady();
            expect(oktaAuth.setOriginalUri).toHaveBeenCalledWith('/browse/');
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
            expect(getTokens).not.toHaveBeenCalled();
            expect(takeLoginAfterSignOut()).toBe(null);
        }));

    it('restores the portal session when no login is waiting', () => {
        const oktaAuth = signedInClient({ idToken: null });
        const getTokens = jest.spyOn(oktaAuth.tokenManager, 'getTokensSync');
        const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
        controller.onClientReady();
        expect(getTokens).toHaveBeenCalled();
        expect(oktaAuth.signInWithRedirect).not.toHaveBeenCalled();
    });

    it("keeps a refused account's tokens on page load instead of asking the portal again", () =>
        withBrowserStorage(async () => {
            await refuseSignIn();
            const oktaAuth = signedInClient();
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            const calls = await withPortal({}, async () => {
                controller.restorePortalSession();
                await flushPromises();
            });
            expect(calls).toEqual([]);
            expect(oktaAuth.tokenManager.clear).not.toHaveBeenCalled();
            expect(controller.state.isLoading).toBe(false);
        }));

    it('keeps the tokens when a page load is the first to find the account refused', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient();
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            const alertCount = alertsQueued.length;
            const calls = await withPortal({ '/login': { code: 403, title: refusedTitle } }, async () => {
                controller.restorePortalSession();
                await flushPromises();
            });
            expect(calls).toEqual(['/login']);
            // The next login click needs them to end Okta's session
            expect(oktaAuth.tokenManager.clear).not.toHaveBeenCalled();
            expect(isOktaSignInDeclined(REFUSED_ID_TOKEN)).toBe(true);
            expect(controller.state.isLoading).toBe(false);
            // The user may not have been logging in on this page, so the alert says why they are logged out
            const queued = alertsQueued.slice(alertCount);
            expect(queued.map(({ title, style }) => ({ title, style }))).toStrictEqual([
                { title: LOGIN_FAILED_ALERT.title, style: LOGIN_FAILED_ALERT.style },
            ]);
            const message = renderToStaticMarkup(queued[0].message);
            expect(message).toContain(refusedTitle);
            expect(message).toContain('If you have any questions, please contact the');
            expect(message).toContain('href="mailto:smhelp@hms-dbmi.atlassian.net?');
        }));

    it('still drops the tokens when a page load fails for another reason, and says so', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient();
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            const alertCount = alertsQueued.length;
            await withPortal({ '/login': { code: 500, title: 'Server Error' } }, async () => {
                controller.restorePortalSession();
                await flushPromises();
            });
            expect(oktaAuth.tokenManager.clear).toHaveBeenCalled();
            expect(alertsQueued.slice(alertCount)).toStrictEqual([LOGIN_FAILED_ALERT]);
        }));

    it('shows the generic alert when a page load gets an error page instead of JSON', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient();
            const controller = makeController({ href: 'https://portal.example.org/', session: false }, oktaAuth);
            const alertCount = alertsQueued.length;
            await withPortal({ '/login': { reject: { status: 502, responseText: '<html></html>' } } }, async () => {
                controller.restorePortalSession();
                await flushPromises();
            });
            expect(oktaAuth.tokenManager.clear).toHaveBeenCalled();
            expect(alertsQueued.slice(alertCount)).toStrictEqual([LOGIN_FAILED_ALERT]);
        }));

    it('keeps the homepage covered while the waiting login leaves for Okta', () =>
        withBrowserStorage(async () => {
            await leaveLoginWaiting();
            const overlay = mountSignOutReturnOverlay();
            const oktaAuth = signedInClient({ idToken: null });
            const controller = makeController({ href: SIGN_OUT_RETURN_HREF, session: false }, oktaAuth);
            controller.onClientReady();
            await flushPromises();
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
            expect(overlay.state.isShown).toBe(true);
            overlay.componentWillUnmount();
        }));

    it('uncovers the homepage when the waiting login cannot reach Okta', () =>
        withBrowserStorage(async () => {
            await leaveLoginWaiting();
            const overlay = mountSignOutReturnOverlay();
            const oktaAuth = signedInClient({ idToken: null });
            oktaAuth.signInWithRedirect.mockImplementation(() => Promise.reject(new Error('network down')));
            const controller = makeController({ href: SIGN_OUT_RETURN_HREF, session: false }, oktaAuth);
            controller.onClientReady();
            await flushPromises();
            expect(oktaAuth.signInWithRedirect).toHaveBeenCalled();
            expect(overlay.state.isShown).toBe(false);
            overlay.componentWillUnmount();
        }));

    it('uncovers the homepage when Okta login is not configured', () =>
        withBrowserStorage(async () => {
            await leaveLoginWaiting();
            const overlay = mountSignOutReturnOverlay();
            const { isServerSide, ajax } = portalUtil;
            const priorPromise = ajax.promise;
            portalUtil.isServerSide = () => false;
            ajax.promise = () => Promise.resolve({});
            const controller = makeController({ href: SIGN_OUT_RETURN_HREF, session: false }, null);
            try {
                controller.componentDidMount();
                await flushPromises();
            } finally {
                controller.componentWillUnmount();
                portalUtil.isServerSide = isServerSide;
                ajax.promise = priorPromise;
            }
            expect(controller.state.configError).toBeTruthy();
            expect(overlay.state.isShown).toBe(false);
            overlay.componentWillUnmount();
        }));

    /** Mount a controller on `href` whose /okta_config request `answerConfig` answers */
    async function mountWithConfig(answerConfig, href = 'https://portal.example.org/') {
        const { isServerSide, ajax } = portalUtil;
        const priorPromise = ajax.promise;
        portalUtil.isServerSide = () => false;
        ajax.promise = answerConfig;
        const controller = makeController({ href, session: false }, null);
        try {
            controller.componentDidMount();
            await flushPromises();
        } finally {
            controller.componentWillUnmount();
            portalUtil.isServerSide = isServerSide;
            ajax.promise = priorPromise;
        }
        return controller;
    }

    it('keeps Login clickable and explains when the Okta settings fail to load', () =>
        withBrowserStorage(async () => {
            // SPC's ajax rejects with the XMLHttpRequest for an error page
            const controller = await mountWithConfig(() =>
                Promise.reject({ status: 502, responseText: '<html></html>' })
            );
            // A configuration error would disable the button with no way to explain
            expect(controller.state.configError).toBeNull();
            expect(controller.state.configLoadFailed).toBe(true);
            const alertCount = alertsQueued.length;
            controller.showLock();
            expect(alertsQueued.slice(alertCount)).toStrictEqual([LOGIN_UNAVAILABLE_ALERT]);
        }));

    it('takes an error reply from /okta_config for a failed request, not missing configuration', () =>
        withBrowserStorage(async () => {
            const controller = await mountWithConfig(() =>
                Promise.resolve({ status: 'error', code: 500, title: 'Server Error' })
            );
            expect(controller.state.configError).toBeNull();
            expect(controller.state.configLoadFailed).toBe(true);
        }));

    it('says no login can start when the settings fail to load while a login waits for sign-out', () =>
        withBrowserStorage(async () => {
            await leaveLoginWaiting();
            const overlay = mountSignOutReturnOverlay();
            const alertCount = alertsQueued.length;
            await mountWithConfig(() => Promise.reject({ type: 'error' }), SIGN_OUT_RETURN_HREF);
            expect(alertsQueued.slice(alertCount)).toStrictEqual([LOGIN_UNAVAILABLE_ALERT]);
            expect(overlay.state.isShown).toBe(false);
            overlay.componentWillUnmount();
        }));
});

describe('OktaSignOutReturnOverlay - covering the homepage while a switched account logs in', () => {
    it("is in the server-rendered homepage that Okta's sign-out returns to", () => {
        const markup = renderToStaticMarkup(
            React.createElement(OktaSignOutReturnOverlay, { href: SIGN_OUT_RETURN_HREF })
        );
        expect(markup).toContain('okta-sign-in-overlay');
        expect(markup).toContain('Signing you in…');
    });

    it.each([
        ['the plain homepage', 'https://portal.example.org/'],
        ['a page with another state', 'https://portal.example.org/?state=elsewhere'],
    ])('is absent from %s', (_, href) => {
        expect(renderToStaticMarkup(React.createElement(OktaSignOutReturnOverlay, { href }))).toBe('');
    });

    it('goes at once when no login is waiting, as after a reload', () =>
        withBrowserStorage(async () => {
            const overlay = mountSignOutReturnOverlay();
            expect(overlay.state.isShown).toBe(false);
        }));

    it('goes when the back button brings the page back from the cache', () =>
        withBrowserStorage(async () => {
            await leaveLoginWaiting();
            const overlay = mountSignOutReturnOverlay();
            window.dispatchEvent(new Event('pageshow'));
            expect(overlay.state.isShown).toBe(true);
            window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
            expect(overlay.state.isShown).toBe(false);
            overlay.componentWillUnmount();
        }));
});

describe('OktaLoginCallbackView - switching accounts after a refused login', () => {
    it('offers another account once the portal refuses a login Okta completed', async () => {
        const oktaAuth = { getIdToken: () => fakeJwt({ email: 'someone@example.org' }) };
        const view = makeView(oktaAuth);
        await withPortal({ '/login': { code: 403, title: refusedTitle } }, () =>
            view.restoreOriginalUri(oktaAuth, '/')
        );
        const markup = renderToStaticMarkup(view.render());
        expect(markup).toContain(refusedTitle);
        expect(markup).toContain('>Log in with a different account</button>');
    });

    it('suggests logging in again with the same account when the portal failed for another reason', async () => {
        const oktaAuth = { getIdToken: () => fakeJwt({ email: 'someone@example.org' }) };
        const view = makeView(oktaAuth);
        await withPortal({ '/login': { code: 500, title: 'Server Error' } }, () =>
            view.restoreOriginalUri(oktaAuth, '/')
        );
        const markup = renderToStaticMarkup(view.render());
        expect(markup).toContain('Server Error');
        expect(markup).toContain('try logging in again');
        expect(markup).not.toContain('</button>');
    });

    it('names the HTTP status when the portal answers with an error page instead of JSON', async () => {
        const oktaAuth = { getIdToken: () => fakeJwt({ email: 'someone@example.org' }) };
        const view = makeView(oktaAuth);
        const gatewayPage = { status: 502, responseText: '<html>502 Bad Gateway</html>' };
        await withPortal({ '/login': { reject: gatewayPage } }, () =>
            view.restoreOriginalUri(oktaAuth, '/')
        );
        const markup = renderToStaticMarkup(view.render());
        expect(markup).toContain('Something went wrong while logging you in (error 502).');
        expect(markup).not.toContain('[object');
        expect(markup).toContain('try logging in again');
    });

    it('does not offer another account when the page failed before Okta signed anyone in', () => {
        const view = makeView(null);
        view.state = { ...view.state, error: Object.assign(new Error('Okta is not configured'), { code: 403 }) };
        const markup = renderToStaticMarkup(view.render());
        expect(markup).not.toContain('</button>');
    });

    it('ends the Okta session with the refused account, then has a login wait on the homepage', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient();
            const view = makeView(oktaAuth);
            await withPortal({ '/logout': { deleted_cookie: true } }, () => view.switchAccount());
            // Okta's logout page needs the ID token to know which session to end
            expect(oktaAuth.signOut).toHaveBeenCalledWith({
                idToken: { idToken: REFUSED_ID_TOKEN },
                state: OKTA_SWITCH_ACCOUNT_STATE,
                clearTokensBeforeRedirect: true,
            });
            // Okta is navigating the page away, so the button stays disabled
            expect(view.state.switchStatus).toBe('pending');
            // Never the spent callback URL
            expect(takeLoginAfterSignOut()).toBe('/');
        }));

    it('stops offering the button when Okta cannot be reached, since its tokens are gone', () =>
        withBrowserStorage(async () => {
            const oktaAuth = signedInClient({ signOut: () => Promise.reject(new Error('network down')) });
            const view = makeView(oktaAuth);
            view.state = { ...view.state, error: Object.assign(new Error(refusedTitle), { code: 403 }) };
            await withPortal({ '/logout': { deleted_cookie: true } }, () => view.switchAccount());
            expect(view.state.switchStatus).toBe('failed');
            expect(oktaAuth.tokenManager.getTokensSync()).toEqual({});
            expect(takeLoginAfterSignOut()).toBe(null);
            const markup = renderToStaticMarkup(view.render());
            expect(markup).toContain('Could not sign out of Okta.');
            expect(markup).toContain('try logging in again');
            expect(markup).not.toContain('</button>');
        }));
});

describe('OktaLoginCallbackView - a visit with no Okta response in the URL', () => {
    function fakeClient({ isLoginRedirect = false, idToken = null, expired = false } = {}) {
        return {
            isLoginRedirect: () => isLoginRedirect,
            getIdToken: () => (idToken ? idToken.idToken : undefined),
            tokenManager: {
                getTokensSync: () => (idToken ? { idToken } : {}),
                hasExpired: () => expired,
            },
        };
    }

    /** Run `run` with a browser location whose replace() it can inspect */
    async function withLocation(run) {
        const priorWindow = global.window;
        const replace = jest.fn();
        global.window = { location: { replace } };
        try {
            await run(replace);
        } finally {
            global.window = priorWindow;
        }
    }

    it('leaves a fresh redirect to the SDK', async () => {
        const view = makeView(null);
        const calls = await withPortal({}, () =>
            view.onClientReady(fakeClient({ isLoginRedirect: true }))
        );
        expect(calls).toEqual([]);
        expect(view.render().type).toBe(OktaCallbackSecurity);
    });

    it('shows a refusal again on reload, with its button, instead of a spinner', async () => {
        const view = makeView(null);
        const idToken = { idToken: REFUSED_ID_TOKEN };
        const calls = await withPortal({ '/login': { code: 403, title: refusedTitle } }, () =>
            view.onClientReady(fakeClient({ idToken }))
        );
        expect(calls).toEqual(['/login']);
        const markup = renderToStaticMarkup(view.render());
        expect(markup).toContain(refusedTitle);
        expect(markup).toContain('>Log in with a different account</button>');
    });

    it('completes the login on reload once the portal accepts it', async () => {
        const view = makeView(null);
        const idToken = { idToken: fakeJwt({ email: 'someone@example.org' }) };
        await withLocation(async (replace) => {
            await withPortal(
                {
                    '/login': { saved_cookie: true },
                    '/session-properties': { details: { email: 'someone@example.org' } },
                },
                () => view.onClientReady(fakeClient({ idToken }))
            );
            expect(replace).toHaveBeenCalledWith('/');
        });
        expect(view.state.error).toBe(null);
    });

    it.each([
        ['no Okta token', {}, null],
        ['an expired Okta token', { idToken: { idToken: 'synthetic' }, expired: true }, null],
        ['a portal session already', { idToken: { idToken: 'synthetic' } }, { details: {} }],
    ])('goes to the homepage when the browser holds %s', async (label, client, userInfo) => {
        const priorGetUserInfo = portalUtil.JWT.getUserInfo;
        portalUtil.JWT.getUserInfo = () => userInfo;
        try {
            await withLocation(async (replace) => {
                const view = makeView(null);
                const calls = await withPortal({}, () => view.onClientReady(fakeClient(client)));
                expect(calls).toEqual([]);
                expect(replace).toHaveBeenCalledWith('/');
            });
        } finally {
            portalUtil.JWT.getUserInfo = priorGetUserInfo;
        }
    });

    it('completes a fresh login when React mounts the page twice', async () => {
        // React's StrictMode mounts twice in development, and the SDK removes
        // Okta's response from the URL as soon as it starts using it
        let redirectChecks = 0;
        const client = { ...fakeClient(), isLoginRedirect: () => redirectChecks++ === 0 };
        const getClient = jest
            .spyOn(require('../auth/oktaClient'), 'getOktaAuthClient')
            .mockReturnValue(client);
        const priorIsServerSide = portalUtil.isServerSide;
        const priorPromise = portalUtil.ajax.promise;
        portalUtil.isServerSide = () => false;
        portalUtil.ajax.promise = () => Promise.resolve(VALID_RAW_CONFIG);
        try {
            await withLocation(async (replace) => {
                const view = makeView(null);
                view.componentDidMount();
                view.componentWillUnmount();
                view.componentDidMount();
                // Let every configuration request and its handler settle
                await flushPromises();
                await flushPromises();
                expect(view.render().type).toBe(OktaCallbackSecurity);
                expect(replace).not.toHaveBeenCalled();
            });
        } finally {
            getClient.mockRestore();
            portalUtil.isServerSide = priorIsServerSide;
            portalUtil.ajax.promise = priorPromise;
        }
    });

    it('does nothing once the page has unmounted', async () => {
        await withLocation(async (replace) => {
            const view = makeView(null);
            view.componentWillUnmount();
            const calls = await withPortal({}, () => view.onClientReady(fakeClient()));
            expect(calls).toEqual([]);
            expect(replace).not.toHaveBeenCalled();
            expect(view.state.oktaAuth).toBe(null);
        });
    });
});
