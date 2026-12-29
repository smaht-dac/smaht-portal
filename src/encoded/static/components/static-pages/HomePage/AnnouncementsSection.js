import React from 'react';
import { LocalizedTime } from '@hms-dbmi-bgm/shared-portal-components/es/components/ui/LocalizedTime';
import { BasicStaticSectionBody } from '@hms-dbmi-bgm/shared-portal-components/es/components/static-pages/BasicStaticSectionBody';
import { replaceString } from '../placeholders';
import { ARCHIVE_PATH, announcementDate, announcementSlug, audienceOf, isScheduled, permalink } from '../components/announcementUtils';

export const HOMEPAGE_LIMIT = 3;

/**
 * One announcement, shared by the homepage (`compact`), the archive (`full`)
 * and the editor preview, so authors see exactly what visitors will see.
 */
export const AnnouncementCard = ({
    announcement, session, variant = 'full', highlighted = false, onCopyLink = null, linkCopied = false,
    onEdit = null,
}) => {
    const {
        title = '',
        announcement_type = 'info',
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
    // Same date the archive groups by: announcement_date, else the publish date.
    const date = announcementDate(announcement);
    // Only those who can edit see drafts and scheduled announcements in the list; mark them there.
    const isDraft = Boolean(onEdit) && announcement.status === 'draft';
    const startsLater = Boolean(onEdit) && isScheduled(announcement);
    const isNetwork = !compact && audienceOf(announcement.status) === 'network';
    const meta = showCategory || date || isDraft || startsLater || isNetwork ? (
        <span className="announcement-meta">
            {date ? (
                <LocalizedTime timestamp={date} formatType="date-sm-compact" />
            ) : null}
            {showCategory ? <span className="announcement-category" data-category={category}>{category}</span> : null}
            {isDraft ? (
                <span className="announcement-draft">
                    <i className="status-indicator-dot me-07" data-status="draft" />Draft
                </span>
            ) : null}
            {startsLater ? (
                <span className="announcement-start">
                    Starts <LocalizedTime timestamp={announcement.publish_at} formatType="date-sm-compact" />
                </span>
            ) : null}
            {isNetwork ? <span className="announcement-audience" title="Only network members can see this">Network</span> : null}
        </span>
    ) : null;
    return (
        <article className={className} id={compact ? undefined : announcementSlug(announcement)}>
            <h5 className="header">
                <span>
                    {/* The archive lists pinned announcements in their own group instead. */}
                    {pinned && compact ? <i className="icon icon-thumbtack fas me-2" role="img" aria-label="Pinned announcement" /> : null}
                    {title}
                </span>
                {onCopyLink ? (
                    <button type="button" className="announcement-copy-link" onClick={() => onCopyLink(announcement)}
                        aria-label={`Copy link to ${title}`} title="Copy link">
                        <i className="icon icon-link fas" aria-hidden="true" />
                        {linkCopied ? <span role="status">Link copied</span> : null}
                    </button>
                ) : null}
                {onEdit ? (
                    <button type="button" className="announcement-edit" onClick={() => onEdit(announcement)}
                        aria-label={`Edit ${title}`} title="Edit">
                        <i className="icon icon-pencil-alt fas" aria-hidden="true" />
                    </button>
                ) : null}
                {compact ? meta : null}
            </h5>
            {/* The archive shows the date and category in their own column. */}
            {compact ? null : meta}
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
