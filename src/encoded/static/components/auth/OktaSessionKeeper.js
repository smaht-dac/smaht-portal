'use strict';

import React from 'react';
import PropTypes from 'prop-types';

import { Alerts } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts';
import {
    JWT,
    ajax,
    isServerSide,
    logger,
} from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

import { OKTA_CONFIG_ENDPOINT, isOktaConfigured, parseSessionPolicy } from './oktaConfig';
import { getOktaAuthClient } from './oktaClient';
import {
    ACTIVITY_EVENTS,
    ACTIVITY_WRITE_INTERVAL_MS,
    SESSION_ENDED_KEY,
    endOktaSession,
    evaluateOktaSession,
    readLastActivity,
    recordUserActivity,
    renewOktaSession,
} from './oktaSessionRenewal';

/** How often the session is checked; renewal starts 5 minutes before expiry, so this only needs to be well under that */
export const SESSION_CHECK_INTERVAL_MS = 30000;

/** Renewal results after which this session must end at once */
const ENDING_RESULTS = {
    'end-idle': 'end-idle',
    'end-absolute': 'end-absolute',
    'account-mismatch': 'account-mismatch',
};

function hoursText(ms) {
    const hours = ms / 3600000;
    return Number.isInteger(hours) ? hours + (hours === 1 ? ' hour' : ' hours') : Math.round(ms / 60000) + ' minutes';
}

/**
 * Keeps a logged-in portal session within its Okta session policy while any
 * portal page is open (see `oktaSessionRenewal.js`): it records trusted user
 * input, renews the ID token and portal cookie shortly before they expire, and
 * ends the session at the inactivity or absolute limit. Renders nothing.
 *
 * Inert when `/okta_config` publishes no inactivity policy, which leaves the
 * session ending when its ID token expires, as before renewal existed.
 */
export class OktaSessionKeeper extends React.PureComponent {
    static propTypes = {
        updateAppSessionState: PropTypes.func.isRequired,
    };

    constructor(props) {
        super(props);
        this.onActivity = this.onActivity.bind(this);
        this.onStorage = this.onStorage.bind(this);
        this.tick = this.tick.bind(this);
        this.oktaAuth = null;
        this.policy = null;
        this.timer = null;
        this.lastActivityWrite = 0;
        this.isEnding = false;
        this.isUnmounted = false;
        this.isListening = false;
    }

    componentDidMount() {
        if (isServerSide()) return;
        this.isUnmounted = false;
        ajax.promise(OKTA_CONFIG_ENDPOINT)
            .then((rawConfig) => {
                if (this.isUnmounted || !isOktaConfigured(rawConfig)) return;
                const policy = parseSessionPolicy(rawConfig);
                if (!policy.idleTimeoutMs) return;
                this.policy = policy;
                this.oktaAuth = getOktaAuthClient(rawConfig);
                this.startListening();
            })
            .catch((error) => {
                logger.error('Could not start Okta session renewal: ' + error.message);
            });
    }

    componentWillUnmount() {
        this.isUnmounted = true;
        this.stopListening();
    }

    startListening() {
        this.isListening = true;
        ACTIVITY_EVENTS.forEach((name) => {
            window.addEventListener(name, this.onActivity, { capture: true, passive: true });
        });
        window.addEventListener('storage', this.onStorage);
        // A sleeping computer or a throttled background tab delays timers, so
        // check again whenever the page may have woken up
        window.addEventListener('focus', this.tick);
        window.addEventListener('online', this.tick);
        document.addEventListener('visibilitychange', this.tick);
        this.timer = setInterval(this.tick, SESSION_CHECK_INTERVAL_MS);
        this.tick();
    }

    stopListening() {
        if (!this.isListening) return;
        this.isListening = false;
        ACTIVITY_EVENTS.forEach((name) => {
            window.removeEventListener(name, this.onActivity, { capture: true, passive: true });
        });
        window.removeEventListener('storage', this.onStorage);
        window.removeEventListener('focus', this.tick);
        window.removeEventListener('online', this.tick);
        document.removeEventListener('visibilitychange', this.tick);
        clearInterval(this.timer);
        this.timer = null;
    }

    /** Trusted user input: counts as activity unless the idle limit has already passed */
    onActivity(event) {
        if (!event || event.isTrusted !== true || this.isEnding) return;
        const now = Date.now();
        if (now - this.lastActivityWrite < ACTIVITY_WRITE_INTERVAL_MS) return;
        const lastActivity = readLastActivity();
        if (lastActivity !== null && now >= lastActivity + this.policy.idleTimeoutMs) {
            // Input after the deadline cannot revive the session
            this.tick();
            return;
        }
        this.lastActivityWrite = now;
        recordUserActivity(now);
    }

    /**
     * Another tab logged out or ended the session: show it here too. The
     * marker is written before that tab removes the shared `user_info`, so the
     * removal is what lets `updateAppSessionState` see the session gone.
     */
    onStorage(event) {
        if (!event) return;
        const userInfoRemoved = event.key === 'user_info' && event.newValue === null;
        if (event.key !== SESSION_ENDED_KEY && !userInfoRemoved) return;
        const { updateAppSessionState } = this.props;
        updateAppSessionState();
    }

    portalEmail() {
        const { email = null } = JWT.getUserDetails() || {};
        return email;
    }

    /**
     * @returns {Promise<void>}
     */
    tick() {
        if (this.isEnding || this.isUnmounted || !this.oktaAuth) return Promise.resolve();
        const decision = evaluateOktaSession({
            policy: this.policy,
            tokens: this.oktaAuth.tokenManager.getTokensSync(),
            now: Date.now(),
            lastActivity: readLastActivity(),
            portalEmail: this.portalEmail(),
        });
        if (ENDING_RESULTS[decision.action]) return this.endSession(decision.action);
        if (decision.action !== 'renew') return Promise.resolve();
        return renewOktaSession({
            oktaAuth: this.oktaAuth,
            policy: this.policy,
            portalEmail: this.portalEmail(),
        }).then(({ status }) => {
            if (ENDING_RESULTS[status]) return this.endSession(status);
            return null;
        });
    }

    endSession(reason) {
        if (this.isEnding) return Promise.resolve();
        this.isEnding = true;
        this.stopListening();
        return endOktaSession({ oktaAuth: this.oktaAuth }).then(() => {
            let message = 'Your session ended. Please log in again.';
            if (reason === 'end-idle') {
                message = 'You were logged out after ' + hoursText(this.policy.idleTimeoutMs) +
                    ' without activity. Please log in again.';
            } else if (reason === 'end-absolute') {
                message = 'Your session reached its maximum length. Please log in again.';
            }
            Alerts.queue({ title: 'Logged out', message, style: 'warning' });
            const { updateAppSessionState } = this.props;
            updateAppSessionState();
        });
    }

    render() {
        return null;
    }
}

export default OktaSessionKeeper;
