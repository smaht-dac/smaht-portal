'use strict';

/**
 * Renewal of the portal session from an Okta refresh token, bounded by an
 * inactivity limit and, optionally, an absolute lifetime. No React.
 *
 * The portal session is the httpOnly `jwtToken` cookie holding an Okta ID
 * token, which the server stops accepting when the token expires. Renewal
 * swaps a refresh token for a new ID token and POSTs only that ID token to
 * `/login` (see `refreshPortalSession`); the refresh token never leaves the
 * browser's Okta storage.
 *
 * The rules, all enforced by `evaluateOktaSession`:
 *
 * - No inactivity policy from `/okta_config` means no renewal and no
 *   inactivity enforcement: the session ends when its ID token expires, as it
 *   did before renewal existed. No refresh token (the Okta app lacks the
 *   Refresh Token grant, or the scopes lack `offline_access`) also means no
 *   renewal.
 * - Inactivity is measured from the last trusted user input in any tab
 *   (`recordUserActivity`). Timers, network requests, page loads and session
 *   restoration never count as activity.
 * - A renewal is never made that would issue a cookie outliving the
 *   inactivity deadline or the absolute deadline, so even with every tab
 *   closed the cookie stops working by the deadline.
 * - Renewal happens once across tabs (a Web Lock), re-checks everything inside
 *   the lock, and is abandoned, with the new tokens revoked, if a logout
 *   happened meanwhile or the new token is for a different account.
 *
 * The SDK's own renewal is disabled (`autoRenew: false` in `oktaConfig.js`):
 * it does not know about inactivity, and without a refresh token it would
 * re-authenticate through a hidden iframe.
 */

import { logger } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import { clearBrowserOktaTokens, revokeOktaTokens } from './oktaClient';
import { performPortalLogout, refreshPortalSession } from './oktaSession';

/** localStorage key holding the time (ms) of the last trusted user input in any tab */
export const LAST_ACTIVITY_KEY = 'smaht-okta-last-activity';

/** localStorage key holding the time (ms) a logout or session end last started, in any tab */
export const SESSION_ENDED_KEY = 'smaht-okta-session-ended';

/** Web Lock that keeps two tabs from spending the same refresh token */
export const RENEWAL_LOCK_NAME = 'smaht-okta-session-renewal';

/** Renew when the ID token has less than this left */
export const RENEW_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

/** Trusted input events that count as user activity */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];

/** At most one activity write per tab per this interval; an older record only makes the limit stricter */
export const ACTIVITY_WRITE_INTERVAL_MS = 15000;

/** The browser's localStorage, or null where it is missing or blocked */
function getLocalStorage() {
    try {
        return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch (e) {
        return null;
    }
}

function readTime(key) {
    const storage = getLocalStorage();
    if (!storage) return null;
    try {
        const value = Number(storage.getItem(key));
        return Number.isFinite(value) && value > 0 ? value : null;
    } catch (e) {
        return null;
    }
}

function writeTime(key, value) {
    const storage = getLocalStorage();
    if (!storage) return false;
    try {
        storage.setItem(key, String(value));
        return true;
    } catch (e) {
        logger.error('Could not record Okta session state: ' + e.message);
        return false;
    }
}

/** @returns {number|null} The last trusted user input in any tab, in ms */
export function readLastActivity() {
    return readTime(LAST_ACTIVITY_KEY);
}

/**
 * Record user activity at `now`, never moving the record backwards.
 * Call only for trusted user input or a completed interactive sign-in.
 *
 * @param {number} [now]
 */
export function recordUserActivity(now = Date.now()) {
    const previous = readLastActivity();
    if (previous !== null && previous >= now) return;
    writeTime(LAST_ACTIVITY_KEY, now);
}

/**
 * Note that a logout or session end is starting. A renewal that began before
 * this sees it and abandons its result, in this tab or any other.
 *
 * @param {number} [now]
 */
export function markOktaSessionEnded(now = Date.now()) {
    writeTime(SESSION_ENDED_KEY, now);
}

/** Whether a logout or session end started at or after `startedAt` (ms) */
export function sessionEndedSince(startedAt) {
    const endedAt = readTime(SESSION_ENDED_KEY);
    return endedAt !== null && endedAt >= startedAt;
}

function normalizedEmail(email) {
    return typeof email === 'string' && email ? email.trim().toLowerCase() : null;
}

function claimsOf(token) {
    return (token && token.claims) || {};
}

/**
 * The deadlines that bound a session, in ms.
 *
 * @param {Object} policy From `parseSessionPolicy`.
 * @param {Object} idToken Okta ID token object, if any.
 * @param {number|null} lastActivity
 * @returns {{idle: (number|null), absolute: (number|null), absoluteUnknown: boolean}}
 */
export function sessionDeadlines(policy, idToken, lastActivity) {
    const { idleTimeoutMs = null, maxLifetimeMs = null } = policy || {};
    const idle = idleTimeoutMs && lastActivity !== null ? lastActivity + idleTimeoutMs : null;
    let absolute = null;
    let absoluteUnknown = false;
    if (maxLifetimeMs && idToken) {
        const { auth_time: authTime } = claimsOf(idToken);
        if (typeof authTime === 'number' && Number.isFinite(authTime)) {
            absolute = authTime * 1000 + maxLifetimeMs;
        } else {
            absoluteUnknown = true;
        }
    }
    return { idle, absolute, absoluteUnknown };
}

/**
 * Decide what the session needs now. Pure: no storage, network or clock.
 *
 * @param {Object} args
 * @param {Object} args.policy From `parseSessionPolicy`.
 * @param {Object} args.tokens `tokenManager.getTokensSync()`.
 * @param {number} args.now
 * @param {number|null} args.lastActivity
 * @param {string|null} [args.portalEmail] The portal session's user. Renewal
 *   is only for the account the portal session belongs to.
 * @param {boolean} [args.restoring] True when there is no portal session yet
 *   and renewal would create one (page load after the ID token expired).
 * @returns {{action: string, reason: (string|undefined)}} `action` is one of
 *   `disabled` (no policy), `end-idle`, `end-absolute`, `renew`, or `keep`
 *   (nothing to do now; `reason` says why).
 */
export function evaluateOktaSession(args) {
    const {
        policy,
        tokens = {},
        now,
        lastActivity = null,
        portalEmail = null,
        restoring = false,
    } = args || {};
    if (!policy || !policy.idleTimeoutMs) return { action: 'disabled' };
    if (lastActivity === null) {
        // Activity cannot be shown, so the session is not extended
        return { action: 'keep', reason: 'no-activity-record' };
    }
    const { idToken = null, refreshToken = null } = tokens || {};
    const { idle, absolute, absoluteUnknown } = sessionDeadlines(policy, idToken, lastActivity);
    if (now >= idle) return { action: 'end-idle' };
    if (absolute !== null && now >= absolute) return { action: 'end-absolute' };
    if (!idToken || idToken.pendingRemove) return { action: 'keep', reason: 'no-okta-session' };
    if (!refreshToken || refreshToken.pendingRemove) return { action: 'keep', reason: 'no-refresh-token' };
    if (absoluteUnknown) return { action: 'keep', reason: 'no-auth-time' };
    const tokenEmail = normalizedEmail(claimsOf(idToken).email);
    if (!tokenEmail || (!restoring && tokenEmail !== normalizedEmail(portalEmail))) {
        // e.g. an administrator impersonating another user: that session is not this token's
        return { action: 'keep', reason: 'not-this-account' };
    }
    if (typeof idToken.expiresAt !== 'number' || idToken.expiresAt * 1000 - now > RENEW_BEFORE_EXPIRY_MS) {
        return { action: 'keep', reason: 'not-due' };
    }
    const { exp, iat } = claimsOf(idToken);
    const lifetimeMs = (exp - iat) * 1000;
    if (!Number.isFinite(lifetimeMs) || lifetimeMs <= 0) {
        return { action: 'keep', reason: 'unknown-lifetime' };
    }
    if (now + lifetimeMs > idle) return { action: 'keep', reason: 'would-outlive-idle' };
    if (absolute !== null && now + lifetimeMs > absolute) {
        return { action: 'keep', reason: 'would-outlive-absolute' };
    }
    return { action: 'renew' };
}

function sameAccount(previous, next) {
    const a = claimsOf(previous);
    const b = claimsOf(next);
    return (
        !!a.sub &&
        a.sub === b.sub &&
        a.iss === b.iss &&
        !!normalizedEmail(a.email) &&
        normalizedEmail(a.email) === normalizedEmail(b.email)
    );
}

/** Drop undefined entries so they do not replace stored tokens */
function definedTokens(tokens) {
    const result = {};
    Object.keys(tokens || {}).forEach((key) => {
        if (tokens[key]) result[key] = tokens[key];
    });
    return result;
}

/**
 * Undo a renewal whose result must not be used: revoke the new tokens and
 * take them back out of storage. The SDK stores a rotated refresh token
 * itself, possibly after a logout already cleared storage. Tokens from any
 * other login are left alone.
 */
async function abandonRenewal(oktaAuth, renewed) {
    const { idToken = null, refreshToken = null } = renewed || {};
    const stored = oktaAuth.tokenManager.getTokensSync();
    if (idToken && stored.idToken && stored.idToken.idToken === idToken.idToken) {
        clearBrowserOktaTokens(oktaAuth);
    } else if (refreshToken && stored.refreshToken &&
        stored.refreshToken.refreshToken === refreshToken.refreshToken) {
        oktaAuth.tokenManager.removeRefreshToken();
    }
    await revokeOktaTokens(oktaAuth, renewed);
}

function describe(error) {
    // Okta errors carry a code and summary; neither includes a token
    return (error && (error.errorCode || error.name)) + ': ' + (error && (error.errorSummary || error.message));
}

/**
 * Renew while holding the cross-tab lock. Everything is re-read here because
 * another tab may have renewed, logged out, or moved activity meanwhile.
 */
async function renewWhileLocked(args) {
    const { oktaAuth, policy, portalEmail = null, restoring = false, fetchImpl } = args;
    const startedAt = Date.now();
    const tokens = oktaAuth.tokenManager.getTokensSync();
    const decision = evaluateOktaSession({
        policy,
        tokens,
        now: startedAt,
        lastActivity: readLastActivity(),
        portalEmail,
        restoring,
    });
    if (decision.action !== 'renew') {
        return { status: decision.action, reason: decision.reason };
    }
    const previous = tokens.idToken;

    let renewed;
    try {
        // Called directly rather than through tokenManager.renew/token.renewTokens,
        // which fall back to a hidden iframe when there is no refresh token
        renewed = await oktaAuth.token.renewTokensWithRefresh({}, tokens.refreshToken);
    } catch (error) {
        // On invalid_grant the SDK has already removed the refresh token, so
        // the session simply ends when its ID token expires
        logger.error('Okta session renewal failed: ' + describe(error));
        return {
            status: error && error.errorCode === 'invalid_grant' ? 'refresh-rejected' : 'failed',
        };
    }

    if (sessionEndedSince(startedAt)) {
        await abandonRenewal(oktaAuth, renewed);
        return { status: 'aborted' };
    }
    const next = renewed && renewed.idToken;
    if (!next || !sameAccount(previous, next)) {
        await abandonRenewal(oktaAuth, renewed);
        return { status: 'account-mismatch' };
    }
    oktaAuth.tokenManager.setTokens({ ...definedTokens(tokens), ...definedTokens(renewed) });

    try {
        await refreshPortalSession({
            idToken: next.idToken,
            expectedEmail: claimsOf(previous).email,
            ...(fetchImpl ? { fetchImpl } : {}),
        });
    } catch (error) {
        if (error && error.type === 'account-mismatch') {
            return { status: 'account-mismatch' };
        }
        logger.error('Could not renew the portal session: ' + (error && error.message));
        return { status: 'portal-failed' };
    }

    if (sessionEndedSince(startedAt)) {
        // A logout finished while the cookie was replaced: take the cookie back
        await abandonRenewal(oktaAuth, renewed);
        try {
            await performPortalLogout(fetchImpl ? { fetchImpl } : undefined);
        } catch (error) {
            logger.error('Could not end the portal session after a logout race: ' + error.message);
        }
        return { status: 'aborted' };
    }
    return { status: 'renewed' };
}

/** The Web Locks API, or null where the browser lacks it */
function getLocks() {
    try {
        return typeof navigator !== 'undefined' && navigator.locks &&
            typeof navigator.locks.request === 'function'
            ? navigator.locks
            : null;
    } catch (e) {
        return null;
    }
}

let renewalInFlight = null;

/**
 * Renew the Okta tokens and the portal cookie if the policy allows it now.
 * One renewal at a time per tab, and one at a time across tabs. Without the
 * Web Locks API, renewal is not attempted: two tabs spending one rotating
 * refresh token could make Okta revoke it.
 *
 * @param {Object} args
 * @param {Object} args.oktaAuth
 * @param {Object} args.policy From `parseSessionPolicy`.
 * @param {string|null} [args.portalEmail]
 * @param {boolean} [args.restoring]
 * @param {function} [args.fetchImpl]
 * @returns {Promise<{status: string, reason: (string|undefined)}>} `status`
 *   is `renewed`, an `evaluateOktaSession` action, `no-lock`, `failed`,
 *   `refresh-rejected`, `aborted`, `account-mismatch` or `portal-failed`.
 */
export function renewOktaSession(args) {
    if (renewalInFlight) return renewalInFlight;
    const locks = getLocks();
    if (!locks) return Promise.resolve({ status: 'no-lock' });
    renewalInFlight = locks
        .request(RENEWAL_LOCK_NAME, () => renewWhileLocked(args))
        .finally(() => {
            renewalInFlight = null;
        });
    return renewalInFlight;
}

/**
 * Discard the browser's Okta tokens and revoke them at Okta, leaving the
 * portal session alone. For tokens that will not be used again.
 *
 * @param {Object|null} oktaAuth
 * @returns {Promise<void>}
 */
export async function discardOktaTokens(oktaAuth) {
    if (!oktaAuth) return;
    const tokens = oktaAuth.tokenManager.getTokensSync();
    clearBrowserOktaTokens(oktaAuth);
    await revokeOktaTokens(oktaAuth, tokens);
}

/**
 * End the session without leaving the page, for inactivity, the absolute
 * limit, or an account mismatch: delete the portal cookie, then revoke the
 * refresh and access tokens. Okta's own sign-on session is left to the Okta
 * session policy; an explicit logout (`performFullLogout`) also ends that.
 *
 * @param {Object} args
 * @param {Object|null} args.oktaAuth
 * @param {function} [args.fetchImpl]
 * @returns {Promise<void>}
 */
export async function endOktaSession(args) {
    const { oktaAuth = null, fetchImpl } = args || {};
    markOktaSessionEnded();
    const tokens = oktaAuth ? oktaAuth.tokenManager.getTokensSync() : {};
    clearBrowserOktaTokens(oktaAuth);
    try {
        await performPortalLogout(fetchImpl ? { fetchImpl } : undefined);
    } catch (error) {
        logger.error('Could not end the portal session: ' + error.message);
    } finally {
        await revokeOktaTokens(oktaAuth, tokens);
    }
}

/** Forget the in-flight renewal. Exported for tests. */
export function resetOktaSessionRenewal() {
    renewalInFlight = null;
}
