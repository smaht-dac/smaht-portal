/** Shared helpers for announcement cards, the archive, the banner and the editor. */

export const IDENTIFIER_PREFIX = 'home.announcement.';
export const ARCHIVE_PATH = '/portal-announcements';

// Mirrors the `category` enum in schemas/announcement.json.
export const CATEGORIES = ['Data Release', 'Data Retraction', 'Policy', 'Feature', 'Maintenance', 'Other'];

/** Anchor used for archive permalinks: the identifier without its namespace. */
export function announcementSlug(announcement) {
    const identifier = announcement?.identifier || announcement?.uuid || '';
    return identifier.startsWith(IDENTIFIER_PREFIX) ? identifier.slice(IDENTIFIER_PREFIX.length) : identifier;
}

export function permalink(announcement) {
    return `${ARCHIVE_PATH}#${announcementSlug(announcement)}`;
}

/** The calendar day an announcement belongs to (YYYY-MM-DD), or null. */
export function announcementDate(announcement) {
    if (announcement.announcement_date) return announcement.announcement_date;
    if (!announcement.publish_at) return null;
    const published = new Date(announcement.publish_at);
    return Number.isNaN(published.getTime()) ? null : published.toISOString().slice(0, 10);
}

/**
 * Same boundary as announcements.parse_publication_time: a date-only value
 * covers that whole UTC day; a timestamp keeps its exact instant.
 */
export function publicationTime(value, endOfDay = false) {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const start = Date.parse(`${value}T00:00:00Z`);
        return Number.isNaN(start) ? null : start + (endOfDay ? 86400000 : 0);
    }
    const instant = Date.parse(value);
    return Number.isNaN(instant) ? null : instant;
}

export function isExpired(announcement, now = Date.now()) {
    const end = publicationTime(announcement.expire_at, true);
    return end !== null && now >= end;
}

// Who can view an announcement by status, per the STATUS_ACLs in types/base.py.
// Statuses not listed here (draft, in review, obsolete...) count as unpublished.
const AUDIENCE_BY_STATUS = {
    public: 'everyone', open: 'everyone', protected: 'everyone',
    'open-network': 'network', 'protected-network': 'network', 'open-early': 'network',
    'protected-early': 'network', released: 'network',
};
const STATUS_BY_AUDIENCE = { everyone: 'public', network: 'open-network' };

/** 'everyone', 'network', or '' when the status is not a published one. */
export function audienceOf(status) {
    return AUDIENCE_BY_STATUS[status] || '';
}

/**
 * The status to publish with; the current one is kept while its audience is
 * unchanged. Undefined until an audience is chosen.
 */
export function statusForAudience(audience, currentStatus) {
    if (!audience) return undefined;
    return audienceOf(currentStatus) === audience ? currentStatus : STATUS_BY_AUDIENCE[audience];
}

export function isScheduled(announcement, now = Date.now()) {
    const start = publicationTime(announcement.publish_at);
    return start !== null && now < start;
}

/** Archive order, as in announcements.select_announcements: pinned, then newest, then identifier. */
export function compareForArchive(a, b) {
    return (b.pinned === true) - (a.pinned === true)
        || (b.announcement_date || '').localeCompare(a.announcement_date || '')
        || (a.identifier || '').localeCompare(b.identifier || '');
}

/** Text used by the archive search box. */
export function searchableText(announcement) {
    const body = typeof announcement.content === 'string' ? announcement.content : (announcement.body || '');
    return [announcement.title, announcement.summary, announcement.category, body.replace(/<[^>]*>/g, ' ')]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').toLowerCase();
}

export function slugify(text) {
    return (text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
