'use strict';

/**
 * The portal-session half of Okta login, kept free of React and of the Okta SDK
 * so it can be tested directly.
 *
 * Migrating the browser to Okta does not change the portal's session contract:
 * the SPA POSTs its Okta **ID token** to `/login`, the server stores it as the
 * httpOnly `jwtToken` cookie, and `/session-properties` then reports the
 * in-system user. Every later request is authenticated by verifying that
 * cookie (see `encoded/okta.py`). Only the identity provider and the token's
 * signature scheme changed.
 */

import {
    JWT,
    ajax,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

/** How long to wait for `/login` before giving up, matching the previous flow. */
export const LOGIN_TIMEOUT_MS = 90000;

/** localStorage key holding the signature of the ID token whose account was declined (see `isOktaSignInDeclined`) */
const DECLINED_SIGN_IN_KEY = 'smaht-okta-declined-sign-in';

/** Error thrown when the portal session could not be established. */
export class PortalSessionError extends Error {
    /**
     * @param {string} message
     * @param {Object} [options]
     * @param {number} [options.code] HTTP-ish status, when known. `401` means
     *   "authenticated with Okta but no matching portal user", i.e. registration.
     * @param {string} [options.type] Short machine-readable kind.
     */
    constructor(message, options) {
        super(message);
        const { code = null, type = null } = options || {};
        this.name = 'PortalSessionError';
        this.code = code;
        this.type = type;
    }
}

/**
 * A rejecting timer plus its cancel function.
 *
 * The timer is cleared once the race settles: leaving a 90-second timeout
 * pending after a successful login keeps the event loop alive for no reason.
 */
function timeoutPromise(ms) {
    let timer = null;
    const promise = new Promise(function (resolve, reject) {
        timer = setTimeout(function () {
            reject(
                new PortalSessionError('Timed out establishing portal session', {
                    type: 'timed-out',
                })
            );
        }, ms);
    });
    return {
        promise,
        cancel() {
            if (timer !== null) clearTimeout(timer);
            timer = null;
        },
    };
}

/**
 * Read the email claim from an ID token **without verifying it**.
 *
 * Only ever used to prefill the registration form for a user the server has
 * already told us it does not know. Nothing is authorized on the strength of
 * this value; the server independently verifies the same token's signature,
 * issuer and audience before accepting a registration.
 *
 * @param {string} idToken
 * @returns {string|null}
 */
export function unverifiedEmailFromIdToken(idToken) {
    if (typeof idToken !== 'string') return null;
    const parts = idToken.split('.');
    if (parts.length < 2) return null;
    try {
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '==='.slice((base64.length + 3) % 4);
        // `atob` is global in every supported browser and in Node >= 16, which
        // is what the Jest suite runs on; no polyfill is warranted.
        if (typeof atob !== 'function') return null;
        const { email = null } = JSON.parse(atob(padded)) || {};
        return typeof email === 'string' && email ? email : null;
    } catch (e) {
        return null;
    }
}

/**
 * Whether `error` is the portal refusing the Okta account itself, as it does
 * for a restricted email address. Logging in with that account again fails the
 * same way.
 *
 * @param {Error} error
 * @returns {boolean}
 */
export function isRefusedSignIn(error) {
    return !!error && error.code === 403;
}

/** The browser's localStorage, or null where it is missing or blocked */
function getLocalStorage() {
    try {
        return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch (e) {
        return null;
    }
}

/** The signature part of an ID token, which identifies that one token, or null */
function tokenSignature(idToken) {
    if (typeof idToken !== 'string') return null;
    const parts = idToken.split('.');
    return parts.length === 3 && parts[2] ? parts[2] : null;
}

/**
 * Whether `idToken`'s account was declined: the portal refused it, or its user
 * cancelled registering it. Okta signs that account straight back in on the
 * next login, so logging in with another one has to end Okta's session first
 * (see `switchOktaAccount`). Only the declined token itself matches, so no
 * other login is ever treated as declined.
 *
 * @param {string} idToken
 * @returns {boolean}
 */
export function isOktaSignInDeclined(idToken) {
    const signature = tokenSignature(idToken);
    const storage = getLocalStorage();
    try {
        return !!signature && !!storage && storage.getItem(DECLINED_SIGN_IN_KEY) === signature;
    } catch (e) {
        return false;
    }
}

/**
 * Record that the user cancelled registering `idToken`'s account, which the
 * portal does not know (see `isOktaSignInDeclined`)
 *
 * @param {string} idToken
 * @returns {boolean} Whether it was recorded
 */
export function declineOktaSignIn(idToken) {
    return rememberDeclinedToken(idToken) && isOktaSignInDeclined(idToken);
}

/**
 * Record the ID token whose account was declined, or with null that none was
 *
 * @param {string|null} idToken
 * @returns {boolean} Whether storage accepted the change
 */
function rememberDeclinedToken(idToken) {
    const storage = getLocalStorage();
    if (!storage) return false;
    const signature = tokenSignature(idToken);
    try {
        if (signature) {
            storage.setItem(DECLINED_SIGN_IN_KEY, signature);
        } else {
            storage.removeItem(DECLINED_SIGN_IN_KEY);
        }
        return true;
    } catch (e) {
        logger.error('Could not record whether an Okta login was declined: ' + e.message);
        return false;
    }
}

/**
 * Exchange a verified-by-the-server Okta ID token for a portal session, and
 * record whether the portal refused the account (see `isOktaSignInDeclined`)
 *
 * @param {Object}   args
 * @param {string}   args.idToken       Okta ID token from the SDK.
 * @param {function} [args.fetchImpl]   Injected for tests; defaults to SPC ajax fetch.
 * @param {number}   [args.timeoutMs]
 * @returns {Promise<Object>} The `/session-properties` payload.
 * @throws {PortalSessionError} `code === 401` when the user has no portal account,
 *   `code === 403` when `/login` refused the account.
 */
export async function establishPortalSession(args) {
    try {
        const userInfo = await requestPortalSession(args);
        rememberDeclinedToken(null);
        return userInfo;
    } catch (error) {
        // Each attempt records the portal's latest answer
        rememberDeclinedToken(isRefusedSignIn(error) ? (args || {}).idToken : null);
        throw error;
    }
}

/**
 * Replace the portal cookie with a renewed ID token for the same user.
 *
 * Only the ID token is sent; the refresh token never leaves the browser's
 * Okta storage. The server verifies the new token exactly as for a login, and
 * `/session-properties` must then report the same email as before, so a
 * renewal can never move the portal session to a different account.
 *
 * @param {Object}   args
 * @param {string}   args.idToken        Renewed Okta ID token.
 * @param {string}   args.expectedEmail  The account the session belongs to.
 * @param {function} [args.fetchImpl]
 * @param {number}   [args.timeoutMs]
 * @returns {Promise<Object>} The `/session-properties` payload.
 * @throws {PortalSessionError} `type === 'account-mismatch'` when the server
 *   reports a different user; the caller must then end the session.
 */
export async function refreshPortalSession(args) {
    const { expectedEmail = null } = args || {};
    if (typeof expectedEmail !== 'string' || !expectedEmail) {
        throw new PortalSessionError('No account to renew the portal session for', {
            type: 'account-mismatch',
        });
    }
    return requestPortalSession(args);
}

/** Lower-cased email, or null */
function normalizedEmail(email) {
    return typeof email === 'string' && email ? email.trim().toLowerCase() : null;
}

/**
 * The requests behind `establishPortalSession` and `refreshPortalSession`
 *
 * @param {Object} args See `establishPortalSession`; `expectedEmail`, when
 *   given, must match the user `/session-properties` reports
 * @returns {Promise<Object>} The `/session-properties` payload
 */
async function requestPortalSession(args) {
    const {
        idToken,
        expectedEmail = null,
        fetchImpl = ajax.fetch,
        timeoutMs = LOGIN_TIMEOUT_MS,
    } = args || {};

    if (!idToken) {
        throw new PortalSessionError('No Okta ID token to log in with', {
            type: 'no-token',
        });
    }

    const timeout = timeoutPromise(timeoutMs);
    let loginResponse;
    try {
        loginResponse = await Promise.race([
            fetchImpl('/login', {
                method: 'POST',
                body: JSON.stringify({ id_token: idToken }),
            }),
            timeout.promise,
        ]);
    } finally {
        timeout.cancel();
    }

    const { saved_cookie: savedCookie = false } = loginResponse || {};
    if (!savedCookie) {
        // The server's title says why, e.g. a restricted email address
        throw new PortalSessionError(
            (loginResponse || {}).title || "Couldn't set session in /login",
            { code: (loginResponse || {}).code || null, type: 'login-failed' }
        );
    }

    // Returns 401 for an Okta-authenticated user with no portal account, which
    // is the signal to offer self-registration rather than an error.
    const userInfo = await fetchImpl('/session-properties');
    if (userInfo && (userInfo.code || userInfo.status)) {
        throw new PortalSessionError(
            userInfo.title || 'Could not read session properties',
            { code: userInfo.code || null, type: 'session-properties-failed' }
        );
    }

    const { details: { email = null } = {} } = userInfo || {};
    if (!email) {
        throw new PortalSessionError(
            'Did not receive user details from /session-properties, login failed.',
            { type: 'no-user-details' }
        );
    }
    if (expectedEmail !== null && normalizedEmail(email) !== normalizedEmail(expectedEmail)) {
        // Not saved: the caller ends the session rather than switch accounts
        throw new PortalSessionError('The renewed session belongs to a different account', {
            type: 'account-mismatch',
        });
    }

    JWT.saveUserInfoLocalStorage(userInfo);
    return userInfo;
}

/**
 * Find the profile URL in a `/session-properties` payload, if present.
 * @param {Object} userInfo
 * @returns {string|null}
 */
export function profileUrlFromUserInfo(userInfo) {
    const { user_actions: userActions = [] } = userInfo || {};
    for (let i = 0; i < userActions.length; i++) {
        const action = userActions[i] || {};
        if (action.id === 'profile' && action.href) return action.href;
    }
    return null;
}

/**
 * Drop the portal session: delete the server cookie and the local user info.
 *
 * Deliberately separate from the Okta side of logout so the portal session is
 * always cleared first - if the Okta redirect fails or is blocked, the user is
 * still logged out of the portal.
 *
 * @param {Object}   [args]
 * @param {function} [args.fetchImpl]
 * @returns {Promise<void>}
 */
export async function performPortalLogout(args) {
    const { fetchImpl = ajax.fetch } = args || {};
    const response = await fetchImpl('/logout');
    const { deleted_cookie: deletedCookie = false } = response || {};
    // Remove userInfo from localStorage whether or not the server confirmed,
    // so a network failure cannot leave the UI believing it is logged in.
    JWT.remove();
    if (!deletedCookie) {
        throw new PortalSessionError(
            "Couldn't delete session cookie, check network",
            { type: 'logout-failed' }
        );
    }
}
