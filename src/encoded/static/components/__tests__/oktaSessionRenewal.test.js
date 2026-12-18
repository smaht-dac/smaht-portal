import crypto from 'crypto';
import React from 'react';
import { OktaAuth } from '@okta/okta-auth-js';

// The REAL locked Okta SDK runs the refresh-token grant, ID-token validation
// (signature included, against a synthetic in-test key), rotation, storage and
// revocation. Only its HTTP transport (a synthetic IdP), portal HTTP, browser
// storage and the Web Locks API are replaced; nothing leaves the process.
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/util', () => {
    return {
        JWT: {
            remove: jest.fn(),
            getUserInfo: jest.fn(() => null),
            getUserDetails: jest.fn(() => null),
            saveUserInfoLocalStorage: jest.fn(),
        },
        ajax: { fetch: jest.fn(), promise: jest.fn() },
        logger: { error: jest.fn() },
        analytics: { setUserID: jest.fn() },
        isServerSide: () => false,
        navigate: jest.fn(),
    };
});
jest.mock('@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts', () => {
    return { Alerts: { queue: jest.fn(), LoginFailed: {} } };
});

const { JWT, ajax } = require('@hms-dbmi-bgm/shared-portal-components/es/components/util');
const { Alerts } = require('@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts');
const { buildOktaAuthConfig, parseSessionPolicy } = require('../auth/oktaConfig');
const { getOktaAuthClient, resetOktaAuthClient } = require('../auth/oktaClient');
const {
    LAST_ACTIVITY_KEY,
    RENEW_BEFORE_EXPIRY_MS,
    SESSION_ENDED_KEY,
    evaluateOktaSession,
    markOktaSessionEnded,
    readLastActivity,
    recordUserActivity,
    renewOktaSession,
    resetOktaSessionRenewal,
} = require('../auth/oktaSessionRenewal');
const { performFullLogout } = require('../auth/OktaLogoutController');
const { OktaLoginController } = require('../auth/OktaLoginController');
const { OktaSessionKeeper } = require('../auth/OktaSessionKeeper');

const ISSUER = 'https://example.okta.com/oauth2/default';
const CLIENT_ID = 'synthetic-client';
const HOUR = 3600 * 1000;
const IDLE_MS = 8 * HOUR;
const RAW_CONFIG = {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    redirectUri: 'https://portal.example.invalid/okta/callback',
    postLogoutRedirectUri: 'https://portal.example.invalid/',
    scopes: ['openid', 'email', 'profile', 'offline_access'],
    sessionIdleTimeoutSeconds: 28800,
    sessionMaxLifetimeSeconds: null,
};
const POLICY = parseSessionPolicy(RAW_CONFIG);
const EMAIL = 'user@example.invalid';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWK = { ...publicKey.export({ format: 'jwk' }), kid: 'synthetic-kid', alg: 'RS256', use: 'sig' };

function base64url(value) {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signJwt(claims) {
    const input = base64url({ alg: 'RS256', kid: 'synthetic-kid' }) + '.' + base64url(claims);
    const signature = crypto.sign('RSA-SHA256', Buffer.from(input), privateKey);
    return input + '.' + signature.toString('base64url');
}

function idClaims(overrides = {}) {
    const now = Math.floor(Date.now() / 1000);
    return {
        iss: ISSUER, aud: CLIENT_ID, sub: '00usynthetic', email: EMAIL,
        iat: now, exp: now + 3600, auth_time: now, ...overrides,
    };
}

let stored;
let idp;
let clients;
let previousWindow;
let previousNavigator;
let lockQueue;

/** A synthetic Okta authorization server behind the SDK's own HTTP hook */
function makeIdp() {
    const state = {
        requests: [],
        refreshCount: 0,
        tokenResponse: null,
        holdToken: null,
    };
    state.client = async (method, url, args) => {
        const body = (args && args.data) || '';
        state.requests.push({ method, url, body });
        if (url === ISSUER + '/.well-known/openid-configuration') {
            return json({ issuer: ISSUER, jwks_uri: ISSUER + '/v1/keys' });
        }
        if (url === ISSUER + '/v1/keys') return json({ keys: [JWK] });
        if (url === ISSUER + '/v1/revoke') return { status: 200, responseText: '' };
        if (url === ISSUER + '/v1/token') {
            if (state.holdToken) await state.holdToken;
            if (state.tokenResponse) return state.tokenResponse();
            state.refreshCount += 1;
            return json({
                token_type: 'Bearer',
                expires_in: 3600,
                scope: RAW_CONFIG.scopes.join(' '),
                access_token: signJwt({ sub: '00usynthetic', iat: idClaims().iat, exp: idClaims().exp }),
                id_token: signJwt(idClaims({ auth_time: initialAuthTime })),
                refresh_token: 'synthetic-refresh-' + (state.refreshCount + 1),
            });
        }
        throw new Error('Unexpected IdP request: ' + url);
    };
    return state;
}

function json(value, status = 200) {
    return { status, responseText: JSON.stringify(value), responseType: 'json' };
}

let initialAuthTime;

function clientForDocument() {
    const storage = window.localStorage;
    class SyntheticOktaAuth extends OktaAuth {
        constructor(config) {
            super({
                ...config,
                httpRequestClient: idp.client,
                tokenManager: { ...config.tokenManager, storage },
            });
        }
    }
    const client = getOktaAuthClient(RAW_CONFIG, { OktaAuthImpl: SyntheticOktaAuth });
    clients.push(client);
    return client;
}

/**
 * Tokens as the SDK persisted them after an interactive sign-in `ageMs` ago.
 * Written straight to storage, as a reloaded or woken page finds them: adding
 * them through the SDK would let its auth-state listener drop expired ones.
 */
function storeSignInTokens(client, { ageMs = 0, refresh = true } = {}) {
    const now = Math.floor((Date.now() - ageMs) / 1000);
    initialAuthTime = now;
    const claims = idClaims({ iat: now, exp: now + 3600, auth_time: now });
    const tokens = {
        idToken: {
            idToken: signJwt(claims), claims, expiresAt: claims.exp, scopes: RAW_CONFIG.scopes,
            authorizeUrl: ISSUER + '/v1/authorize', issuer: ISSUER, clientId: CLIENT_ID,
        },
        accessToken: {
            accessToken: signJwt({ sub: claims.sub, iat: now, exp: now + 3600 }),
            claims: { sub: claims.sub }, tokenType: 'Bearer', expiresAt: now + 3600,
            scopes: RAW_CONFIG.scopes, authorizeUrl: ISSUER + '/v1/authorize',
            userinfoUrl: ISSUER + '/v1/userinfo',
        },
    };
    if (refresh) {
        tokens.refreshToken = {
            refreshToken: 'synthetic-refresh-1', expiresAt: now + 30 * 86400,
            scopes: RAW_CONFIG.scopes, tokenUrl: ISSUER + '/v1/token',
            authorizeUrl: ISSUER + '/v1/authorize', issuer: ISSUER,
        };
    }
    stored['okta-token-storage'] = JSON.stringify(tokens);
    expect(Object.keys(client.tokenManager.getTokensSync()).sort())
        .toEqual(Object.keys(tokens).sort());
    return tokens;
}

function tokenRequests() {
    return idp.requests.filter(({ url }) => url === ISSUER + '/v1/token');
}

function revokedTokens() {
    return idp.requests
        .filter(({ url }) => url === ISSUER + '/v1/revoke')
        .map(({ body }) => new URLSearchParams(body).get('token'));
}

function portalCalls() {
    return ajax.fetch.mock.calls.map(([url, options]) => ({ url, body: options && options.body }));
}

function signedInPortalUser() {
    JWT.getUserDetails.mockImplementation(() => ({ email: EMAIL }));
    JWT.getUserInfo.mockImplementation(() => ({ details: { email: EMAIL } }));
}

beforeEach(() => {
    previousWindow = global.window;
    previousNavigator = Object.getOwnPropertyDescriptor(global, 'navigator');
    stored = {};
    const localStorage = {
        getItem: (key) => (key in stored ? stored[key] : null),
        setItem: (key, value) => { stored[key] = String(value); },
        removeItem: (key) => { delete stored[key]; },
    };
    global.window = {
        location: {
            origin: 'https://portal.example.invalid',
            href: 'https://portal.example.invalid/',
            hash: '',
            assign: jest.fn(),
        },
        localStorage,
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    };
    // An in-process exclusive Web Lock, like one browser's tabs share
    lockQueue = Promise.resolve();
    Object.defineProperty(global, 'navigator', {
        configurable: true,
        value: {
            locks: {
                request: (name, callback) => {
                    const run = lockQueue.then(() => callback());
                    lockQueue = run.catch(() => {});
                    return run;
                },
            },
        },
    });
    idp = makeIdp();
    clients = [];
    resetOktaAuthClient();
    resetOktaSessionRenewal();
    JWT.getUserDetails.mockReset().mockImplementation(() => null);
    JWT.getUserInfo.mockReset().mockImplementation(() => null);
    JWT.saveUserInfoLocalStorage.mockReset();
    JWT.remove.mockReset();
    Alerts.queue.mockReset();
    ajax.promise.mockReset().mockResolvedValue(RAW_CONFIG);
    ajax.fetch.mockReset().mockImplementation(async (url) => {
        if (url === '/logout') return { deleted_cookie: true };
        if (url === '/login') return { saved_cookie: true };
        if (url === '/session-properties') return { details: { email: EMAIL } };
        throw new Error('Unexpected portal request: ' + url);
    });
});

afterEach(async () => {
    await Promise.all(clients.map(async (client) => {
        await client.stop();
        client.tokenManager.clear();
    }));
    resetOktaAuthClient();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousNavigator) Object.defineProperty(global, 'navigator', previousNavigator);
    else delete global.navigator;
});

describe('session policy and SDK configuration', () => {
    it('reads whole-second policies and treats anything else as unset', () => {
        expect(parseSessionPolicy(RAW_CONFIG)).toEqual({ idleTimeoutMs: IDLE_MS, maxLifetimeMs: null });
        expect(parseSessionPolicy({ sessionIdleTimeoutSeconds: 60, sessionMaxLifetimeSeconds: 120 }))
            .toEqual({ idleTimeoutMs: 60000, maxLifetimeMs: 120000 });
        [undefined, null, 0, -1, 1.5, '28800', true].forEach((value) => {
            expect(parseSessionPolicy({ sessionIdleTimeoutSeconds: value }).idleTimeoutMs).toBeNull();
        });
        expect(parseSessionPolicy(null)).toEqual({ idleTimeoutMs: null, maxLifetimeMs: null });
    });

    it('turns the SDK renewal off so started services can never renew on their own', () => {
        const config = buildOktaAuthConfig(RAW_CONFIG, {});
        expect(config.tokenManager).toEqual({ storage: 'localStorage', autoRenew: false });
        expect(config.scopes).toContain('offline_access');
        // The policy is the portal's; the SDK never receives it
        expect(config.sessionIdleTimeoutSeconds).toBeUndefined();
    });
});

describe('evaluateOktaSession', () => {
    const now = 1800000000000;
    function tokens({ expiresInMs = 60000, refresh = true, claims = {} } = {}) {
        const iat = Math.floor((now + expiresInMs) / 1000) - 3600;
        const result = {
            idToken: {
                expiresAt: Math.floor((now + expiresInMs) / 1000),
                claims: { sub: 's', email: EMAIL, iat, exp: iat + 3600, auth_time: iat, ...claims },
            },
        };
        if (refresh) result.refreshToken = { refreshToken: 'r' };
        return result;
    }
    const base = { policy: POLICY, now, lastActivity: now - HOUR, portalEmail: EMAIL };

    it('is off without an idle policy, even holding a refresh token (fail closed)', () => {
        expect(evaluateOktaSession({ ...base, policy: parseSessionPolicy({}), tokens: tokens() }))
            .toEqual({ action: 'disabled' });
    });

    it('renews a due token for an active user of this account', () => {
        expect(evaluateOktaSession({ ...base, tokens: tokens() })).toEqual({ action: 'renew' });
    });

    it('does nothing before the renewal window', () => {
        expect(evaluateOktaSession({ ...base, tokens: tokens({ expiresInMs: RENEW_BEFORE_EXPIRY_MS + 1000 }) }))
            .toEqual({ action: 'keep', reason: 'not-due' });
    });

    it('never renews without a refresh token, which is sign-in without the grant', () => {
        expect(evaluateOktaSession({ ...base, tokens: tokens({ refresh: false }) }))
            .toEqual({ action: 'keep', reason: 'no-refresh-token' });
    });

    it('ends the session at the idle limit, refresh token or not', () => {
        expect(evaluateOktaSession({ ...base, lastActivity: now - IDLE_MS, tokens: tokens() }))
            .toEqual({ action: 'end-idle' });
        expect(evaluateOktaSession({ ...base, lastActivity: now - IDLE_MS, tokens: {} }))
            .toEqual({ action: 'end-idle' });
    });

    it('does not renew into a cookie that would outlive the idle limit', () => {
        expect(evaluateOktaSession({ ...base, lastActivity: now - IDLE_MS + HOUR - 1, tokens: tokens() }))
            .toEqual({ action: 'keep', reason: 'would-outlive-idle' });
        expect(evaluateOktaSession({ ...base, lastActivity: now - IDLE_MS + HOUR, tokens: tokens() }))
            .toEqual({ action: 'renew' });
    });

    it('extends nothing when activity was never recorded', () => {
        expect(evaluateOktaSession({ ...base, lastActivity: null, tokens: tokens() }))
            .toEqual({ action: 'keep', reason: 'no-activity-record' });
    });

    it('leaves a portal session for another account alone, as when impersonating', () => {
        expect(evaluateOktaSession({ ...base, portalEmail: 'someone-else@example.invalid', tokens: tokens() }))
            .toEqual({ action: 'keep', reason: 'not-this-account' });
        expect(evaluateOktaSession({ ...base, portalEmail: null, tokens: tokens() }))
            .toEqual({ action: 'keep', reason: 'not-this-account' });
        expect(evaluateOktaSession({ ...base, portalEmail: null, restoring: true, tokens: tokens() }))
            .toEqual({ action: 'renew' });
    });

    it('applies a separate absolute limit, whichever comes first', () => {
        const policy = { ...POLICY, maxLifetimeMs: 12 * HOUR };
        const signedIn = Math.floor((now - 12 * HOUR) / 1000);
        expect(evaluateOktaSession({ ...base, policy, tokens: tokens({ claims: { auth_time: signedIn } }) }))
            .toEqual({ action: 'end-absolute' });
        expect(evaluateOktaSession({
            ...base, policy, tokens: tokens({ claims: { auth_time: signedIn + 1800 } }),
        })).toEqual({ action: 'keep', reason: 'would-outlive-absolute' });
        expect(evaluateOktaSession({ ...base, policy, tokens: tokens({ claims: { auth_time: undefined } }) }))
            .toEqual({ action: 'keep', reason: 'no-auth-time' });
        // An idle limit stricter than the absolute one still wins
        expect(evaluateOktaSession({ ...base, policy, lastActivity: now - IDLE_MS, tokens: tokens() }))
            .toEqual({ action: 'end-idle' });
    });
});

describe('renewal with the real SDK', () => {
    async function dueSession({ activityAgoMs = HOUR } = {}) {
        const client = clientForDocument();
        const tokens = storeSignInTokens(client, { ageMs: HOUR - 60000 });
        recordUserActivity(Date.now() - activityAgoMs);
        signedInPortalUser();
        return { client, tokens };
    }

    it('rotates the refresh token and re-posts only the new ID token to /login', async () => {
        const { client, tokens } = await dueSession();
        const result = await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL });
        expect(result).toEqual({ status: 'renewed' });

        const [request] = tokenRequests();
        const params = new URLSearchParams(request.body);
        expect(params.get('grant_type')).toBe('refresh_token');
        expect(params.get('refresh_token')).toBe('synthetic-refresh-1');

        const now = client.tokenManager.getTokensSync();
        expect(now.refreshToken.refreshToken).toBe('synthetic-refresh-2');
        expect(now.idToken.idToken).not.toBe(tokens.idToken.idToken);
        expect(now.idToken.claims.sub).toBe(tokens.idToken.claims.sub);

        expect(portalCalls()).toEqual([
            { url: '/login', body: JSON.stringify({ id_token: now.idToken.idToken }) },
            { url: '/session-properties', body: undefined },
        ]);
        // The refresh token is never sent to the portal, in any form
        expect(JSON.stringify(ajax.fetch.mock.calls)).not.toContain('synthetic-refresh');
        expect(JWT.saveUserInfoLocalStorage).toHaveBeenCalledWith({ details: { email: EMAIL } });
        // Renewal is not user activity
        expect(readLastActivity()).toBeLessThanOrEqual(Date.now() - HOUR);
    });

    it('never renews an idle user, and SDK services left running cannot either', async () => {
        const { client } = await dueSession({ activityAgoMs: IDLE_MS + 1000 });
        // The callback page starts SDK services; expiry timers then fire at once
        const claims = idClaims({ iat: Math.floor(Date.now() / 1000) - 3570 });
        claims.exp = claims.iat + 3600;
        client.tokenManager.setTokens({
            ...client.tokenManager.getTokensSync(),
            idToken: { ...client.tokenManager.getTokensSync().idToken, claims, expiresAt: claims.exp },
        });
        await client.start();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(await client.isAuthenticated()).toBe(false);

        const result = await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL });
        expect(result).toEqual({ status: 'end-idle' });
        expect(tokenRequests()).toEqual([]);
        expect(ajax.fetch).not.toHaveBeenCalled();
    });

    it('serializes tabs on one refresh token: the second sees the first renewal and stops', async () => {
        const { client } = await dueSession();
        const first = renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL });
        resetOktaSessionRenewal(); // as if another tab, with its own in-flight record
        const second = renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL });
        expect(await first).toEqual({ status: 'renewed' });
        expect(await second).toEqual({ status: 'keep', reason: 'not-due' });
        expect(tokenRequests()).toHaveLength(1);
    });

    it('does not renew without the Web Locks API', async () => {
        const { client } = await dueSession();
        Object.defineProperty(global, 'navigator', { configurable: true, value: {} });
        expect(await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL }))
            .toEqual({ status: 'no-lock' });
        expect(tokenRequests()).toEqual([]);
    });

    it('a logout during the refresh grant discards and revokes the rotated tokens', async () => {
        const { client } = await dueSession();
        let release;
        idp.holdToken = new Promise((resolve) => { release = resolve; });
        const renewal = renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL });
        await new Promise((resolve) => setTimeout(resolve, 10));
        const logout = performFullLogout({ oktaAuth: client });
        release();
        expect(await renewal).toEqual({ status: 'aborted' });
        await logout;
        expect(revokedTokens()).toEqual(expect.arrayContaining(['synthetic-refresh-1', 'synthetic-refresh-2']));
        expect(client.tokenManager.getTokensSync()).toEqual({});
        expect(portalCalls().map(({ url }) => url)).toEqual(['/logout']);
    });

    it('a logout that lands while the cookie is replaced takes the cookie back', async () => {
        const { client } = await dueSession();
        ajax.fetch.mockImplementation(async (url) => {
            if (url === '/login') {
                markOktaSessionEnded(); // another tab logged out just now
                return { saved_cookie: true };
            }
            if (url === '/session-properties') return { details: { email: EMAIL } };
            if (url === '/logout') return { deleted_cookie: true };
            throw new Error(url);
        });
        expect(await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL }))
            .toEqual({ status: 'aborted' });
        expect(portalCalls().map(({ url }) => url)).toEqual(['/login', '/session-properties', '/logout']);
        expect(revokedTokens()).toContain('synthetic-refresh-2');
        expect(client.tokenManager.getTokensSync()).toEqual({});
    });

    it('refuses a renewed token for a different account before the portal sees it', async () => {
        const { client } = await dueSession();
        idp.tokenResponse = () => json({
            token_type: 'Bearer', expires_in: 3600, scope: RAW_CONFIG.scopes.join(' '),
            access_token: signJwt({ sub: 'other', iat: idClaims().iat, exp: idClaims().exp }),
            id_token: signJwt(idClaims({ sub: '00uother', email: 'other@example.invalid' })),
            refresh_token: 'synthetic-refresh-other',
        });
        expect(await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL }))
            .toEqual({ status: 'account-mismatch' });
        expect(ajax.fetch).not.toHaveBeenCalled();
        expect(revokedTokens()).toContain('synthetic-refresh-other');
    });

    it('refuses a session the server reports for a different user', async () => {
        const { client } = await dueSession();
        ajax.fetch.mockImplementation(async (url) => {
            if (url === '/login') return { saved_cookie: true };
            return { details: { email: 'other@example.invalid' } };
        });
        expect(await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL }))
            .toEqual({ status: 'account-mismatch' });
        expect(JWT.saveUserInfoLocalStorage).not.toHaveBeenCalled();
    });

    it('stops renewing when Okta rejects the refresh token', async () => {
        const { client } = await dueSession();
        idp.tokenResponse = () => json({
            error: 'invalid_grant', error_description: 'The refresh token is invalid or expired.',
        }, 400);
        expect(await renewOktaSession({ oktaAuth: client, policy: POLICY, portalEmail: EMAIL }))
            .toEqual({ status: 'refresh-rejected' });
        expect(client.tokenManager.getTokensSync().refreshToken).toBeUndefined();
        expect(ajax.fetch).not.toHaveBeenCalled();
    });
});

describe('page load and wake', () => {
    async function restore(client) {
        const controller = new OktaLoginController({
            session: false,
            updateAppSessionState: jest.fn(),
            children: React.createElement('span'),
        });
        controller.oktaAuth = client;
        controller.sessionPolicy = POLICY;
        controller.setState = (state, callback) => {
            controller.state = { ...controller.state, ...state };
            if (callback) callback();
        };
        controller.restorePortalSession();
        await new Promise((resolve) => setTimeout(resolve, 50));
        return controller;
    }

    it('after a sleep within the idle limit, renews and recreates the portal session', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: 2 * HOUR });
        recordUserActivity(Date.now() - 2 * HOUR);
        const controller = await restore(client);
        expect(tokenRequests()).toHaveLength(1);
        expect(portalCalls().map(({ url }) => url)).toEqual(['/login', '/session-properties']);
        expect(controller.props.updateAppSessionState).toHaveBeenCalled();
    });

    it('two tabs restoring after a sleep renew once and both keep the live tokens', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: 2 * HOUR });
        recordUserActivity(Date.now() - 2 * HOUR);
        const first = restore(client);
        resetOktaSessionRenewal(); // the second tab has its own in-flight record
        const second = restore(client);
        const controllers = await Promise.all([first, second]);
        expect(tokenRequests()).toHaveLength(1);
        expect(revokedTokens()).toEqual([]);
        expect(client.tokenManager.getTokensSync().refreshToken.refreshToken).toBe('synthetic-refresh-2');
        // One tab renewed; the other restored the cookie from the renewed ID token
        const logins = portalCalls().filter(({ url }) => url === '/login');
        expect(logins).toHaveLength(2);
        expect(new Set(logins.map(({ body }) => body)).size).toBe(1);
        controllers.forEach((controller) => {
            expect(controller.props.updateAppSessionState).toHaveBeenCalled();
        });
    });

    it('a keeper renewal racing a restore leaves the rotated refresh token alive', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: HOUR + 60000 });
        recordUserActivity(Date.now() - 60000);
        signedInPortalUser();
        const keeperTab = new OktaSessionKeeper({ updateAppSessionState: jest.fn() });
        keeperTab.oktaAuth = client;
        keeperTab.policy = POLICY;
        const ticking = keeperTab.tick();
        resetOktaSessionRenewal();
        JWT.getUserInfo.mockImplementation(() => null); // the restoring tab has no session yet
        const restoring = restore(client);
        await Promise.all([ticking, restoring]);
        expect(tokenRequests()).toHaveLength(1);
        expect(revokedTokens()).toEqual([]);
        expect(client.tokenManager.getTokensSync().refreshToken.refreshToken).toBe('synthetic-refresh-2');
    });

    it('after a sleep past the idle limit, revokes instead of renewing', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: 9 * HOUR });
        recordUserActivity(Date.now() - 9 * HOUR);
        await restore(client);
        expect(tokenRequests()).toEqual([]);
        expect(ajax.fetch).not.toHaveBeenCalled();
        expect(revokedTokens()).toContain('synthetic-refresh-1');
        expect(client.tokenManager.getTokensSync()).toEqual({});
    });

    it('a reload past the idle limit never restores even an unexpired ID token', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: 0 });
        recordUserActivity(Date.now() - IDLE_MS - 1000);
        await restore(client);
        expect(ajax.fetch).not.toHaveBeenCalled();
        expect(client.tokenManager.getTokensSync()).toEqual({});
    });

    it('without a refresh token an expired session is cleared, as before renewal', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: 2 * HOUR, refresh: false });
        recordUserActivity(Date.now() - 2 * HOUR);
        await restore(client);
        expect(idp.requests).toEqual([]);
        expect(ajax.fetch).not.toHaveBeenCalled();
        expect(client.tokenManager.getTokensSync()).toEqual({});
    });
});

describe('logout revokes the refresh token', () => {
    it('Okta sign-out revokes the refresh token, then the access token, before redirecting', async () => {
        const client = clientForDocument();
        const tokens = storeSignInTokens(client);
        const order = [];
        window.location.assign.mockImplementation(() => order.push('redirect'));
        const originalClient = idp.client;
        client.options.httpRequestClient = async (method, url, args) => {
            if (url.endsWith('/v1/revoke')) {
                order.push(new URLSearchParams(args.data).get('token_type_hint'));
            }
            return originalClient(method, url, args);
        };
        const result = await performFullLogout({ oktaAuth: client });
        expect(result).toEqual({ portalLoggedOut: true, oktaSignOutStarted: true });
        expect(order).toEqual(['refresh_token', 'access_token', 'redirect']);
        expect(revokedTokens()).toEqual(['synthetic-refresh-1', tokens.accessToken.accessToken]);
        expect(stored[SESSION_ENDED_KEY]).toBeDefined();
    });

    it('still revokes when the portal logout fails and there is no redirect', async () => {
        const client = clientForDocument();
        storeSignInTokens(client);
        ajax.fetch.mockImplementation(async () => ({ deleted_cookie: false }));
        await expect(performFullLogout({ oktaAuth: client })).rejects.toThrow();
        expect(revokedTokens()[0]).toBe('synthetic-refresh-1');
        expect(window.location.assign).not.toHaveBeenCalled();
        expect(client.tokenManager.getTokensSync()).toEqual({});
    });

    it('still revokes, and logs nothing secret, when Okta cannot be reached', async () => {
        const client = clientForDocument();
        storeSignInTokens(client);
        ajax.fetch.mockImplementation(async () => ({ deleted_cookie: false }));
        client.options.httpRequestClient = async () => {
            throw new Error('Synthetic offline Okta');
        };
        const { logger } = require('@hms-dbmi-bgm/shared-portal-components/es/components/util');
        logger.error.mockClear();
        await expect(performFullLogout({ oktaAuth: client })).rejects.toThrow();
        expect(client.tokenManager.getTokensSync()).toEqual({});
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain('synthetic-refresh');
    });
});

describe('OktaSessionKeeper', () => {
    function keeper(client) {
        const instance = new OktaSessionKeeper({ updateAppSessionState: jest.fn() });
        instance.oktaAuth = client;
        instance.policy = POLICY;
        return instance;
    }

    it('counts only trusted input as activity', () => {
        const instance = keeper(clientForDocument());
        instance.onActivity({ isTrusted: false });
        expect(readLastActivity()).toBeNull();
        instance.onActivity({ isTrusted: true });
        expect(readLastActivity()).toBeGreaterThan(Date.now() - 1000);
    });

    it('input after the idle limit ends the session instead of reviving it', async () => {
        const client = clientForDocument();
        storeSignInTokens(client);
        signedInPortalUser();
        const lastActivity = Date.now() - IDLE_MS - 1000;
        recordUserActivity(lastActivity);
        const instance = keeper(client);
        instance.onActivity({ isTrusted: true });
        expect(stored[LAST_ACTIVITY_KEY]).toBe(String(lastActivity));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(portalCalls().map(({ url }) => url)).toEqual(['/logout']);
        expect(revokedTokens()).toContain('synthetic-refresh-1');
        expect(client.tokenManager.getTokensSync()).toEqual({});
        expect(Alerts.queue).toHaveBeenCalledWith(expect.objectContaining({
            message: expect.stringContaining('8 hours without activity'),
        }));
        expect(instance.props.updateAppSessionState).toHaveBeenCalled();
    });

    it('renews on its check when the token is due', async () => {
        const client = clientForDocument();
        storeSignInTokens(client, { ageMs: HOUR - 60000 });
        signedInPortalUser();
        recordUserActivity(Date.now() - 60000);
        await keeper(client).tick();
        expect(tokenRequests()).toHaveLength(1);
        expect(portalCalls().map(({ url }) => url)).toEqual(['/login', '/session-properties']);
    });

    it('updates this tab when another tab ends the session', () => {
        const instance = keeper(clientForDocument());
        instance.onStorage({ key: LAST_ACTIVITY_KEY });
        expect(instance.props.updateAppSessionState).not.toHaveBeenCalled();
        instance.onStorage({ key: 'user_info', newValue: '{}' });
        expect(instance.props.updateAppSessionState).not.toHaveBeenCalled();
        instance.onStorage({ key: SESSION_ENDED_KEY });
        expect(instance.props.updateAppSessionState).toHaveBeenCalledTimes(1);
        // The other tab removes the shared user info just after the marker
        instance.onStorage({ key: 'user_info', newValue: null });
        expect(instance.props.updateAppSessionState).toHaveBeenCalledTimes(2);
    });

    it('stays inert when no idle policy is published', async () => {
        ajax.promise.mockResolvedValue({ ...RAW_CONFIG, sessionIdleTimeoutSeconds: null });
        const instance = new OktaSessionKeeper({ updateAppSessionState: jest.fn() });
        instance.componentDidMount();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(instance.oktaAuth).toBeNull();
        expect(window.addEventListener).not.toHaveBeenCalled();
    });
});
