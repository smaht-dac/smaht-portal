import React, { useEffect, useState } from 'react';
import { ajax } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';
import { AnnouncementCard } from '../HomePage/AnnouncementsSection';

export function AnnouncementsList({ announcements = [], session, loading = false, error = false }) {
    return (
        <div className="container announcements-archive py-4">
            <p className="text-muted mb-4">
                All published announcements, including past announcements.
            </p>
            {loading ? (
                <p role="status">Loading announcements...</p>
            ) : error ? (
                <p role="alert">Unable to load announcements. Please reload this page.</p>
            ) : announcements.length ? (
                <div className="d-grid gap-3">
                    {announcements.map((announcement) => (
                        <AnnouncementCard
                            key={announcement.uuid || announcement.identifier}
                            announcement={announcement}
                            session={session}
                        />
                    ))}
                </div>
            ) : (
                <p>No announcements have been published yet.</p>
            )}
            <a href="/" className="d-inline-block mt-4">Back to home</a>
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
