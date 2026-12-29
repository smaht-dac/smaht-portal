from copy import deepcopy
from datetime import datetime, timezone
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import pytest
from pyramid import testing
from pyramid.registry import Registry
from pyramid.request import Request
from snovault.schema_utils import SchemaValidator, format_checker

from .. import announcements
from ..root import SMAHTRoot
from ..types.announcement import Announcement
from ..commands.write_static_section_workbook import generate_workbook


NOW = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)


def announcement(identifier='example', **properties):
    return dict(identifier=identifier, section_type='Announcement', status='public', **{'@type': ['Announcement', 'UserContent', 'Item'], 'featured': True, **properties})


@pytest.mark.parametrize('featured', [True, False, None])
def test_only_explicitly_featured_announcements_appear_on_homepage(featured):
    item = announcement(featured=featured)
    if featured is None:
        del item['featured']
    assert announcements.select_announcements([item], NOW) == ([item] if featured is True else [])
    assert announcements.select_announcements([item], NOW, archive=True) == [item]


@pytest.mark.parametrize('properties,visible', [
    ({}, True),
    ({'publish_at': '2026-12-22T12:00:00Z'}, True),
    ({'publish_at': '2026-12-22T15:00:00+03:00'}, True),
    ({'publish_at': '2026-12-22T12:00:01Z'}, False),
    ({'expire_at': '2026-12-22T12:00:01Z'}, True),
    ({'expire_at': '2026-12-22T12:00:00Z'}, False),
    ({'expire_at': '2026-12-22T15:00:00+03:00'}, False),
    ({'expire_at': '2026-12-21T12:00:00Z'}, False),
    ({'publish_at': '2026-12-22'}, True),
    ({'publish_at': '2026-12-23'}, False),
    ({'expire_at': '2026-12-22'}, True),
    ({'expire_at': '2026-12-21'}, False),
    ({'publish_at': '2026-12-22', 'expire_at': '2026-12-22'}, True),
    ({'publish_at': '2026-12-22T12:00:00'}, False),
    ({'expire_at': 'invalid'}, False),
    ({'announcement_date': 'invalid'}, False),
    ({'publish_at': '2026-12-20T12:00:00Z', 'expire_at': '2026-12-19T12:00:00Z'}, False),
])
def test_publication_windows(properties, visible):
    item = announcement(**properties)
    assert announcements.select_announcements([item], NOW) == ([item] if visible else [])


@pytest.mark.parametrize('instant,visible', [
    ('2026-12-30T23:59:59.999999Z', False),
    ('2026-12-31T00:00:00Z', True),
    ('2026-12-31T23:59:59.999999Z', True),
    ('2027-01-01T00:00:00Z', False),
    ('2027-01-01T02:59:59+03:00', True),
    ('2026-12-31T18:59:59-05:00', True),
    ('2027-01-01T03:00:00+03:00', False),
    ('2026-12-31T19:00:00-05:00', False),
])
def test_calendar_dates_share_boundaries_across_timezones(instant, visible):
    item = announcement(publish_at='2026-12-31', expire_at='2026-12-31')
    now = datetime.fromisoformat(instant.replace('Z', '+00:00'))
    assert bool(announcements.select_announcements([item], now)) is visible


def test_calendar_expiry_leap_day_and_archive():
    item = announcement(publish_at='2028-02-29', expire_at='2028-02-29')
    assert announcements.parse_publication_time(item['expire_at'], end_of_day=True) == datetime(2028, 3, 1, tzinfo=timezone.utc)
    after_expiry = datetime(2028, 3, 1, tzinfo=timezone.utc)
    assert announcements.select_announcements([item], after_expiry) == []
    assert announcements.select_announcements([item], after_expiry, archive=True) == [item]


@pytest.mark.parametrize('status', [
    'open', 'public', 'protected', 'in review', 'released', 'open-network', 'protected-network',
])
def test_authorized_search_results_are_not_restricted_by_status(status):
    item = {**announcement(), 'status': status}
    assert announcements.select_announcements([item], NOW) == [item]
    assert announcements.select_announcements([item], NOW, archive=True) == [item]
    assert not announcements.select_announcements([{**item, '@type': ['StaticSection', 'UserContent', 'Item']}], NOW)


def test_manual_priority_then_date_and_identifier_without_mutation():
    items = [
        announcement('undated'),
        announcement('older', announcement_date='2025-01-01'),
        announcement('newer-b', announcement_date='2026-01-01'),
        announcement('manual-2', display_order=2, announcement_date='2024-01-01'),
        announcement('newer-a', announcement_date='2026-01-01'),
        announcement('manual-0', display_order=0),
        announcement('manual-2-newer', display_order=2, announcement_date='2025-01-01'),
        announcement('manual-negative', display_order=-1),
    ]
    original = deepcopy(items)
    assert [item['identifier'] for item in announcements.select_announcements(items, NOW)] == [
        'manual-negative', 'manual-0', 'manual-2-newer', 'manual-2',
        'newer-a', 'newer-b', 'older', 'undated',
    ]
    assert items == original


def test_archive_keeps_expired_cards_but_excludes_future():
    items = [
        announcement('old', announcement_date='2025-01-01', expire_at='2026-01-01T00:00:00Z', display_order=-1),
        announcement('new', announcement_date='2026-12-01'),
        announcement('future', publish_at='2027-01-01T00:00:00Z'),
    ]
    assert [item['identifier'] for item in announcements.select_announcements(items, NOW, archive=True)] == ['new', 'old']
    assert [item['identifier'] for item in announcements.select_announcements(items, NOW)] == ['new']


@pytest.mark.parametrize('properties,valid', [
    ({}, True),
    ({'pinned': True}, True),
    ({'pinned': False}, True),
    ({'pinned': 'true'}, False),
    ({'featured': True}, True),
    ({'featured': False}, True),
    ({'featured': 'true'}, False),
    ({'announcement_type': 'warning', 'display_order': 0, 'announcement_date': '2026-12-22'}, True),
    ({'announcement_type': 'arbitrary-class'}, False),
    ({'announcement_date': '2026-02-30'}, False),
    ({'display_order': 1.5}, False),
    ({'display_order': '1'}, False),
    ({'publish_at': '2026-12-22'}, True),
    ({'expire_at': '2026-12-31'}, True),
    ({'publish_at': '2026-12-22', 'expire_at': '2026-12-22'}, True),
    ({'publish_at': '2026-12-23', 'expire_at': '2026-12-22'}, False),
    ({'publish_at': '2026-12-22', 'expire_at': '2026-12-22T12:00:00Z'}, False),
    ({'publish_at': '2026-12-22T12:00:00Z', 'expire_at': '2026-12-22'}, False),
    ({'expire_at': '2026-02-30'}, False),
    ({'publish_at': '2026-12-22T12:00:00'}, False),
    ({'publish_at': '2026-12-22T12:00:00Z', 'expire_at': '2026-12-22T15:00:00+03:00'}, False),
    ({'publish_at': '2026-12-23T12:00:00Z', 'expire_at': '2026-12-22T12:00:00Z'}, False),
    ({'publish_at': '2026-12-22T12:00:00Z', 'expire_at': '2026-12-23T12:00:00+03:00'}, False),
])
def test_announcement_schema(properties, valid):
    # Publication bounds are dates only (schema_version 2); timestamps are rejected.
    # Use the real property schemas and registered cross-field validator without
    # attribution/link fields that require database fixtures.
    schema = {
        'type': 'object',
        'properties': {
            name: Announcement.schema['properties'][name]
            for name in ('section_type', 'pinned', 'featured', 'announcement_type', 'announcement_date', 'display_order', 'publish_at', 'expire_at')
        },
        'validators': Announcement.schema['validators'],
    }
    validator = SchemaValidator(schema, format_checker=format_checker)
    assert (not list(validator.iter_errors({'section_type': 'Announcement', **properties}))) is valid


@pytest.mark.parametrize('remote_user', [None, 'TEST'])
@pytest.mark.parametrize('archive', [False, True])
def test_search_keeps_visitor_identity_and_filters(monkeypatch, remote_user, archive):
    request = Request.blank('/', headers={'Authorization': 'visitor-token'})
    request.registry = Registry()
    request.remote_user = remote_user
    environment = request.environ.copy()
    context = object()
    permitted = [announcement()]
    if remote_user:
        permitted.append({**announcement('network'), 'status': 'released'})
    search = Mock(return_value={'@graph': permitted})
    monkeypatch.setattr(announcements, 'search', search)
    assert announcements.get_announcements(context, request, archive=archive) == permitted
    passed_context, subrequest = search.call_args.args
    assert passed_context is context
    assert subrequest.remote_user == remote_user
    assert subrequest.environ['HTTP_AUTHORIZATION'] == 'visitor-token'
    assert request.environ == environment
    params = parse_qs(urlsplit(subrequest.path_qs).query)
    assert params['type'] == ['Announcement']
    assert 'section_type' not in params
    assert params.get('featured') == (None if archive else ['true'])
    assert 'status' not in params
    assert params['limit'] == ['all']


def test_read_failure_does_not_break_homepage(monkeypatch):
    monkeypatch.setattr(announcements, 'make_search_subreq', Mock(side_effect=RuntimeError('unavailable')))
    assert announcements.get_announcements(object(), testing.DummyRequest()) == []


def test_root_passes_original_request(monkeypatch):
    get_announcements = Mock(return_value=[announcement()])
    monkeypatch.setattr(announcements, 'get_announcements', get_announcements)
    context, request = object(), object()
    assert SMAHTRoot.announcements(context, request) == [announcement()]
    get_announcements.assert_called_once_with(context, request)


def test_workbook_includes_announcement_controls():
    workbook = generate_workbook(schema=Announcement.schema)
    assert workbook.active.title == 'Announcement'
    headers = [cell.value for cell in workbook.active[1]]
    for field in ('featured', 'announcement_type', 'announcement_date', 'display_order', 'publish_at', 'expire_at'):
        assert field in headers


def test_complete_announcement_schema_maps_to_search_index():
    from snovault.elasticsearch.create_mapping import schema_mapping
    from ..types.static_section import StaticSection

    assert Announcement.schema['properties']['options'] == StaticSection.schema['properties']['options']
    mapping = schema_mapping('*', Announcement.schema)
    assert mapping['properties']['options'] == schema_mapping('options', StaticSection.schema['properties']['options'])


@pytest.mark.parametrize('field', ['publish_at', 'expire_at'])
def test_calendar_dates_preserve_existing_search_mapping(field):
    from snovault.elasticsearch.create_mapping import schema_mapping

    assert schema_mapping(field, Announcement.schema['properties'][field]) == schema_mapping(
        field, {'type': 'string', 'format': 'date-time'}
    )


@pytest.mark.parametrize('archive', [False, True])
def test_pinned_announcements_come_first_without_bypassing_publication_rules(archive):
    items = [
        announcement('newest', announcement_date='2026-12-22', display_order=-100),
        announcement('pinned-old', pinned=True, announcement_date='2025-01-01'),
        announcement('pinned-new', pinned=True, announcement_date='2026-01-01'),
        announcement('future', pinned=True, publish_at='2999-01-01'),
    ]
    result = announcements.select_announcements(items, NOW, archive=archive)
    assert [item['identifier'] for item in result] == ['pinned-new', 'pinned-old', 'newest']
    assert announcements.select_announcements([announcement(pinned=True, featured=False)], NOW) == []


@pytest.mark.parametrize('properties,valid', [
    ({}, True),
    ({'cta_label': 'See Full List', 'cta_url': '/retracted-files'}, True),
    ({'cta_label': 'Docs', 'cta_url': 'https://smaht.org/'}, True),
    ({'cta_label': 'See Full List'}, False),
    ({'cta_url': '/retracted-files'}, False),
    ({'cta_label': 'Bad', 'cta_url': 'javascript:alert(1)'}, False),
    ({'show_as_banner': True}, False),
    ({'show_as_banner': True, 'expire_at': '2026-12-31'}, True),
    ({'show_as_banner': False}, True),
    ({'summary': 'x' * 200}, True),
    ({'summary': 'x' * 201}, False),
    ({'category': 'Data Retraction'}, True),
    ({'category': 'Gossip'}, False),
])
def test_editorial_fields_schema(properties, valid):
    fields = ('section_type', 'expire_at', 'summary', 'category', 'cta_label', 'cta_url', 'show_as_banner')
    schema = {
        'type': 'object',
        'properties': {name: Announcement.schema['properties'][name] for name in fields},
        'validators': Announcement.schema['validators'],
    }
    validator = SchemaValidator(schema, format_checker=format_checker)
    assert (not list(validator.iter_errors({'section_type': 'Announcement', **properties}))) is valid


def test_banner_selection_is_active_flagged_and_newest_first():
    items = [
        announcement('not-banner', announcement_date='2026-12-20'),
        announcement('older', show_as_banner=True, featured=False, announcement_date='2026-12-01', expire_at='2026-12-31'),
        announcement('newer', show_as_banner=True, featured=False, pinned=True, announcement_date='2026-12-10', expire_at='2026-12-31'),
        announcement('expired', show_as_banner=True, announcement_date='2026-12-21', expire_at='2026-12-21'),
        announcement('future', show_as_banner=True, announcement_date='2026-12-22', publish_at='2026-12-23', expire_at='2026-12-31'),
    ]
    assert [item['identifier'] for item in announcements.select_announcements(items, NOW, banner=True)] == ['newer', 'older']


def test_drafts_and_scheduled_announcements_are_only_listed_in_the_archive():
    draft = {**announcement('draft', show_as_banner=True, announcement_date='2026-12-21', expire_at='2026-12-31'), 'status': 'draft'}
    live = announcement('live', show_as_banner=True, announcement_date='2026-12-01', expire_at='2026-12-31')
    future = announcement('future', announcement_date='2026-12-20', publish_at='2027-01-05')
    items = [draft, live, future]
    assert announcements.select_announcements(items, NOW) == [live]
    assert announcements.select_announcements(items, NOW, banner=True) == [live]
    assert announcements.select_announcements(items, NOW, archive=True) == [draft, live]
    assert announcements.select_announcements(items, NOW, archive=True, scheduled=True) == [draft, future, live]


@pytest.mark.parametrize('selected,expected', [([], None), ([announcement('a'), announcement('b')], 'a')])
def test_banner_endpoint_returns_first_selected(monkeypatch, selected, expected):
    get_announcements = Mock(return_value=selected)
    monkeypatch.setattr(announcements, 'get_announcements', get_announcements)
    request = testing.DummyRequest(params={'placement': 'banner'})
    result = announcements.announcement_data(object(), request)
    assert (result['banner'] or {}).get('identifier') == expected
    assert get_announcements.call_args.kwargs == {'banner': True}


def test_banner_search_does_not_depend_on_indexed_flag(monkeypatch):
    search = Mock(return_value={'@graph': []})
    monkeypatch.setattr(announcements, 'search', search)
    request = Request.blank('/')
    request.registry = Registry()
    announcements.get_announcements(object(), request, banner=True)
    params = parse_qs(urlsplit(search.call_args.args[1].path_qs).query)
    assert 'show_as_banner' not in params
    assert 'featured' not in params


def test_visitor_responses_drop_attribution(monkeypatch):
    item = announcement(
        summary='Short', expire_at='2999-01-01', show_as_banner=True,
        submitted_by={'display_title': 'Some Person'}, consortia=[{'display_title': 'SMaHT'}],
        last_modified={'date_modified': '2026-12-20T10:00:00Z', 'modified_by': {'display_title': 'Some Person'}},
    )
    monkeypatch.setattr(announcements, 'search', Mock(return_value={'@graph': [item]}))
    request = Request.blank('/')
    request.registry = Registry()
    for kwargs in ({}, {'archive': True}, {'banner': True}):
        result = announcements.get_announcements(object(), request, **kwargs)
        assert result[0]['summary'] == 'Short'
        assert result[0]['last_modified'] == {'date_modified': '2026-12-20T10:00:00Z'}
        assert 'Some Person' not in str(result) and 'consortia' not in result[0]
