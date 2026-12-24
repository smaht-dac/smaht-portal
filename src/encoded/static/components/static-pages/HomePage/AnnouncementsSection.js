import React from 'react';
import { LocalizedTime } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { replaceString } from '../placeholders';
import { ARCHIVE_PATH, announcementSlug, permalink } from '../components/announcementUtils';

export const HOMEPAGE_LIMIT = 3;

/**
 * One announcement, shared by the homepage (`compact`), the archive (`full`)
 * and the editor preview, so authors see exactly what visitors will see.
 */
export const AnnouncementCard = ({
    announcement, session, variant = 'full', highlighted = false, onCopyLink = null, linkCopied = false,
}) => {
    const {
        title = '',
        announcement_type = 'info',
        announcement_date,
        pinned,
        category,
        summary,
        cta_label,
        cta_url,
        content,
        content_as_html,
        filetype,
    } = announcement;
    const compact = variant === 'compact';
    // Category is archive-only, keeping the homepage panel short.
    const showCategory = Boolean(category) && !compact;
    const showSummaryOnly = compact && summary;
    const external = /^https?:\/\//.test(cta_url || '');
    const className = ['announcement-container', announcement_type, compact ? 'compact' : 'full',
        highlighted ? 'highlighted' : null].filter(Boolean).join(' ');
    return (
        <article className={className} id={compact ? undefined : announcementSlug(announcement)}>
            <h5 className="header">
                <span>
                    {pinned ? <i className="icon icon-thumbtack fas me-2" role="img" aria-label="Pinned announcement" /> : null}
                    {title}
                </span>
                {showCategory || announcement_date || onCopyLink ? (
                    <span className="announcement-meta">
                        {showCategory ? <span className="announcement-category">{category}</span> : null}
                        {announcement_date ? (
                            <LocalizedTime timestamp={announcement_date} formatType="date-sm-compact" />
                        ) : null}
                        {onCopyLink ? (
                            <button type="button" className="announcement-copy-link" onClick={() => onCopyLink(announcement)}>
                                {linkCopied ? 'Link copied' : 'Copy link'}
                            </button>
                        ) : null}
                    </span>
                ) : null}
            </h5>
            <div className="body">
                {showSummaryOnly ? <p className="announcement-summary mb-0">{summary}</p> : (
                    <BasicStaticSectionBody
                        content={content || ''}
                        content_as_html={content_as_html}
                        filetype={filetype}
                        placeholderReplacementFxn={replaceString}
                        session={session}
                    />
                )}
            </div>
            {(cta_label && cta_url) || showSummaryOnly ? (
                <div className="footer">
                    {cta_label && cta_url ? (
                        <a href={cta_url} className="announcement-cta"
                            {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}>
                            {cta_label}
                            {external ? <i className="icon icon-external-link-alt fas icon-xs ms-1" aria-hidden="true" /> : null}
                        </a>
                    ) : null}
                    {showSummaryOnly ? (
                        <a href={permalink(announcement)} className="announcement-read-more">Read more</a>
                    ) : null}
                </div>
            ) : null}
        </article>
    );
};

export const AnnouncementsSection = ({ announcements = [], session }) => {
    const archiveLink = (
        <a href={ARCHIVE_PATH} className="announcement-archive-link d-inline-block mt-2">
            View all announcements
        </a>
    );
    if (!announcements.length) return archiveLink;
    return (
        <div className="announcements section">
            <h3 className="section-header">Announcements</h3>
            <div className="section-body-container">
                <div className="section-body">
                    {announcements.slice(0, HOMEPAGE_LIMIT).map((announcement) => (
                        <AnnouncementCard
                            key={announcement.uuid || announcement.identifier}
                            announcement={announcement}
                            session={session}
                            variant="compact"
                        />
                    ))}
                </div>
            </div>
            {archiveLink}
        </div>
    );
};
