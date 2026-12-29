import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ajax, JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { Alerts } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/Alerts';
import { AnnouncementCard } from '../HomePage/AnnouncementsSection';
import {
    CATEGORIES, announcementDate, announcementSlug, audienceOf, compareForArchive, isExpired, isScheduled, searchableText,
} from './announcementUtils';

// Loaded when an admin starts editing; the editor pulls in the submission forms.
const AnnouncementEditModal = lazy(() => import('./AnnouncementEditor/AnnouncementEditModal'));

const FILTER_PARAMS = ['q', 'category', 'year'];
// One title, so that each save replaces the previous message.
const SAVED_TITLE = 'Announcement saved';
export const MANAGE_PATH = '/search/?type=Announcement';

function readFilters() {
    if (typeof window === 'undefined') return { q: '', category: '', year: '' };
    const params = new URLSearchParams(window.location.search);
    // A permalink must always reach its card, so it starts unfiltered.
    if (window.location.hash) return { q: '', category: '', year: '' };
    return { q: params.get('q') || '', category: params.get('category') || '', year: params.get('year') || '' };
}

function writeFilters(filters) {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const params = new URLSearchParams(window.location.search);
    FILTER_PARAMS.forEach((key) => (filters[key] ? params.set(key, filters[key]) : params.delete(key)));
    const query = params.toString();
    window.history.replaceState(window.history.state, '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
}

const plural = (count) => `${count} ${count === 1 ? 'announcement' : 'announcements'}`;

/**
 * Pinned first (even when expired), then current, then past announcements grouped by year.
 * Drafts and scheduled ones, which only admins receive, keep their place and are labelled.
 */
function groupAnnouncements(announcements, now) {
    const pinned = [];
    const current = [];
    const past = new Map();
    announcements.forEach((announcement) => {
        if (announcement.pinned === true) {
            pinned.push(announcement);
            return;
        }
        if (!isExpired(announcement, now)) {
            current.push(announcement);
            return;
        }
        const year = announcementDate(announcement)?.slice(0, 4) || 'Undated';
        if (!past.has(year)) past.set(year, []);
        past.get(year).push(announcement);
    });
    const years = [...past.keys()].sort((a, b) => (a === 'Undated') - (b === 'Undated') || b.localeCompare(a));
    return [
        ...(pinned.length ? [{ key: 'pinned', title: 'Pinned', items: pinned }] : []),
        ...(current.length ? [{ key: 'current', title: 'Current', items: current }] : []),
        ...years.map((year) => {return { key: year, title: year === 'Undated' ? 'Earlier' : year, items: past.get(year) };}),
    ];
}

export function AnnouncementsList({ announcements = [], session, loading = false, error = false, now = Date.now(), onUpdated }) {
    const [filters, setFilters] = useState(readFilters);
    const [highlighted, setHighlighted] = useState(null);
    const [copied, setCopied] = useState(null);
    // { announcement }, with null for a new one, while the editor is open.
    const [editing, setEditing] = useState(null);
    // Resolved after mount so the server render and hydration match.
    const [canManage, setCanManage] = useState(false);
    useEffect(() => {
        setCanManage(Boolean(session && JWT.getUserInfo?.()?.details?.groups?.includes('admin')));
    }, [session]);

    const categories = useMemo(() => CATEGORIES.filter((category) => announcements.some((item) => item.category === category)),
        [announcements]);
    const years = useMemo(() => [...new Set(announcements.map((item) => announcementDate(item)?.slice(0, 4)).filter(Boolean))]
        .sort().reverse(), [announcements]);
    const query = filters.q.trim().replace(/\s+/g, ' ').toLowerCase();
    const visible = announcements.filter((item) => (!filters.category || item.category === filters.category)
        && (!filters.year || announcementDate(item)?.startsWith(filters.year))
        && (!query || searchableText(item).includes(query)));
    const groups = groupAnnouncements(visible, now);
    const filtered = Boolean(query || filters.category || filters.year);

    const update = (changes) => {
        const next = { ...filters, ...changes };
        setFilters(next);
        writeFilters(next);
    };

    // Scroll to and briefly mark the card a permalink points at.
    useEffect(() => {
        if (loading || error || typeof window === 'undefined' || !window.location.hash) return undefined;
        const slug = decodeURIComponent(window.location.hash.slice(1));
        const target = document.getElementById(slug);
        if (!target) return undefined;
        target.scrollIntoView?.({ block: 'start' });
        setHighlighted(slug);
        const timer = setTimeout(() => setHighlighted(null), 4000);
        return () => clearTimeout(timer);
    }, [loading, error]);

    const startEditing = (announcement) => {
        Alerts.deQueue({ title: SAVED_TITLE });
        setEditing({ announcement });
    };

    const finishEditing = (item) => {
        setEditing(null);
        if (!item) {
            Alerts.queue({
                title: SAVED_TITLE,
                message: 'The list could not be refreshed. Reload the page to see the change.',
                style: 'warning',
            });
            return;
        }
        let message = `“${item.title}” is published.`;
        if (item.status === 'draft') message = `“${item.title}” is a draft, hidden from visitors.`;
        else if (isScheduled(item)) message = `“${item.title}” will be visible to visitors from ${item.publish_at}.`;
        else if (audienceOf(item.status) === 'network') message = `“${item.title}” is visible to network members only.`;
        Alerts.queue({ title: SAVED_TITLE, message, style: 'success' });
        onUpdated?.(item);
    };

    const copyLink = (announcement) => {
        const slug = announcementSlug(announcement);
        const url = `${window.location.origin}${window.location.pathname}#${slug}`;
        const done = () => {
            setCopied(slug);
            setTimeout(() => setCopied((value) => (value === slug ? null : value)), 2000);
        };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, () => {});
        window.history?.replaceState?.(window.history.state, '', `#${slug}`);
    };

    return (
        <div className="announcements-archive">
            <div className="announcements-toolbar" role="search">
                <div className="announcements-search">
                    <label htmlFor="announcement-search" className="visually-hidden">Search announcements</label>
                    <input id="announcement-search" type="search" className="form-control"
                        placeholder="Search announcements" value={filters.q}
                        disabled={loading || error} onChange={(event) => update({ q: event.target.value })} />
                </div>
                <label className="announcements-filter">
                    <span className="visually-hidden">Category</span>
                    <select className="form-select" value={filters.category} disabled={loading || error}
                        onChange={(event) => update({ category: event.target.value })}>
                        <option value="">All categories</option>
                        {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                    </select>
                </label>
                <label className="announcements-filter">
                    <span className="visually-hidden">Year</span>
                    <select className="form-select" value={filters.year} disabled={loading || error}
                        onChange={(event) => update({ year: event.target.value })}>
                        <option value="">All years</option>
                        {years.map((year) => <option key={year} value={year}>{year}</option>)}
                    </select>
                </label>
                {filtered ? (
                    <button type="button" className="btn btn-link announcements-clear"
                        onClick={() => update({ q: '', category: '', year: '' })}>
                        Clear filters
                    </button>
                ) : null}
                {canManage ? (
                    <div className="announcements-manage">
                        <a href={MANAGE_PATH} title="Manage announcements" aria-label="Manage announcements">Manage</a>
                        <button type="button" className="btn btn-primary" title="New announcement" aria-label="New announcement"
                            disabled={loading || error} onClick={() => startEditing(null)}>New
                        </button>
                    </div>
                ) : null}
            </div>
            <p className="announcements-count" aria-live="polite">
                {!loading && !error && filtered ? `${plural(visible.length)} of ${announcements.length}` : null}
            </p>
            {loading ? (
                <p role="status">Loading announcements...</p>
            ) : error ? (
                <p role="alert">Unable to load announcements. Please reload this page.</p>
            ) : !announcements.length ? (
                <p>No announcements have been published yet.</p>
            ) : !visible.length ? (
                <p>No announcements match these filters.</p>
            ) : groups.map((group) => (
                <section key={group.key} className={`announcement-group${['pinned', 'current'].includes(group.key) ? ' current' : ''}`} aria-labelledby={`announcement-group-${group.key}`}>
                    <h2 id={`announcement-group-${group.key}`} className="announcement-group-title">{group.title}</h2>
                    <div className="announcement-group-items">
                        {group.items.map((announcement) => {
                            const slug = announcementSlug(announcement);
                            return (
                                <AnnouncementCard key={announcement.uuid || announcement.identifier}
                                    announcement={announcement} session={session}
                                    highlighted={highlighted === slug}
                                    onCopyLink={copyLink} linkCopied={copied === slug}
                                    onEdit={canManage ? startEditing : null} />
                            );
                        })}
                    </div>
                </section>
            ))}
            {editing ? (
                <Suspense fallback={null}>
                    <AnnouncementEditModal announcement={editing.announcement} session={session}
                        onSaved={finishEditing} onClose={() => setEditing(null)} />
                </Suspense>
            ) : null}
        </div>
    );
}

export default function Announcements({ session }) {
    const [result, setResult] = useState(null);
    useEffect(() => {
        let cancelled = false;
        setResult(null);
        ajax.load('/announcement-data/?format=json', (response) => {
            if (!cancelled) setResult({ session, announcements: response.announcements || [] });
        }, 'GET', () => {
            if (!cancelled) setResult({ session, error: true });
        });
        return () => { cancelled = true; };
    }, [session]);
    // Matches /announcement-data/, which lists drafts and scheduled items for admins.
    const replaceItem = (item) => setResult((previous) => {return {
        ...previous,
        announcements: [
            ...(previous.announcements || []).filter(({ uuid }) => uuid !== item.uuid),
            item,
        ].sort(compareForArchive),
    };});
    const current = result?.session === session ? result : null;
    return (
        <AnnouncementsList session={session} announcements={current?.announcements}
            loading={!current} error={current?.error} onUpdated={replaceItem} />
    );
}
