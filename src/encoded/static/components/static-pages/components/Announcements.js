import React, { useEffect, useMemo, useState } from 'react';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { AnnouncementCard } from '../HomePage/AnnouncementsSection';
import { ReleaseBucket } from './ReleaseBucket';
import { ReleaseCalendar } from './ReleaseCalendar';
import { TimelineDetailsHeader } from './TimelineDetailsHeader';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

function announcementDate(announcement) {
    if (announcement.announcement_date) return announcement.announcement_date;
    if (!announcement.publish_at) return null;
    const published = new Date(announcement.publish_at);
    return Number.isNaN(published.getTime()) ? null : published.toISOString().slice(0, 10);
}

export function AnnouncementsList({ announcements = [], session, loading = false, error = false }) {
    const [selectedPeriod, setSelectedPeriod] = useState('all');
    const [mode, setMode] = useState('monthly');
    const [monthWindow, setMonthWindow] = useState(0);
    const { counts, dayCounts, undated } = useMemo(() => {
        const monthly = new Map();
        const daily = new Map();
        let withoutDate = 0;
        announcements.forEach((announcement) => {
            const date = announcementDate(announcement);
            if (date) {
                const month = date.slice(0, 7);
                monthly.set(month, (monthly.get(month) || 0) + 1);
                daily.set(date, (daily.get(date) || 0) + 1);
            } else withoutDate += 1;
        });
        return { counts: monthly, dayCounts: daily, undated: withoutDate };
    }, [announcements]);
    const monthNumber = (value) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
    const datedMonths = [...counts.keys()].map(monthNumber);
    const now = new Date();
    const newest = datedMonths.length ? Math.max(...datedMonths) : now.getUTCFullYear() * 12 + now.getUTCMonth();
    const oldest = datedMonths.length ? Math.min(...datedMonths) : newest;
    const windowSize = mode === 'daily' ? 2 : 6;
    const lastWindow = Math.floor((newest - oldest) / windowSize);
    const windowIndex = Math.min(monthWindow, lastWindow);
    const end = newest - windowIndex * windowSize;
    const visibleMonths = Array.from({ length: Math.min(windowSize, end - oldest + 1) }, (_, index) => {
        const value = end - index;
        return `${Math.floor(value / 12)}-${String(value % 12 + 1).padStart(2, '0')}`;
    });
    const selection = counts.has(selectedPeriod) || dayCounts.has(selectedPeriod) || (selectedPeriod === 'undated' && undated)
        ? selectedPeriod : 'all';
    const visible = announcements.filter((announcement) => selection === 'all'
        || (selection === 'undated' ? !announcementDate(announcement)
            : announcementDate(announcement)?.slice(0, selection.length) === selection));
    const selectionLabel = selection === 'all' ? 'All announcements'
        : selection === 'undated' ? 'Without a date'
            : selection.length === 10 ? new Date(`${selection}T00:00:00Z`).toLocaleDateString('en-US', {
                month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
            })
                : `${MONTHS[Number(selection.slice(5, 7)) - 1]} ${selection.slice(0, 4)}`;

    const changeMode = (nextMode, month = null) => {
        const anchor = month || (/^\d{4}-\d{2}/.test(selection) ? selection.slice(0, 7) : visibleMonths[0]);
        setMonthWindow(Math.floor((newest - monthNumber(anchor)) / (nextMode === 'daily' ? 2 : 6)));
        setMode(nextMode);
        if (month) setSelectedPeriod(month);
        else if (nextMode === 'monthly' && selection.length === 10) setSelectedPeriod(selection.slice(0, 7));
        else if (nextMode === 'daily' && counts.has(selection)) {
            const latestDay = [...dayCounts.keys()].filter((day) => day.startsWith(selection)).sort().pop();
            setSelectedPeriod(latestDay || selection);
        }
    };

    return (
        <div className="recent-releases-page announcements-archive">
            <aside className="recent-releases-timeline-column card" aria-label="Filter announcements by date">
                <div className="card-body">
                    <h3 className="recent-releases-title">Browse by date</h3>
                    <div className="announcement-date-scope">
                        {!loading && !error ? selection === 'all' ? (
                            <span>All dates · {announcements.length} {announcements.length === 1 ? 'announcement' : 'announcements'}</span>
                        ) : (
                            <button type="button" className="announcement-reset-date" onClick={() => {
                                setSelectedPeriod('all');
                                setMonthWindow(0);
                            }}>
                                <i className="icon icon-times fas" aria-hidden="true" />
                                View all announcements <span className="text-muted ms-1">({announcements.length})</span>
                            </button>
                        ) : null}
                    </div>
                    <div className="recent-releases-divider" />
                    <div className="release-view-mode-toggle mb-3" role="group" aria-label="Announcement date view">
                        {['daily', 'monthly'].map((view) => (
                            <button key={view} type="button"
                                className={`btn btn-sm ${mode === view ? 'btn-primary active' : 'btn-outline-primary'}`}
                                aria-pressed={mode === view} disabled={loading || error} onClick={() => changeMode(view)}>
                                {view === 'daily' ? 'Daily' : 'Monthly'}
                            </button>
                        ))}
                    </div>
                    <div className="release-month-nav">
                        <button type="button" className="btn btn-outline-secondary btn-sm"
                            disabled={windowIndex >= lastWindow || loading || error}
                            onClick={() => setMonthWindow(windowIndex + 1)}>
                            <i className="icon icon-chevron-left fas" aria-hidden="true" /><span>Older</span>
                        </button>
                        <button type="button" className="btn btn-outline-secondary btn-sm"
                            disabled={!windowIndex || loading || error}
                            onClick={() => setMonthWindow(windowIndex - 1)}>
                            <span>Newer</span><i className="icon icon-chevron-right fas" aria-hidden="true" />
                        </button>
                    </div>
                    <div className="recent-releases-months">
                        {visibleMonths.map((month) => {
                            const count = counts.get(month) || 0;
                            const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
                            return (
                                <section key={month} className="release-month-section">
                                    {mode === 'daily' ? (
                                        <>
                                            <header className="release-month-header">
                                                <h4>{label}</h4>
                                                {count ? (
                                                    <button type="button" className="count-badge count-badge-link"
                                                        aria-label={`Show announcements from ${label}`}
                                                        onClick={() => changeMode('monthly', month)}>
                                                        {count} {count === 1 ? 'announcement' : 'announcements'}
                                                    </button>
                                                ) : <span className="count-badge">0 announcements</span>}
                                            </header>
                                            <ReleaseCalendar month={month}
                                                days={[...dayCounts].filter(([date]) => date.startsWith(month))
                                                    .map(([key, dayCount]) => {
                                                        return { key, count: dayCount };
                                                    })}
                                                selectedDates={selection.length === 10 ? [selection] : []}
                                                onSelect={(day) => setSelectedPeriod(day.key)}
                                                singular="announcement" plural="announcements" />
                                        </>
                                    ) : (
                                        <div className="release-bucket-list">
                                            <ReleaseBucket label={label} count={count}
                                                ariaLabel={`${label}, ${count} ${count === 1 ? 'announcement' : 'announcements'}`}
                                                isSelected={selection === month} disabled={!count || loading || error}
                                                onSelect={() => setSelectedPeriod(month)} />
                                        </div>
                                    )}
                                </section>
                            );
                        })}
                        {undated ? (
                            <section className="release-month-section">
                                <ReleaseBucket label="Without a date" count={undated}
                                    isSelected={selection === 'undated'} onSelect={() => setSelectedPeriod('undated')} />
                            </section>
                        ) : null}
                    </div>
                </div>
            </aside>
            <section className="recent-releases-matrix-column card announcement-results" aria-label="Announcements">
                <div className="card-body">
                    <TimelineDetailsHeader
                        title={selection === 'all' ? 'All announcements'
                            : selection === 'undated' ? 'Undated announcements' : `Announcements: ${selectionLabel}`}
                        subtitle={!loading && !error ? `${visible.length} ${visible.length === 1 ? 'announcement' : 'announcements'}` : null}
                        live
                    />
                    {loading ? (
                        <p role="status">Loading announcements...</p>
                    ) : error ? (
                        <p role="alert">Unable to load announcements. Please reload this page.</p>
                    ) : announcements.length ? (
                        <>
                            <div className="d-grid gap-3">
                                {visible.map((announcement) => (
                                    <AnnouncementCard key={announcement.uuid || announcement.identifier}
                                        announcement={announcement} session={session} />
                                ))}
                            </div>
                        </>
                    ) : (
                        <p>No announcements have been published yet.</p>
                    )}
                </div>
            </section>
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
