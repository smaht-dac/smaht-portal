'use strict';

import React from 'react';
import PropTypes from 'prop-types';

import { OKTA_LOGIN_START_FAILED_EVENT } from './oktaConfig';
import { hasLoginAfterSignOut, isSignOutReturnHref } from './OktaLogoutController';

/**
 * Full-page card for the portal's own steps of an Okta login, styled like the
 * portal's Okta sign-in page so leaving Okta and coming back reads as one
 * interface. It never asks for credentials: only Okta's own pages do.
 */
export function OktaSignInCard({ id = null, children }) {
    return (
        <div className="okta-sign-in-overlay" id={id}>
            <div className="okta-sign-in-card">
                <img
                    className="okta-sign-in-logo"
                    src="/static/img/SMaHT_Vertical-Logo-Solo_FV.png"
                    alt="SMaHT"
                />
                <h2 className="okta-sign-in-title">Sign in to the SMaHT Data Portal</h2>
                {children}
            </div>
        </div>
    );
}
OktaSignInCard.propTypes = {
    id: PropTypes.string,
    children: PropTypes.node,
};

/** Spinner and message for a sign-in card that is waiting on Okta or the portal */
export function OktaSignInProgress({ message }) {
    return (
        <div className="okta-sign-in-progress" role="status">
            <i className="icon icon-circle-notch icon-spin fas icon-2x" />
            <p>{message}</p>
        </div>
    );
}
OktaSignInProgress.propTypes = {
    message: PropTypes.string.isRequired,
};

/**
 * Covers the homepage when Okta's sign-out returns there for a waiting login
 * (see `switchOktaAccount`), until `OktaLoginController` sends the browser on
 * to Okta. The server renders it from Okta's `state` parameter, so the
 * homepage never shows in between.
 */
export class OktaSignOutReturnOverlay extends React.PureComponent {
    static propTypes = {
        href: PropTypes.string,
    };

    constructor(props) {
        super(props);
        this.hide = this.hide.bind(this);
        this.onPageShow = this.onPageShow.bind(this);
        this.state = { isShown: isSignOutReturnHref(props.href) };
    }

    componentDidMount() {
        const { isShown } = this.state;
        if (!isShown) return;
        // A reload or a bookmark keeps the parameter with no login waiting
        if (!hasLoginAfterSignOut()) {
            this.hide();
            return;
        }
        window.addEventListener(OKTA_LOGIN_START_FAILED_EVENT, this.hide);
        window.addEventListener('pageshow', this.onPageShow);
    }

    componentWillUnmount() {
        window.removeEventListener(OKTA_LOGIN_START_FAILED_EVENT, this.hide);
        window.removeEventListener('pageshow', this.onPageShow);
    }

    /** Coming back from Okta restores this page from the back/forward cache, overlay and all */
    onPageShow(event) {
        if (event.persisted) this.hide();
    }

    hide() {
        this.setState({ isShown: false });
    }

    render() {
        const { isShown } = this.state;
        if (!isShown) return null;
        return (
            <OktaSignInCard id="okta-sign-out-return">
                <OktaSignInProgress message="Signing you in…" />
            </OktaSignInCard>
        );
    }
}
