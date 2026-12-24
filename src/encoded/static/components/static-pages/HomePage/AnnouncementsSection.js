import React from 'react';
import { LocalizedTime } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { replaceString } from '../placeholders';

export const AnnouncementCard = ({ announcement, session }) => {
    const {
        title = '',
        announcement_type = 'info',
        announcement_date,
        pinned,
        content,
        content_as_html,
        filetype,
    } = announcement;
    return (
        <div className={`announcement-container ${announcement_type}`}>
            <h5 className="header">
                <span>
                    {pinned ? <i className="icon icon-thumbtack fas me-2" role="img" aria-label="Pinned announcement" /> : null}
                    {title}
                </span>
                {announcement_date ? (
                    <LocalizedTime
                        timestamp={announcement_date}
                        formatType="date-sm-compact"
                    />
                ) : null}
            </h5>
            <div className="body">
                <BasicStaticSectionBody
                    content={content || ''}
                    content_as_html={content_as_html}
                    filetype={filetype}
                    placeholderReplacementFxn={replaceString}
                    session={session}
                />
            </div>
        </div>
    );
};

export const AnnouncementsSection = ({ announcements = [], session }) => {
    const archiveLink = (
        <a href="/portal-announcements" className="announcement-archive-link d-inline-block mt-2">
            View all announcements
        </a>
    );
    if (!announcements.length) return archiveLink;
    return (
        <div className="announcements section">
            <h3 className="section-header">Announcements</h3>
            <div className="section-body-container">
                <div className="section-body">
                    {announcements.map((announcement) => (
                        <AnnouncementCard
                            key={announcement.uuid || announcement.identifier}
                            announcement={announcement}
                            session={session}
                        />
                    ))}
                </div>
            </div>
            {archiveLink}
        </div>
    );
};
