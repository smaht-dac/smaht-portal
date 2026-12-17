'use strict';

import React, { useEffect } from 'react';
import PropTypes from 'prop-types';
import { Security, LoginCallback } from '@okta/okta-react';

import {
    JWT,
    ajax,
    isServerSide,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import {
    OKTA_CALLBACK_FAILED_EVENT,
    OKTA_CONFIG_ENDPOINT,
    isOktaConfigured,
} from './oktaConfig';
import { getOktaAuthClient } from './oktaClient';
import { establishPortalSession, isRefusedSignIn } from './oktaSession';
import { switchOktaAccount } from './OktaLogoutController';
import { OktaSignInCard, OktaSignInProgress } from './OktaSignInCard';

/** Same link as the navbar's Helpdesk button, with a subject and a body for the user to fill in */
const HELPDESK_MAILTO =
    'mailto:smhelp@hms-dbmi.atlassian.net?subject=Helpdesk%20Inquiry%20from%20data.smaht.org&body=Name%3A%0D%0AContact%20Information%20(so%20we%20can%20get%20back%20to%20you!)%3A%0D%0A%0D%0AQuestions%2FComments%3A%0D%0A%0D%0A';

/**
 * Page rendered at `/okta/callback`, the Okta redirect URI.
 *
 * Everything security-sensitive about the callback - matching the `state`
 * parameter, replaying the PKCE `code_verifier`, checking the ID token's
 * `nonce` - is done by the Okta SDK inside `LoginCallback`/`handleLoginRedirect`.
 * This component's own job is the portal-specific part: swap the resulting ID
 * token for a portal session and send the user back where they started. When
 * the portal refuses the account, it offers to sign that account out of Okta
 * and log in with another (see `switchAccount`).
 *
 * The server view for this route (`encoded.okta.okta_login_callback_view`)
 * deliberately ignores the query string; the authorization code is never seen
 * by the server, which is what keeps this a public-client PKCE flow.
 */

/** Shown while the SDK completes the exchange and `/login` is in flight. */
function CallbackPending({ message = 'Signing you in…' }) {
    return (
        <OktaSignInCard id="okta-login-callback">
            <OktaSignInProgress message={message} />
        </OktaSignInCard>
    );
}
CallbackPending.propTypes = { message: PropTypes.string };

/**
 * Shown when the callback cannot be completed, whether the failure came from
 * the SDK (as `LoginCallback`'s `errorComponent`) or from the portal session
 */
export function CallbackError({ error, onSwitchAccount = null, switchStatus = null }) {
    useEffect(() => {
        // The navbar login button shows a login in progress on this page until told otherwise
        window.dispatchEvent(new Event(OKTA_CALLBACK_FAILED_EVENT));
    }, []);
    // Only text is shown: other objects stringify as "[object ...]"
    const message =
        (typeof error === 'string' && error) ||
        (error && (error.message || error.errorSummary)) ||
        'An unknown error occurred.';
    // A failed switch has already cleared the tokens it needs, so it is not offered again
    const switchFailed = switchStatus === 'failed';
    const canSwitchAccount = !!onSwitchAccount && !switchFailed;
    const isSwitching = switchStatus === 'pending';
    return (
        <OktaSignInCard id="okta-login-callback-error">
            <div className="okta-sign-in-callout is-error" role="alert">
                <strong className="okta-sign-in-callout-heading">
                    <i className="icon icon-exclamation-circle fas" aria-hidden="true" />
                    Login failed
                </strong>
                <p>{message}</p>
                {/* The portal refused the account, e.g. a restricted email address */}
                {isRefusedSignIn(error) ? (
                    <p>
                        If you have any questions, please contact the{' '}
                        <a href={HELPDESK_MAILTO}>SMaHT&nbsp;Helpdesk</a>.
                    </p>
                ) : null}
            </div>
            {canSwitchAccount ? (
                <button
                    type="button"
                    className="okta-sign-in-button"
                    onClick={onSwitchAccount}
                    disabled={isSwitching}>
                    {isSwitching ? 'Signing out of Okta…' : 'Log in with a different account'}
                </button>
            ) : (
                <p>
                    {switchFailed ? 'Could not sign out of Okta. ' : null}
                    <a href="/">Return to the homepage</a> and try logging in again.
                </p>
            )}
        </OktaSignInCard>
    );
}
CallbackError.propTypes = {
    error: PropTypes.object,
    /** Signs the account out of Okta and logs in again, offered when the portal refused the account */
    onSwitchAccount: PropTypes.func,
    /** `pending` while signing out, `failed` if Okta could not be reached */
    switchStatus: PropTypes.oneOf(['pending', 'failed']),
};

/**
 * Send the browser to `uri`, defaulting to the homepage.
 *
 * A full document load (rather than an in-app navigation) is deliberate: the
 * portal session is an httpOnly cookie the server reads while rendering, so the
 * destination page must be fetched with it in place.
 */
function goTo(uri) {
    const target = uri || '/';
    if (typeof window !== 'undefined' && window.location) {
        window.location.replace(target);
    }
}

/**
 * The callback owns SDK services: Security starts them, and this boundary stops
 * them when the callback leaves (or a portal-session error replaces it). Navigation
 * controllers only use the client/token APIs; they never start renewal services
 * or rely on service startup to remove credentials left over from logout.
 */
export class OktaCallbackSecurity extends React.PureComponent {
    static propTypes = {
        oktaAuth: PropTypes.object.isRequired,
    };

    componentWillUnmount() {
        const { oktaAuth } = this.props;
        return oktaAuth.stop().catch((error) => {
            logger.error('Could not stop Okta callback services: ' + error.message);
        });
    }

    render() {
        return <Security {...this.props} />;
    }
}

export default class OktaLoginCallbackView extends React.PureComponent {
    static propTypes = {
        /** Portal context for this route; unused, present for content_views parity. */
        context: PropTypes.object,
    };

    constructor(props) {
        super(props);
        this.restoreOriginalUri = this.restoreOriginalUri.bind(this);
        this.switchAccount = this.switchAccount.bind(this);
        this.state = {
            oktaAuth: null,
            hasLoginRedirect: false,
            error: null,
            switchStatus: null,
        };
        this.configRequest = null;
        this.isUnmounted = false;
    }

    componentDidMount() {
        if (isServerSide()) return;
        this.isUnmounted = false;
        // React's StrictMode mounts twice in development. A second request would
        // check the URL after the SDK removed Okta's response from it, and leave.
        if (this.configRequest) return;
        this.configRequest = ajax.promise(OKTA_CONFIG_ENDPOINT)
            .then((rawConfig) => {
                if (!isOktaConfigured(rawConfig)) {
                    throw new Error(
                        'Okta is not configured for this environment, so this' +
                            ' callback cannot be completed.'
                    );
                }
                return this.onClientReady(getOktaAuthClient(rawConfig));
            })
            .catch((error) => {
                logger.error('Okta callback could not start: ' + error.message);
                this.setState({ error });
            });
    }

    componentWillUnmount() {
        this.isUnmounted = true;
    }

    /**
     * Finish the login with `oktaAuth`, through the SDK when the URL carries
     * Okta's response. The SDK removes that response from the URL once it uses
     * it, so a reload of this page arrives with nothing for `LoginCallback` to
     * finish, and it would show its spinner forever.
     *
     * @param {Object} oktaAuth
     * @returns {Promise<void>}
     */
    onClientReady(oktaAuth) {
        // A page that has left must not navigate the one that replaced it
        if (this.isUnmounted) return Promise.resolve();
        const hasLoginRedirect = oktaAuth.isLoginRedirect();
        this.setState({ oktaAuth, hasLoginRedirect });
        return hasLoginRedirect ? Promise.resolve() : this.resumeWithoutRedirect(oktaAuth);
    }

    /**
     * Handle a visit with no Okta response in the URL, such as a reload of the
     * error message. If Okta signed someone in and the portal has no session,
     * retry the portal half: a refusal shows again, with its button for
     * switching accounts, and an error that has since cleared completes the
     * login. Otherwise there is nothing to finish here.
     *
     * @param {Object} oktaAuth
     * @returns {Promise<void>}
     */
    resumeWithoutRedirect(oktaAuth) {
        const { idToken: storedToken } = oktaAuth.tokenManager.getTokensSync();
        const isUsable =
            storedToken &&
            !storedToken.pendingRemove &&
            !oktaAuth.tokenManager.hasExpired(storedToken);
        if (!isUsable || JWT.getUserInfo()) {
            goTo('/');
            return Promise.resolve();
        }
        return this.restoreOriginalUri(oktaAuth, '/');
    }

    /**
     * Called by the SDK once the code exchange has succeeded and tokens are stored.
     *
     * @param {Object} oktaAuth
     * @param {string} originalUri Where the user was when they clicked login.
     */
    async restoreOriginalUri(oktaAuth, originalUri) {
        const idToken = oktaAuth.getIdToken();
        try {
            await establishPortalSession({ idToken });
        } catch (error) {
            if (error.code === 401) {
                // Okta knows this person, the portal does not. Continue to the
                // intended page: the login controller mounted there detects the
                // same condition and offers self-registration.
                goTo(originalUri);
                return;
            }
            logger.error(
                'Could not establish a portal session after Okta login: ' +
                    error.message
            );
            this.setState({ error });
            return;
        }
        goTo(originalUri);
    }

    /**
     * Sign the refused account out of Okta, then log in again, as the navbar's
     * login button does (see `switchOktaAccount`). Until Okta's session ends,
     * Okta signs the same account straight back in.
     *
     * @returns {Promise<void>}
     */
    switchAccount() {
        const { oktaAuth } = this.state;
        this.setState({ switchStatus: 'pending' });
        return switchOktaAccount({ oktaAuth, returnTo: '/' })
            .catch((error) => {
                logger.error('Could not sign out after a refused login: ' + error.message);
                return false;
            })
            .then((started) => {
                // Once started, Okta navigates this page away
                if (!started) this.setState({ switchStatus: 'failed' });
            });
    }

    render() {
        const { oktaAuth, hasLoginRedirect, error, switchStatus } = this.state;
        if (error) {
            // Other failures can be retried with the same account
            const canSwitchAccount = !!oktaAuth && isRefusedSignIn(error);
            return (
                <CallbackError
                    error={error}
                    onSwitchAccount={canSwitchAccount ? this.switchAccount : null}
                    switchStatus={switchStatus}
                />
            );
        }
        if (!oktaAuth) {
            // Also the server-rendered output: the SDK is browser-only, so the
            // page ships as a spinner and completes after hydration.
            return <CallbackPending message="Preparing sign-in…" />;
        }
        if (!hasLoginRedirect) {
            // resumeWithoutRedirect is retrying the portal session or leaving
            return <CallbackPending />;
        }
        return (
            <OktaCallbackSecurity oktaAuth={oktaAuth} restoreOriginalUri={this.restoreOriginalUri}>
                <LoginCallback
                    errorComponent={CallbackError}
                    loadingElement={<CallbackPending />}
                />
            </OktaCallbackSecurity>
        );
    }
}
