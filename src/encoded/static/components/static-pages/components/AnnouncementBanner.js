import React, { useEffect, useState } from 'react';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { ARCHIVE_PATH, permalink } from './announcementUtils';

const DISMISSED_KEY = 'smaht-dismissed-announcement-banner';
const CACHE_KEY = 'smaht-announcement-banner';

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

export const AnnouncementBanner = ({ announcement, onDismiss = null }) => {
    const { title, summary, announcement_type = 'info' } = announcement;
    return (
        <div className={`announcement-banner ${announcement_type}`} role="region" aria-label="Site announcement">
            <div className="container-wide announcement-banner-inner">
                <p className="mb-0">
                    <strong>{title}</strong>
                    {summary ? <span className="ms-2">{summary}</span> : null}
                    <a href={permalink(announcement)} className="ms-2">Read more</a>
                </p>
                {onDismiss ? (
                    <button type="button" className="btn-close" aria-label="Dismiss announcement" onClick={onDismiss} />
                ) : null}
            </div>
        </div>
    );
};

/** Loads the newest active banner the visitor may see; hidden on the archive itself. */
export const SiteAnnouncementBanner = ({ session, href }) => {
    const [announcement, setAnnouncement] = useState(null);
    const [dismissed, setDismissed] = useState(() => storage('localStorage')?.getItem(DISMISSED_KEY) || null);
    const sessionKey = session ? 'user' : 'anonymous';

    useEffect(() => {
        let cancelled = false;
        const cache = storage('sessionStorage');
        const cached = cache?.getItem(CACHE_KEY);
        if (cached) {
            try {
                const parsed = JSON.parse(cached);
                if (parsed.sessionKey === sessionKey) {
                    setAnnouncement(parsed.banner);
                    return undefined;
                }
            } catch (e) { /* ignore a corrupt cache entry */ }
        }
        setAnnouncement(null);
        ajax.load('/announcement-data/?placement=banner&format=json', (response) => {
            if (cancelled) return;
            setAnnouncement(response.banner || null);
            cache?.setItem(CACHE_KEY, JSON.stringify({ sessionKey, banner: response.banner || null }));
        }, 'GET', () => {});
        return () => { cancelled = true; };
    }, [sessionKey]);

    const pathname = typeof href === 'string' ? href.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] : '';
    if (!announcement || pathname.startsWith(ARCHIVE_PATH)) return null;
    const key = bannerKey(announcement);
    if (dismissed === key) return null;
    return (
        <AnnouncementBanner announcement={announcement} onDismiss={() => {
            storage('localStorage')?.setItem(DISMISSED_KEY, key);
            setDismissed(key);
        }} />
    );
};
