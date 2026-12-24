import React, { useEffect, useMemo, useState } from 'react';
import { ajax, JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { AnnouncementCard } from '../HomePage/AnnouncementsSection';
import {
    CATEGORIES, announcementDate, announcementSlug, isExpired, searchableText,
} from './announcementUtils';

const FILTER_PARAMS = ['q', 'category', 'year'];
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

/** Current (not expired) first, then past announcements grouped by year. */
function groupAnnouncements(announcements, now) {
    const current = [];
    const past = new Map();
    announcements.forEach((announcement) => {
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
        ...(current.length ? [{ key: 'current', title: 'Current', items: current }] : []),
        ...years.map((year) => {return { key: year, title: year === 'Undated' ? 'Earlier' : year, items: past.get(year) };}),
    ];
}

export function AnnouncementsList({ announcements = [], session, loading = false, error = false, now = Date.now() }) {
    const [filters, setFilters] = useState(readFilters);
    const [highlighted, setHighlighted] = useState(null);
    const [copied, setCopied] = useState(null);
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
    }, [loading, error, announcements]);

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
        <div className="announcements-archive card">
            <div className="card-body">
                <div className="announcements-toolbar" role="search">
                    <div className="announcements-search">
                        <label htmlFor="announcement-search" className="visually-hidden">Search announcements</label>
                        <input id="announcement-search" type="search" className="form-control"
                            placeholder="Search announcements" value={filters.q}
                            disabled={loading || error} onChange={(event) => update({ q: event.target.value })} />
                    </div>
                    <label className="announcements-filter">
                        <span>Category</span>
                        <select className="form-select" value={filters.category} disabled={loading || error}
                            onChange={(event) => update({ category: event.target.value })}>
                            <option value="">All categories</option>
                            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                        </select>
                    </label>
                    <label className="announcements-filter">
                        <span>Year</span>
                        <select className="form-select" value={filters.year} disabled={loading || error}
                            onChange={(event) => update({ year: event.target.value })}>
                            <option value="">All years</option>
                            {years.map((year) => <option key={year} value={year}>{year}</option>)}
                        </select>
                    </label>
                    {canManage ? (
                        <a href={MANAGE_PATH} className="btn btn-outline-primary announcements-manage">Manage announcements</a>
                    ) : null}
                    {filtered ? (
                        <button type="button" className="btn btn-link announcements-clear"
                            onClick={() => update({ q: '', category: '', year: '' })}>
                            Clear filters
                        </button>
                    ) : null}
                </div>
                <p className="announcements-count" aria-live="polite">
                    {!loading && !error ? (filtered ? `${plural(visible.length)} of ${announcements.length}` : plural(announcements.length)) : null}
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
                    <section key={group.key} className="announcement-group" aria-labelledby={`announcement-group-${group.key}`}>
                        <h3 id={`announcement-group-${group.key}`} className="announcement-group-title">{group.title}</h3>
                        <div className="d-grid gap-3">
                            {group.items.map((announcement) => {
                                const slug = announcementSlug(announcement);
                                return (
                                    <AnnouncementCard key={announcement.uuid || announcement.identifier}
                                        announcement={announcement} session={session}
                                        highlighted={highlighted === slug}
                                        onCopyLink={copyLink} linkCopied={copied === slug} />
                                );
                            })}
                        </div>
                    </section>
                ))}
            </div>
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
    const current = result?.session === session ? result : null;
    return (
        <AnnouncementsList session={session} announcements={current?.announcements}
            loading={!current} error={current?.error} />
    );
}
