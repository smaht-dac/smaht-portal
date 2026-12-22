"""Homepage announcements, selected with the visitor's search permissions."""

from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode

from pyramid.view import view_config
from snovault.search.search import search
from snovault.search.search_utils import make_search_subreq
from structlog import getLogger


log = getLogger(__name__)


def includeme(config):
    config.add_route('announcements', '/announcements/')
    config.add_route('announcements-no-slash', '/announcements')
    config.scan(__name__)


@view_config(route_name='announcements', request_method='GET', permission='search', http_cache=0)
@view_config(route_name='announcements-no-slash', request_method='GET', permission='search', http_cache=0)
def announcements_page(context, request):
    return {
        '@id': '/announcements/',
        '@context': '/announcements/',
        '@type': ['AnnouncementsPage', 'StaticPage', 'Portal'],
        'title': 'Announcements',
        'display_title': 'Announcements',
        'identifier': 'announcements',
        'parent': {
            '@id': '/',
            'identifier': '',
            'display_title': 'Home',
        },
        'announcements': get_announcements(context, request, archive=True),
    }


def parse_publication_time(value, end_of_day=False):
    """Calendar dates share a UTC calendar; legacy timestamps keep their instant.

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
            return f'{field} must be a date (YYYY-MM-DD) or an ISO date-time including a timezone.'
    if len(times) == 2 and times['expire_at'] <= times['publish_at']:
        return 'expire_at must end after publish_at begins; a date-only end includes the entire day.'


def select_announcements(items, now=None, archive=False):
    """Apply homepage selection and publication windows to authorized results."""
    now = now or datetime.now(timezone.utc)
    selected = []
    for item in items:
        if item.get('section_type') != 'Announcement':
            continue
        if not archive and item.get('featured') is not True:
            continue
        try:
            if item.get('publish_at') and now < parse_publication_time(item['publish_at']):
                continue
            if not archive and item.get('expire_at') and now >= parse_publication_time(item['expire_at'], end_of_day=True):
                continue
            # Invalid legacy or unvalidated records must not break the whole homepage.
            if validate_announcement_schedule(item, None):
                raise ValueError('Invalid publication window')
            date_rank = date.fromisoformat(item['announcement_date']).toordinal() if item.get('announcement_date') else 0
            selected.append((item, date_rank))
        except (AttributeError, TypeError, ValueError, OverflowError):
            log.warning('Invalid homepage announcement', identifier=item.get('identifier'))
    selected.sort(key=lambda entry: (
        entry[0].get('display_order') is None if not archive else False,
        entry[0].get('display_order', 0) if not archive else 0,
        -entry[1],
        entry[0].get('identifier', ''),
    ))
    return [item for item, _ in selected]


def get_announcements(context, request, archive=False):
    """Never elevate the visitor to an admin for this public content read."""
    # Status determines item ACLs, not publication. Search applies the visitor's
    # permissions and its normal deleted/replaced exclusions.
    params = {
        'type': 'StaticSection',
        'section_type': 'Announcement',
        'limit': 'all',
        'skip_default_facets': 'true',
    }
    if not archive:
        params['featured'] = 'true'
    try:
        subrequest = make_search_subreq(request, '/search/?' + urlencode(params, doseq=True), inherit_user=True)
        result = search(context, subrequest)
        return select_announcements(result.get('@graph', []), archive=archive)
    except Exception:
        log.exception('Unable to load homepage announcements')
        return []
