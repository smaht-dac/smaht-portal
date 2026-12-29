import React, { useEffect, useState } from 'react';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { permalink } from './announcementUtils';

const DISMISSED_KEY = 'smaht-dismissed-announcement-banner';
const CACHE_KEY = 'smaht-announcement-banner';
const SAVED_KEY = 'smaht-announcement-saved';
const CACHE_TIME = 10 * 60 * 1000;
// The search index can lag behind a save, so answers from this long after one are not reused.
const INDEXING_TIME = 2 * 60 * 1000;
const SAVED_EVENT = 'smaht-announcement-saved';
const CHECKS_AFTER_SAVE = [5, 15, 30, 60].map((seconds) => seconds * 1000);

/** An edited banner gets a new key, so it shows again after being dismissed. */
export function bannerKey(announcement) {
    return `${announcement.uuid || announcement.identifier}:${announcement.last_modified?.date_modified || ''}`;
}

function storage(kind) {
    try {
        return typeof window !== 'undefined' ? window[kind] : null;
    } catch (e) {
        return null; // Storage can be blocked by browser privacy settings.
    }
}

/** Call after saving an announcement: this tab checks the banner shortly, other tabs on their next page. */
export function refreshBannerAfterSave() {
    storage('localStorage')?.setItem(SAVED_KEY, String(Date.now()));
    window.dispatchEvent(new window.Event(SAVED_EVENT));
}

function readCache(sessionKey) {
    try {
        const cached = JSON.parse(storage('sessionStorage')?.getItem(CACHE_KEY));
        const savedAt = Number(storage('localStorage')?.getItem(SAVED_KEY)) || 0;
        const fresh = cached?.sessionKey === sessionKey
            && Date.now() - cached.loadedAt < CACHE_TIME
            && cached.loadedAt > savedAt + INDEXING_TIME;
        return fresh ? cached : null;
    } catch (e) {
        return null; // Ignore a corrupt cache entry.
    }
}

export const AnnouncementBanner = ({ announcement, onDismiss = null }) => {
    const { title, summary, announcement_type = 'info' } = announcement;
    return (
        <div className={`announcement-banner ${announcement_type}`} role="region" aria-label="Site announcement">
            <div className="container-wide announcement-banner-inner">
                {announcement_type === 'warning' ? (
                    <i className="icon icon-fw fas icon-triangle-exclamation d-none d-md-inline-block" aria-hidden="true" />
                ) : null}
                <p className="mb-0">
                    <strong>{title}</strong>
                    {summary ? <span className="ms-2">{summary}</span> : null}
                </p>
                <a href={permalink(announcement)}>Read more</a>
                {onDismiss ? (
                    <button type="button" className="btn-close" aria-label="Dismiss announcement" onClick={onDismiss} />
                ) : null}
            </div>
        </div>
    );
};

/** Loads the newest active banner the visitor may see. */
export const SiteAnnouncementBanner = ({ session, href, onVisibilityChange = null }) => {
    const [announcement, setAnnouncement] = useState(null);
    const [dismissed, setDismissed] = useState(() => storage('localStorage')?.getItem(DISMISSED_KEY) || null);
    const [checks, setChecks] = useState(0);
    const sessionKey = session ? 'user' : 'anonymous';

    const pathname = typeof href === 'string' ? href.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] : '';

    // Checked on every page change, but only requested when there is no fresh answer.
    useEffect(() => {
        const cached = readCache(sessionKey);
        if (cached) {
            setAnnouncement(cached.banner);
            return undefined;
        }
        let cancelled = false;
        ajax.load('/announcement-data/?placement=banner&format=json', (response) => {
            if (cancelled) return;
            const banner = response.banner || null;
            setAnnouncement(banner);
            storage('sessionStorage')?.setItem(CACHE_KEY, JSON.stringify({ sessionKey, banner, loadedAt: Date.now() }));
        }, 'GET', () => {});
        return () => { cancelled = true; };
    }, [sessionKey, pathname, checks]);

    useEffect(() => {
        let timers = [];
        const checkSoon = () => {
            timers.forEach(clearTimeout);
            timers = CHECKS_AFTER_SAVE.map((delay) => setTimeout(() => setChecks((count) => count + 1), delay));
        };
        window.addEventListener(SAVED_EVENT, checkSoon);
        return () => {
            window.removeEventListener(SAVED_EVENT, checkSoon);
            timers.forEach(clearTimeout);
        };
    }, []);

    // Never keep showing one visitor's banner to the next while the new answer loads.
    useEffect(() => () => setAnnouncement(null), [sessionKey]);

    const key = announcement ? bannerKey(announcement) : null;
    const visible = !!announcement && dismissed !== key;
    useEffect(() => { onVisibilityChange?.(visible); }, [visible]);
    if (!visible) return null;
    return (
        <AnnouncementBanner announcement={announcement} onDismiss={() => {
            storage('localStorage')?.setItem(DISMISSED_KEY, key);
            setDismissed(key);
        }} />
    );
};
