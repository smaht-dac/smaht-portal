'use strict';

import { OktaAuth } from '@okta/okta-auth-js';
import {
    isServerSide,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import {
    buildOktaAuthConfig,
    OktaConfigError,
    OKTA_CONFIG_ENDPOINT,
} from './oktaConfig';

/**
 * Single owner of the `OktaAuth` instance.
 *
 * The client is created lazily and only in the browser: it reads
 * `window.location`, uses WebCrypto for PKCE, and persists tokens, none of
 * which is meaningful during server-side rendering.
 *
 * It is a module singleton because both the navigation login control and the
 * `/okta/callback` page must share one instance - the PKCE verifier and the
 * `state`/`nonce` written when login starts have to be read back by the same
 * client when the redirect returns.
 *
 * Construction does NOT start background SDK services. OktaCallbackSecurity
 * owns their lifetime on the callback page; normal portal navigation uses the
 * explicit token APIs without renewal. Logout/restore must therefore handle
 * token removal themselves rather than depending on tokenManager.start().
 */
let cachedClient = null;
let cachedConfigKey = null;

function configKey(config) {
    return [config.issuer, config.clientId, config.redirectUri].join('|');
}

/**
 * Build an `OktaAuth` from an already-validated config object.
 * Exported for tests; prefer `getOktaAuthClient`.
 *
 * @param {Object} config Output of `buildOktaAuthConfig`.
 * @param {Function} [OktaAuthImpl] Injected for tests.
 * @returns {OktaAuth}
 */
export function createOktaAuthClient(config, OktaAuthImpl) {
    const Impl = OktaAuthImpl || OktaAuth;
    if (typeof Impl !== 'function') {
        throw new OktaConfigError(
            'The Okta SDK is not available in this environment; cannot construct a client'
        );
    }
    return new Impl(config);
}

/**
 * Get (or lazily build) the shared client for the given `/okta_config` payload.
 *
 * @param {Object} rawConfig Response from `/okta_config`.
 * @param {Object} [options]
 * @param {string} [options.origin]
 * @param {Function} [options.OktaAuthImpl]
 * @throws {OktaConfigError} on server-side use or invalid configuration.
 * @returns {OktaAuth}
 */
export function getOktaAuthClient(rawConfig, options) {
    const { origin, OktaAuthImpl } = options || {};
    if (isServerSide()) {
        throw new OktaConfigError(
            'The Okta client cannot be constructed during server-side rendering'
        );
    }
    const resolvedOrigin =
        origin ||
        (typeof window !== 'undefined' && window.location
            ? window.location.origin
            : '');
    const config = buildOktaAuthConfig(rawConfig, { origin: resolvedOrigin });
    const key = configKey(config);
    if (cachedClient && cachedConfigKey === key) {
        return cachedClient;
    }
    cachedClient = createOktaAuthClient(config, OktaAuthImpl);
    cachedConfigKey = key;
    return cachedClient;
}

/**
 * Remove local credentials even before /okta_config has returned. The key is
 * the SDK default used by buildOktaAuthConfig; clear its fallback stores too.
 * Never clear unrelated application storage.
 */
export function clearBrowserOktaTokens(client = null) {
    const clients = new Set([client, cachedClient]);
    clients.forEach((auth) => {
        if (!auth) return;
        try {
            auth.tokenManager.clear();
        } catch (error) {
            logger.error(
                'Could not clear Okta token manager: ' + error.message
            );
        }
    });
    if (typeof window === 'undefined') return;
    ['localStorage', 'sessionStorage'].forEach((storage) => {
        try {
            window[storage].removeItem('okta-token-storage');
        } catch (error) {
            logger.error(
                'Could not clear Okta token storage: ' + error.message
            );
        }
    });
    if (typeof document !== 'undefined') {
        document.cookie =
            'okta-token-storage=; Path=/; Max-Age=0; SameSite=Lax';
    }
}

/** How long one Okta revocation request may take before logout moves on */
export const REVOKE_TIMEOUT_MS = 10000;

function withTimeout(promise, ms, message) {
    let timer = null;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Revoke `tokens`' refresh token, then its access token, at Okta. Best effort:
 * a failure is logged (never the token) and the next token is still tried, so
 * callers must already have removed the tokens from browser storage. ID tokens
 * cannot be revoked; the portal cookie holding one is deleted by `/logout`.
 *
 * @param {Object|null} oktaAuth
 * @param {Object} tokens A `tokenManager.getTokensSync()` snapshot.
 * @returns {Promise<void>}
 */
export async function revokeOktaTokens(oktaAuth, tokens) {
    if (!oktaAuth) return;
    const { refreshToken = null, accessToken = null } = tokens || {};
    // In this order, as the SDK's signOut does: the refresh token matters most
    await revokeOne(oktaAuth, 'revokeRefreshToken', refreshToken, 'refresh token');
    await revokeOne(oktaAuth, 'revokeAccessToken', accessToken, 'access token');
}

async function revokeOne(oktaAuth, method, token, kind) {
    if (!token) return;
    try {
        await withTimeout(
            oktaAuth[method](token),
            REVOKE_TIMEOUT_MS,
            'Timed out revoking the Okta ' + kind
        );
    } catch (error) {
        logger.error('Could not revoke the Okta ' + kind + ': ' + error.message);
    }
}

/** Discard the memoized client. Exported for tests. */
export function resetOktaAuthClient() {
    cachedClient = null;
    cachedConfigKey = null;
}

export { OKTA_CONFIG_ENDPOINT };
