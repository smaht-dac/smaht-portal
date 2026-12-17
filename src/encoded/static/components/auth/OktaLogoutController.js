'use strict';

import React from 'react';
import PropTypes from 'prop-types';

import {
    ajax,
    analytics,
    isServerSide,
    navigate,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import {
    OKTA_CONFIG_ENDPOINT,
    OKTA_SWITCH_ACCOUNT_STATE,
    isOktaConfigured,
} from './oktaConfig';
import { clearBrowserOktaTokens, getOktaAuthClient, revokeOktaTokens } from './oktaClient';
import { performPortalLogout } from './oktaSession';
import { markOktaSessionEnded } from './oktaSessionRenewal';

/**
 * Logout for both halves of the session, and the Okta sign-out that lets a
 * declined account switch to another (see `switchOktaAccount`).
 *
 * Replaces `LogoutController` from shared-portal-components, whose module also
 * contains the `auth0-lock` dynamic import - importing it at all would keep
 * that dependency in the bundle.
 */

/**
 * Clear the portal session and then Okta's.
 *
 * The refresh token is always revoked: by Okta's `signOut`, which revokes the
 * refresh token and then the access token before it redirects, or directly
 * when the portal logout failed and there is no redirect. A renewal running
 * in any tab sees the logout start and discards what it obtained.
 *
 * @param {Object} [args]
 * @param {Object} [args.oktaAuth] Okta client, when one is available.
 * @param {function} [args.fetchImpl]
 * @param {string} [args.state] Okta returns it as the `state` query parameter
 *   of its redirect to the homepage.
 * @returns {Promise<{portalLoggedOut: boolean, oktaSignOutStarted: boolean}>}
 *   `oktaSignOutStarted` is true when a redirect to Okta's end-session
 *   endpoint was initiated (in which case this page is going away).
 */
export async function performFullLogout(args) {
    const { oktaAuth = null, fetchImpl, state = null } = args || {};
    markOktaSessionEnded();
    const tokens = oktaAuth ? oktaAuth.tokenManager.getTokensSync() : {};
    clearBrowserOktaTokens(oktaAuth);
    let signOutAttempted = false;
    try {
        await performPortalLogout(fetchImpl ? { fetchImpl } : undefined);

        if (!oktaAuth) {
            return { portalLoggedOut: true, oktaSignOutStarted: false };
        }
        signOutAttempted = true;
        try {
            await oktaAuth.signOut({
                ...tokens,
                ...(state ? { state } : {}),
                clearTokensBeforeRedirect: true,
            });
            return { portalLoggedOut: true, oktaSignOutStarted: true };
        } catch (error) {
            // Local removal still runs below if Okta cannot be reached.
            logger.error(
                'Okta sign-out failed, clearing local tokens: ' + error.message
            );
            return { portalLoggedOut: true, oktaSignOutStarted: false };
        }
    } finally {
        // Includes /logout failure and a click while /okta_config is pending.
        // Retain the portal error (and do not redirect), but never leave tokens
        // that the login controller could use to restore the portal session,
        // nor a refresh token Okta would still honor.
        if (!signOutAttempted) await revokeOktaTokens(oktaAuth, tokens);
        clearBrowserOktaTokens(oktaAuth);
    }
}

/** sessionStorage key holding where a login waiting for Okta's sign-out returns to */
const LOGIN_AFTER_SIGN_OUT_KEY = 'smaht-okta-login-after-sign-out';

/** This tab's sessionStorage, or null where it is missing or blocked */
function getSessionStorage() {
    try {
        return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
    } catch (e) {
        return null;
    }
}

/**
 * Take the login that is waiting for Okta's sign-out to return, if any. It is
 * removed as it is read, so it starts once.
 *
 * @returns {string|null} Where that login returns to
 */
export function takeLoginAfterSignOut() {
    const storage = getSessionStorage();
    if (!storage) return null;
    try {
        const returnTo = storage.getItem(LOGIN_AFTER_SIGN_OUT_KEY);
        storage.removeItem(LOGIN_AFTER_SIGN_OUT_KEY);
        return returnTo || null;
    } catch (e) {
        return null;
    }
}

/** Whether a login is waiting for Okta's sign-out to return, without taking it */
export function hasLoginAfterSignOut() {
    const storage = getSessionStorage();
    try {
        return !!storage && !!storage.getItem(LOGIN_AFTER_SIGN_OUT_KEY);
    } catch (e) {
        return false;
    }
}

/** Whether `href` is Okta's sign-out returning for a waiting login (see `switchOktaAccount`) */
export function isSignOutReturnHref(href) {
    if (!href) return false;
    try {
        // The base only resolves relative hrefs; its host is never compared
        const { searchParams } = new URL(href, 'http://localhost');
        return searchParams.get('state') === OKTA_SWITCH_ACCOUNT_STATE;
    } catch (e) {
        return false;
    }
}

/** Drop a login that was waiting for an Okta sign-out that did not happen */
export function forgetLoginAfterSignOut() {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
        storage.removeItem(LOGIN_AFTER_SIGN_OUT_KEY);
    } catch (e) {
        logger.error('Could not drop the login waiting for Okta sign-out: ' + e.message);
    }
}

/**
 * Sign out of Okta, then log in again, so the user can choose a different
 * account. While its session lasts, Okta signs the same account straight back
 * in. Okta's sign-out returns to the homepage, where
 * `OktaLoginController` starts the waiting login. Its `state` parameter lets
 * the server render that page under `OktaSignOutReturnOverlay`, since the
 * waiting login is in sessionStorage, which only the browser can read.
 *
 * @param {Object} args
 * @param {Object} args.oktaAuth Okta client holding the ID token of the account to sign out
 * @param {string} [args.returnTo] Where the new login returns to
 * @returns {Promise<boolean>} Whether Okta's sign-out started, taking this page away
 */
export async function switchOktaAccount(args) {
    const { oktaAuth = null, returnTo = '/' } = args || {};
    const storage = getSessionStorage();
    try {
        if (storage) storage.setItem(LOGIN_AFTER_SIGN_OUT_KEY, returnTo);
    } catch (e) {
        // Okta's sign-out still helps: the next login reaches its sign-in page
        logger.error('Could not save the login to start after Okta sign-out: ' + e.message);
    }
    let started = false;
    try {
        ({ oktaSignOutStarted: started } = await performFullLogout({
            oktaAuth,
            state: OKTA_SWITCH_ACCOUNT_STATE,
        }));
        return started;
    } finally {
        if (!started) forgetLoginAfterSignOut();
    }
}

export class OktaLogoutController extends React.PureComponent {
    static propTypes = {
        children: PropTypes.element.isRequired,
    };

    constructor(props) {
        super(props);
        this.performLogoutUI = this.performLogoutUI.bind(this);
        this.state = { isLoading: false };
        this.oktaAuth = null;
    }

    componentDidMount() {
        if (isServerSide()) return;
        // Fetched here rather than at logout time so a slow config request
        // cannot delay the click, and so a missing config simply means
        // "portal-only logout" instead of a failed one.
        ajax.promise(OKTA_CONFIG_ENDPOINT)
            .then((rawConfig) => {
                if (!isOktaConfigured(rawConfig)) return;
                this.oktaAuth = getOktaAuthClient(rawConfig);
            })
            .catch((error) => {
                logger.error(
                    'Could not initialize Okta client for logout: ' + error.message
                );
            });
    }

    performLogoutUI(evt = null) {
        if (evt && evt.preventDefault) {
            evt.preventDefault();
            evt.stopPropagation();
        }
        this.setState({ isLoading: true }, () => {
            performFullLogout({ oktaAuth: this.oktaAuth })
                .then(({ oktaSignOutStarted }) => {
                    this.setState({ isLoading: false });
                    analytics.setUserID(null);
                    if (oktaSignOutStarted) {
                        // Okta is navigating this page away; do not also
                        // re-render underneath it.
                        return;
                    }
                    const windowHash =
                        (typeof window !== 'undefined' &&
                            window.location &&
                            window.location.hash) ||
                        '';
                    navigate(windowHash, {
                        inPlace: true,
                        dontScrollToTop: !!windowHash,
                    });
                    if (typeof document !== 'undefined') {
                        // Dummy click to close the account dropdown, as before.
                        document.dispatchEvent(new MouseEvent('click'));
                    }
                })
                .catch((error) => {
                    this.setState({ isLoading: false });
                    logger.error('Logout failed: ' + error.message);
                });
        });
    }

    render() {
        const { children, ...passProps } = this.props;
        const { isLoading } = this.state;
        return React.cloneElement(children, {
            ...passProps,
            isLoading,
            performLogout: this.performLogoutUI,
        });
    }
}

export default OktaLogoutController;
