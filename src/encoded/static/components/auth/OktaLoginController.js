'use strict';

import React from 'react';
import PropTypes from 'prop-types';

import { Alerts } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts';
import {
    JWT,
    ajax,
    analytics,
    isServerSide,
    navigate,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import {
    OKTA_CALLBACK_FAILED_EVENT,
    OKTA_CALLBACK_PATH,
    OKTA_CONFIG_ENDPOINT,
    OKTA_LOGIN_START_FAILED_EVENT,
    OktaConfigError,
    isOktaConfigured,
} from './oktaConfig';
import { getOktaAuthClient } from './oktaClient';
import {
    declineOktaSignIn,
    establishPortalSession,
    isOktaSignInDeclined,
    isRefusedSignIn,
    profileUrlFromUserInfo,
    unverifiedEmailFromIdToken,
} from './oktaSession';
import {
    forgetLoginAfterSignOut,
    hasLoginAfterSignOut,
    switchOktaAccount,
    takeLoginAfterSignOut,
} from './OktaLogoutController';
import { HELPDESK_MAILTO } from '../util/helpdesk';

/** Shown when a login fails for a reason the portal has no better message for */
export const LOGIN_FAILED_ALERT = {
    title: 'Login Failed',
    message: 'Something went wrong while logging you in. Please try logging in again.',
    style: 'danger',
    navigateDisappearThreshold: 1,
};

/** Shown when login cannot start because its settings failed to load */
export const LOGIN_UNAVAILABLE_ALERT = {
    title: 'Login Unavailable',
    message: 'Login could not be started. Please reload the page and try again.',
    style: 'danger',
    navigateDisappearThreshold: 1,
};

/**
 * Re-render the current view now that a session cookie exists, preserving any
 * hash without scrolling to it (matching the previous Auth0 flow).
 */
function reloadCurrentView() {
    const windowHash =
        (typeof window !== 'undefined' && window.location && window.location.hash) ||
        '';
    navigate(windowHash, { inPlace: true, dontScrollToTop: !!windowHash });
}

/** Tell `OktaSignOutReturnOverlay` that the login it covers for will not start */
function reportLoginStartFailed() {
    window.dispatchEvent(new Event(OKTA_LOGIN_START_FAILED_EVENT));
}

/** Whether `href` is the Okta redirect page, where `OktaLoginCallbackView` finishes a login */
function isOktaCallbackHref(href) {
    if (!href) return false;
    try {
        // The base only resolves relative hrefs; its host is never compared
        return new URL(href, 'http://localhost').pathname === OKTA_CALLBACK_PATH;
    } catch (e) {
        return false;
    }
}

/**
 * Owns the browser side of Okta login for the navigation bar.
 *
 * Replaces `LoginController` from shared-portal-components, which was built
 * around the `auth0-lock` modal widget. The child-prop contract is kept
 * (`showLock`, `isLoading`, `unverifiedUserEmail`, `isLoginLibraryLoaded`,
 * `onRegistrationComplete`, `onRegistrationCancel`) so `LoginNavItem` and the
 * guest homepage login box keep working as before.
 *
 * Login is a redirect, not a modal: `showLock` sends the browser to Okta and
 * the response lands on `/okta/callback`, handled by `OktaLoginCallbackView`.
 * When Okta holds an account the portal refused, or one its user declined to
 * register, `showLock` signs it out of Okta first, since Okta would sign it
 * straight back in. Okta's sign-out returns to the homepage, where this
 * component starts the login that waited for it.
 *
 * This component additionally restores the portal session on page load when
 * the Okta tokens are still valid but the portal cookie is not, and surfaces
 * the self-registration modal for an Okta user with no portal account.
 */
export class OktaLoginController extends React.PureComponent {
    static propTypes = {
        updateAppSessionState: PropTypes.func.isRequired,
        children: PropTypes.node.isRequired,
        session: PropTypes.bool,
        href: PropTypes.string,
        onLogin: PropTypes.func,
    };

    constructor(props) {
        super(props);
        this.showLock = this.showLock.bind(this);
        this.onRegistrationComplete = this.onRegistrationComplete.bind(this);
        this.onRegistrationCancel = this.onRegistrationCancel.bind(this);
        this.onPageShow = this.onPageShow.bind(this);
        this.onCallbackFailed = this.onCallbackFailed.bind(this);
        this.state = {
            /** Whether the Okta SDK client has been built and login can start. */
            isLoginLibraryLoaded: false,
            /**
             * True while a login / session-establishment request is in flight.
             * Starts true on the callback page, which is finishing a login itself.
             */
            isLoading: isOktaCallbackHref(props.href),
            /** Set when Okta authenticated someone with no portal account. */
            unverifiedUserEmail: null,
            /** Developer-facing configuration failure, if any. */
            configError: null,
            /** Set when the Okta settings failed to load for another reason, e.g. a server error */
            configLoadFailed: false,
        };
        this.oktaAuth = null;
        this.didAttemptRestore = false;
        /** True once `showLock` starts the Okta redirect, until it is abandoned or fails */
        this.isRedirectingToOkta = false;
        /** True while `switchAccount` signs a declined account out of Okta */
        this.isSwitchingAccount = false;
    }

    componentDidMount() {
        if (isServerSide()) return;
        window.addEventListener('pageshow', this.onPageShow);
        window.addEventListener(
            OKTA_CALLBACK_FAILED_EVENT,
            this.onCallbackFailed
        );
        ajax.promise(OKTA_CONFIG_ENDPOINT)
            .then((rawConfig) => {
                // An error reply is a failed request, not a missing configuration
                if (rawConfig && rawConfig.code) {
                    throw new Error(
                        OKTA_CONFIG_ENDPOINT + ' failed with HTTP ' + rawConfig.code
                    );
                }
                if (!isOktaConfigured(rawConfig)) {
                    throw new OktaConfigError(
                        'Okta is not configured for this environment (' +
                            OKTA_CONFIG_ENDPOINT +
                            ' returned no issuer/clientId)'
                    );
                }
                this.oktaAuth = getOktaAuthClient(rawConfig);
                this.setState({ isLoginLibraryLoaded: true }, () => {
                    this.onClientReady();
                });
            })
            .catch((error) => {
                // SPC's ajax rejects with the XMLHttpRequest itself for a reply that is not JSON
                const reason =
                    (error && error.message) ||
                    (error && error.status ? 'HTTP ' + error.status : 'no reply');
                logger.error('Could not initialize Okta login: ' + reason);
                if (error instanceof OktaConfigError) {
                    // Leave login disabled and say why, rather than presenting a
                    // button that builds a broken client when clicked.
                    this.setState({ configError: reason, isLoginLibraryLoaded: false });
                } else {
                    // Likely temporary, so Login stays clickable and explains
                    this.setState({ configLoadFailed: true, isLoginLibraryLoaded: false });
                    // A login waiting for Okta's sign-out cannot start either
                    if (hasLoginAfterSignOut()) Alerts.queue(LOGIN_UNAVAILABLE_ALERT);
                }
                reportLoginStartFailed();
            });
    }

    componentDidUpdate(prevProps) {
        const { href } = this.props;
        // Leaving for Okta was abandoned for another portal page, e.g. a
        // Back swipe before Okta's page loaded
        if (this.isRedirectingToOkta && prevProps.href !== href) {
            this.clearAbandonedRedirect();
        }
    }

    componentWillUnmount() {
        if (isServerSide()) return;
        window.removeEventListener('pageshow', this.onPageShow);
        window.removeEventListener(
            OKTA_CALLBACK_FAILED_EVENT,
            this.onCallbackFailed
        );
    }

    /**
     * Clear the login spinner when the user comes back from Okta without
     * signing in (e.g. the browser's Back button). Browsers restore such a page
     * from the back/forward cache with its last state intact, so `isLoading`
     * from `showLock` would otherwise stay set with nothing left to reset it.
     */
    onPageShow(event) {
        if (!event.persisted || !this.isRedirectingToOkta) return;
        this.clearAbandonedRedirect();
    }

    /** Undo what `showLock` started for a redirect that never reached Okta */
    clearAbandonedRedirect() {
        this.isRedirectingToOkta = false;
        this.isSwitchingAccount = false;
        forgetLoginAfterSignOut();
        this.setState({ isLoading: false });
    }

    /**
     * Start the login that waited for Okta's sign-out (see `switchOktaAccount`),
     * or else restore the portal session
     */
    onClientReady() {
        const returnTo = takeLoginAfterSignOut();
        if (returnTo) {
            this.startLogin(returnTo);
            return;
        }
        this.restorePortalSession();
    }

    /** The callback page could not finish its login, so let the user start another */
    onCallbackFailed() {
        this.setState({ isLoading: false });
    }

    /**
     * Re-establish the portal session from Okta tokens held in the browser.
     *
     * Runs once per mount. It matters after a reload whose portal cookie has
     * expired or been dropped while the Okta session is still good, and it is
     * also what detects an Okta-authenticated user who has no portal account.
     */
    restorePortalSession() {
        const { session, href, updateAppSessionState } = this.props;
        if (this.didAttemptRestore || session || !this.oktaAuth) return;
        // The callback page establishes the session itself; a second attempt
        // here would race it and could clear the in-progress spinner early
        if (isOktaCallbackHref(href)) return;
        this.didAttemptRestore = true;

        // Read the token object, not getIdToken()'s bare string: older pages
        // and other tabs can leave a pendingRemove credential after logout.
        // Restoration must be safe even before any SDK services have started.
        const { idToken: storedToken } = this.oktaAuth.tokenManager.getTokensSync();
        if (storedToken && (
            storedToken.pendingRemove || this.oktaAuth.tokenManager.hasExpired(storedToken)
        )) {
            this.clearOktaTokens();
            return;
        }
        const idToken = storedToken && storedToken.idToken;
        if (!idToken) return; // Not logged in to Okta; nothing to restore.
        if (JWT.getUserInfo()) return; // Portal already believes it has a session.
        // The portal refused this account, or its user declined to register it.
        // Its tokens stay, since switching to another account needs them to end
        // Okta's session.
        if (isOktaSignInDeclined(idToken)) return;

        this.setState({ isLoading: true }, () => {
            establishPortalSession({ idToken })
                .then(() => {
                    this.setState({ isLoading: false });
                    updateAppSessionState();
                    reloadCurrentView();
                })
                .catch((error) => {
                    this.setState({ isLoading: false });
                    if (error.code === 401 && !this.oktaAuth.tokenManager.hasExpired(storedToken)) {
                        // Authenticated with Okta but unknown to the portal:
                        // offer self-registration, as the Auth0 flow did.
                        this.beginRegistration(idToken);
                        return;
                    }
                    if (isRefusedSignIn(error)) {
                        // Tokens kept, as above, for switching to another
                        // account. The server's title says why it was refused.
                        Alerts.queue({
                            ...LOGIN_FAILED_ALERT,
                            message: (
                                <React.Fragment>
                                    {error.message || LOGIN_FAILED_ALERT.message} If you
                                    have any questions, please contact the{' '}
                                    <a href={HELPDESK_MAILTO}>SMaHT Helpdesk</a>.
                                </React.Fragment>
                            ),
                        });
                        return;
                    }
                    // A restore that fails must not leave a half state, so the
                    // Okta tokens go and the user stays logged out. That also
                    // keeps the alert from repeating on later pages.
                    logger.error(
                        'Could not restore portal session from Okta tokens: ' +
                            error.message
                    );
                    this.clearOktaTokens();
                    Alerts.queue(LOGIN_FAILED_ALERT);
                });
        });
    }

    /** Show the registration modal for `idToken`'s (unverified) email. */
    beginRegistration(idToken) {
        const unverifiedUserEmail = unverifiedEmailFromIdToken(idToken);
        if (!unverifiedUserEmail) {
            logger.error('Okta ID token carried no email claim; cannot register');
            Alerts.queue(Alerts.LoginFailed);
            this.clearOktaTokens();
            return;
        }
        // Bound in closures rather than held in state so the token is not
        // parked on the component for the life of the modal.
        this.onRegistrationCompleteBoundWithToken = this.onRegistrationComplete.bind(
            this,
            idToken
        );
        this.onRegistrationCancelBoundWithToken = this.onRegistrationCancel.bind(
            this,
            idToken
        );
        this.setState({ unverifiedUserEmail });
    }

    clearOktaTokens() {
        if (!this.oktaAuth) return;
        try {
            this.oktaAuth.tokenManager.clear();
        } catch (e) {
            logger.error('Could not clear Okta tokens: ' + e.message);
        }
    }

    /** Log in, returning the user to the page they are on */
    showLock() {
        const { href } = this.props;
        const { configError, configLoadFailed } = this.state;
        if (configError) {
            Alerts.queue({
                title: 'Login Unavailable',
                message:
                    'Login is not available because Okta is not configured for this deployment.',
                style: 'danger',
            });
            return;
        }
        if (!this.oktaAuth) {
            // Still loading needs no message; a failed load needs a reload
            if (configLoadFailed) Alerts.queue(LOGIN_UNAVAILABLE_ALERT);
            return;
        }
        // A second click would find the tokens already cleared and log in
        // directly, racing the sign-out and getting the same account back
        if (this.isSwitchingAccount) return;

        const currentHref =
            href ||
            (typeof window !== 'undefined' && window.location
                ? window.location.href
                : '/');
        // Never the callback page itself (e.g. retrying from its error
        // message): its authorization code is spent and would fail again
        const returnTo = isOktaCallbackHref(currentHref) ? '/' : currentHref;
        if (this.holdsDeclinedSignIn()) {
            // Okta would sign the declined account straight back in
            this.switchAccount(returnTo);
            return;
        }
        this.startLogin(returnTo);
    }

    /** Start an Okta Authorization Code + PKCE redirect login that returns to `returnTo` */
    startLogin(returnTo) {
        // Remember where the user was so the callback can send them back.
        // The SDK stores this alongside the PKCE/state/nonce transaction.
        try {
            this.oktaAuth.setOriginalUri(returnTo);
        } catch (e) {
            logger.error('Could not record the original URI: ' + e.message);
        }

        this.isRedirectingToOkta = true;
        this.setState({ isLoading: true }, () => {
            this.oktaAuth.signInWithRedirect().catch((error) => {
                this.isRedirectingToOkta = false;
                this.setState({ isLoading: false });
                logger.error('Okta redirect login failed: ' + error.message);
                reportLoginStartFailed();
                Alerts.queue(Alerts.LoginFailed);
            });
        });
    }

    /**
     * Whether Okta holds a declined account (see `isOktaSignInDeclined`), and
     * the browser still has its ID token to end Okta's session with. An expired
     * token falls back to a plain login: page loads drop expired tokens, and
     * Okta's handling of one after its own session has ended is untested.
     */
    holdsDeclinedSignIn() {
        const { idToken } = this.oktaAuth.tokenManager.getTokensSync();
        return (
            !!idToken &&
            !idToken.pendingRemove &&
            !this.oktaAuth.tokenManager.hasExpired(idToken) &&
            isOktaSignInDeclined(idToken.idToken)
        );
    }

    /** Sign the declined account out of Okta, then log in again, returning to `returnTo` */
    switchAccount(returnTo) {
        this.isRedirectingToOkta = true;
        this.isSwitchingAccount = true;
        this.setState({ isLoading: true }, () => {
            switchOktaAccount({ oktaAuth: this.oktaAuth, returnTo })
                .catch((error) => {
                    logger.error('Could not sign out of Okta to switch accounts: ' + error.message);
                    return false;
                })
                .then((started) => {
                    // Once started, Okta navigates this page away
                    if (started) return;
                    this.isRedirectingToOkta = false;
                    this.isSwitchingAccount = false;
                    this.setState({ isLoading: false });
                    Alerts.queue(Alerts.LoginFailed);
                });
        });
    }

    /** Called by the registration form once `/create-unauthorized-user` succeeded. */
    onRegistrationComplete(idToken) {
        const { updateAppSessionState, onLogin = null } = this.props;
        const { unverifiedUserEmail } = this.state;
        delete this.onRegistrationCompleteBoundWithToken;
        delete this.onRegistrationCancelBoundWithToken;

        this.setState({ isLoading: true }, () => {
            establishPortalSession({ idToken })
                .then((userInfo) => {
                    const userDetails = JWT.getUserDetails() || {};
                    const {
                        uuid: userUUID,
                        first_name: firstName,
                        last_name: lastName,
                    } = userDetails;
                    const userFullName =
                        firstName && lastName
                            ? firstName + ' ' + lastName
                            : firstName || lastName || null;
                    Alerts.queue({
                        title: 'Registered & Logged In',
                        message: (
                            <ul className="mb-0">
                                <li>
                                    You are now logged in as{' '}
                                    <span className="text-500">
                                        {userFullName
                                            ? userFullName +
                                              ' (' +
                                              unverifiedUserEmail +
                                              ')'
                                            : unverifiedUserEmail}
                                    </span>
                                    .
                                </li>
                                <li>
                                    Please visit{' '}
                                    <b>
                                        <a href={'/users/' + userUUID + '/'}>
                                            your profile
                                        </a>
                                    </b>{' '}
                                    to edit your account settings or information.
                                </li>
                            </ul>
                        ),
                        style: 'success',
                        navigateDisappearThreshold: 2,
                    });
                    this.setState({ isLoading: false, unverifiedUserEmail: null });
                    updateAppSessionState();
                    if (typeof onLogin === 'function') onLogin(userInfo);
                    this.trackLogin(userInfo);
                    reloadCurrentView();
                })
                .catch((error) => {
                    logger.error('Registration login failed: ' + error.message);
                    this.setState({ isLoading: false, unverifiedUserEmail: null });
                    JWT.remove();
                    analytics.setUserID(null);
                    this.clearOktaTokens();
                    Alerts.queue(Alerts.LoginFailed);
                });
        });
    }

    /**
     * Called when the user closes the registration form for `idToken`'s account.
     * Okta keeps that account signed in, so its tokens stay for the next login
     * to end Okta's session with, and page loads stop offering registration.
     *
     * @param {string} idToken
     */
    onRegistrationCancel(idToken) {
        delete this.onRegistrationCompleteBoundWithToken;
        delete this.onRegistrationCancelBoundWithToken;
        JWT.remove();
        if (!declineOktaSignIn(idToken)) {
            // Without the record, page loads would offer registration again
            this.clearOktaTokens();
        }
        this.setState({ unverifiedUserEmail: null });
    }

    /** Segment public vs. internal audience in analytics, as the Auth0 flow did. */
    trackLogin(userInfo) {
        const profileURL = profileUrlFromUserInfo(userInfo);
        if (!profileURL) return;
        ajax.load(
            profileURL,
            function (profile) {
                const { uuid: userId, groups = null } = profile;
                analytics.setUserID(userId);
                analytics.event(
                    'login',
                    'UILogin',
                    'Authenticated ClientSide',
                    null,
                    {
                        user_uuid: userId,
                        user_groups: groups && JSON.stringify(groups.slice().sort()),
                    }
                );
            },
            'GET',
            function () {
                logger.error('Request to profile URL failed.');
            }
        );
    }

    render() {
        const { children, ...passProps } = this.props;
        const {
            isLoading,
            isLoginLibraryLoaded,
            unverifiedUserEmail,
            configError,
        } = this.state;
        const childProps = {
            ...passProps,
            isLoading,
            unverifiedUserEmail,
            isLoginLibraryLoaded,
            oktaConfigError: configError,
            showLock: this.showLock,
        };
        if (unverifiedUserEmail) {
            childProps.onRegistrationComplete = this.onRegistrationCompleteBoundWithToken;
            childProps.onRegistrationCancel = this.onRegistrationCancelBoundWithToken;
        }
        return React.Children.map(children, function (child) {
            if (!React.isValidElement(child) || typeof child.type === 'string') {
                return child;
            }
            return React.cloneElement(child, childProps);
        });
    }
}

export default OktaLoginController;
