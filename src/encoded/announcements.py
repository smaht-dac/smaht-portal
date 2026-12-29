"""Homepage announcements, selected with the visitor's search permissions."""

from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode

from pyramid.view import view_config
from snovault.search.search import search
from snovault.search.search_utils import make_search_subreq
from structlog import getLogger


log = getLogger(__name__)


def includeme(config):
    config.add_route('announcement-data', '/announcement-data/', request_method='GET')
    config.scan(__name__)


@view_config(route_name='announcement-data', request_method='GET', permission='search', http_cache=0)
def announcement_data(context, request):
    if request.params.get('placement') == 'banner':
        return {'banner': get_banner_announcement(context, request)}
    return {'announcements': get_announcements(context, request, archive=True)}


def parse_publication_time(value, end_of_day=False):
    """Calendar dates share a UTC calendar.

    The schema accepts dates only; timestamps are still read so documents
    indexed before the schema_version 2 upgrade keep working until reindexed.

    Date-only expiry is inclusive, represented by the following midnight as
    the exclusive boundary used by the publication-window comparisons.
    """
    if isinstance(value, str) and len(value) == 10:
        day = date.fromisoformat(value)
        if day.isoformat() != value:
            raise ValueError('Use YYYY-MM-DD for calendar dates.')
        timestamp = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
        return timestamp + timedelta(days=1) if end_of_day else timestamp
    timestamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if timestamp.utcoffset() is None:
        raise ValueError('Publication timestamps must include a timezone.')
    return timestamp.astimezone(timezone.utc)


def validate_announcement_schedule(instance, schema):
    """Schema validator, also applied to the merged properties during PATCH."""
    if not isinstance(instance, dict):
        return
    times = {}
    for field in ('publish_at', 'expire_at'):
        if field not in instance:
            continue
        try:
            times[field] = parse_publication_time(instance[field], end_of_day=field == 'expire_at')
        except (AttributeError, TypeError, ValueError, OverflowError):
            return f'{field} must be a date (YYYY-MM-DD).'
    if len(times) == 2 and times['expire_at'] <= times['publish_at']:
        return 'expire_at must end after publish_at begins; a date-only end includes the entire day.'


def validate_announcement_links_and_banner(instance, schema):
    """Schema validator for the editorial fields; also applied to merged PATCH properties."""
    if not isinstance(instance, dict):
        return
    if bool(instance.get('cta_label')) != bool(instance.get('cta_url')):
        return 'cta_label and cta_url must be provided together.'
    if instance.get('show_as_banner') is True and not instance.get('expire_at'):
        return 'show_as_banner requires an expire_at date so the banner does not stay up indefinitely.'


def select_announcements(items, now=None, archive=False, banner=False, scheduled=False):
    """Apply homepage (or banner) selection and publication windows to authorized results.

    The archive keeps expired announcements and, for those who can see them, drafts;
    homepage and banner only show active, published ones. `scheduled` keeps
    announcements whose start date is still ahead.
    """
    now = now or datetime.now(timezone.utc)
    selected = []
    for item in items:
        if 'Announcement' not in item.get('@type', []):
            continue
        if not archive and item.get('status') == 'draft':
            continue
        if banner and item.get('show_as_banner') is not True:
            continue
        if not archive and not banner and item.get('featured') is not True:
            continue
        try:
            if not scheduled and item.get('publish_at') and now < parse_publication_time(item['publish_at']):
                continue
            if (not archive or banner) and item.get('expire_at') and now >= parse_publication_time(item['expire_at'], end_of_day=True):
                continue
            # Invalid legacy or unvalidated records must not break the whole homepage.
            if validate_announcement_schedule(item, None):
                raise ValueError('Invalid publication window')
            date_rank = date.fromisoformat(item['announcement_date']).toordinal() if item.get('announcement_date') else 0
            selected.append((item, date_rank))
        except (AttributeError, TypeError, ValueError, OverflowError):
            log.warning('Invalid homepage announcement', identifier=item.get('identifier'))
    selected.sort(key=lambda entry: (
        entry[0].get('pinned') is not True,
        entry[0].get('display_order') is None if not archive else False,
        entry[0].get('display_order', 0) if not archive else 0,
        -entry[1],
        entry[0].get('identifier', ''),
    ))
    if banner:
        # Newest first; pins and manual order do not apply to the single banner slot.
        selected.sort(key=lambda entry: (-entry[1], entry[0].get('identifier', '')))
    return [item for item, _ in selected]


# Only what cards, the archive and the banner render. Search results also embed
# attribution (submitted_by, modified_by, consortia), which must not reach visitors.
PUBLIC_FIELDS = (
    '@id', '@type', 'uuid', 'identifier', 'title', 'status', 'section_type', 'announcement_type',
    'announcement_date', 'category', 'summary', 'cta_label', 'cta_url', 'pinned', 'featured',
    'show_as_banner', 'display_order', 'publish_at', 'expire_at', 'content', 'content_as_html', 'filetype',
)


def public_announcement(item):
    public = {field: item[field] for field in PUBLIC_FIELDS if field in item}
    # The banner uses the modification time so an edited banner shows again after dismissal.
    modified = (item.get('last_modified') or {}).get('date_modified')
    if modified:
        public['last_modified'] = {'date_modified': modified}
    return public


def get_banner_announcement(context, request):
    """The newest active banner announcement the visitor may see, or None."""
    selected = get_announcements(context, request, banner=True)
    return selected[0] if selected else None


def get_announcements(context, request, archive=False, banner=False):
    """Never elevate the visitor to an admin for this public content read."""
    # Status determines item ACLs, not publication. Search applies the visitor's
    # permissions and its normal deleted/replaced exclusions.
    params = {
        'type': 'Announcement',
        'limit': 'all',
        'skip_default_facets': 'true',
    }
    # The banner flag is checked in select_announcements rather than in the
    # query, so a search index whose mapping predates the field still works.
    if not archive and not banner:
        params['featured'] = 'true'
    try:
        subrequest = make_search_subreq(request, '/search/?' + urlencode(params, doseq=True), inherit_user=True)
        result = search(context, subrequest)
        # Admins manage announcements from the archive, so they also get scheduled ones.
        scheduled = archive and 'group.admin' in request.effective_principals
        selected = select_announcements(result.get('@graph', []), archive=archive, banner=banner, scheduled=scheduled)
        return [public_announcement(item) for item in selected]
    except Exception:
        log.exception('Unable to load homepage announcements')
        return []
