import React from 'react';
import { AnnouncementCard } from './HomePage/AnnouncementsSection';

export default function AnnouncementsPage({ context, session }) {
    const { announcements = [] } = context;
    return (
        <div className="container announcements-archive py-4">
            <p className="text-muted mb-4">
                All published announcements, including past announcements.
            </p>
            {announcements.length ? (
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
