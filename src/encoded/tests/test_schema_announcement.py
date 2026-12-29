from typing import Any, Dict

import pytest
from webtest.app import TestApp

from .utils import patch_item, post_item


@pytest.fixture
def announcement(testapp: TestApp, test_consortium: Dict[str, Any], test_submission_center: Dict[str, Any]):
    return post_item(testapp, {
        'identifier': 'some-announcement',
        'title': 'Test announcement',
        'consortia': [test_consortium['uuid']],
        'submission_centers': [test_submission_center['uuid']],
        'status': 'open',
        'options': {'filetype': 'md'},
    }, 'Announcement')


def test_announcement_collection_accepts_posts_alongside_archive(testapp, announcement):
    created = testapp.post_json('/announcements/', {
        'identifier': 'native-announcement',
        'consortia': announcement['consortia'],
    }, status=201).json['@graph'][0]
    assert created['@type'] == ['Announcement', 'UserContent', 'Item']
    assert created['@id'].startswith('/announcements/')
    response = testapp.get('/announcements/', status=200)
    assert response.json['@type'] == ['AnnouncementCollection', 'Collection']


def test_announcement_schedule_patch_validation(testapp, announcement):
    """An edit to just one bound must validate against the stored other bound."""
    patch_item(testapp, {
        'section_type': 'Announcement',
        'publish_at': '2026-12-22',
        'expire_at': '2026-12-23',
    }, announcement['uuid'])
    patch_item(testapp, {'publish_at': '2026-12-24'}, announcement['uuid'], status=422)
    patch_item(testapp, {'expire_at': '2026-12-21'}, announcement['uuid'], status=422)
    # Dates only: times and timezones are not accepted.
    patch_item(testapp, {'expire_at': '2026-12-23T12:00:00Z'}, announcement['uuid'], status=422)


def test_calendar_publication_dates_can_be_saved_and_edited(testapp, announcement):
    item = patch_item(testapp, {
        'section_type': 'Announcement',
        'publish_at': '2026-12-31',
        'expire_at': '2026-12-31',
    }, announcement['uuid'])
    assert item['publish_at'] == item['expire_at'] == '2026-12-31'
    patch_item(testapp, {'expire_at': '2026-12-30'}, announcement['uuid'], status=422)
    patch_item(testapp, {'publish_at': '2027-01-01'}, announcement['uuid'], status=422)


def test_homepage_announcements_use_visitor_permissions(testapp, anontestapp, announcement, monkeypatch):
    """Page calculations must run as the visitor, outside the shared object cache."""
    from .. import announcements

    card = patch_item(testapp, {
        'section_type': 'Announcement',
        'status': 'public',
        'featured': True,
        'body': '<b>Published</b>',
        'options': {'filetype': 'html'},
    }, announcement['uuid'])
    principals = []

    def search(context, request):
        principals.append(request.effective_principals)
        return {'@graph': [
            card,
            {**card, 'publish_at': '2999-01-01T00:00:00Z'},
            {**card, 'expire_at': '2000-01-01T00:00:00Z'},
        ]}

    monkeypatch.setattr(announcements, 'search', search)
    for client in (anontestapp, testapp):
        cards = client.get('/').json['announcements']
        assert len(cards) == 1
        assert cards[0]['content'] == '<b>Published</b>'
    assert len(principals) == 2
    assert 'group.admin' not in principals[0]
    assert 'remoteuser.EMBED' not in principals[0]
    assert 'group.admin' in principals[1]
    archive = anontestapp.get('/announcement-data/').json
    assert len(archive['announcements']) == 2  # Active and expired, excluding future.
    assert len(testapp.get('/announcement-data/').json['announcements']) == 3  # Admins also see scheduled ones.
    assert 'announcements' not in testapp.get('/?frame=object').json
    assert len(principals) == 4


@pytest.mark.parametrize('status,member_allowed', [
    ('released', True), ('open-network', True), ('draft', False),
])
def test_restricted_announcements_follow_item_acl(testapp, announcement, status, member_allowed):
    """Apply real item ACLs to anonymous, unrelated, member and admin roles."""
    from pyramid.security import Everyone, Authenticated
    from snovault import ROOT
    from ..announcements import select_announcements
    from ..local_roles import LocalRolesAuthorizationPolicy

    card = patch_item(testapp, {
        'section_type': 'Announcement',
        'status': status,
        'body': 'Consortium announcement',
        'featured': True,
    }, announcement['uuid'])
    resource = testapp.app.registry[ROOT].get_by_uuid(card['uuid'])
    consortium = resource.properties['consortia'][0]
    policy = LocalRolesAuthorizationPolicy()
    for principals, allowed in (
        ([Everyone], False),
        ([Everyone, Authenticated, 'userid.unrelated'], False),
        ([Everyone, Authenticated, f'role.consortium_member_rw.{consortium}'], member_allowed),
        ([Everyone, Authenticated, 'group.admin'], True),
    ):
        permitted = bool(policy.permits(resource, principals, 'view'))
        assert permitted is allowed
        # The search layer supplies only items allowed by these permissions;
        # publication filtering must keep restricted items for authorized users,
        # except that a draft is only listed in the archive.
        search_results = [card] if permitted else []
        assert select_announcements(search_results, archive=True) == search_results
        assert select_announcements(search_results) == ([] if status == 'draft' else search_results)


def test_featured_toggle_controls_homepage_without_hiding_archive(testapp, anontestapp, announcement, monkeypatch):
    from .. import announcements

    card = patch_item(testapp, {'section_type': 'Announcement', 'status': 'public'}, announcement['uuid'])
    assert card['featured'] is False
    monkeypatch.setattr(announcements, 'search', lambda context, request: {'@graph': [card]})
    for featured in (False, True, False):
        card = patch_item(testapp, {'featured': featured}, announcement['uuid'])
        assert len(anontestapp.get('/').json['announcements']) == int(featured)
        assert len(anontestapp.get('/announcement-data/').json['announcements']) == 1


def test_portal_announcements_is_a_page_with_a_jsx_static_section(testapp, anontestapp, test_consortium, monkeypatch):
    import json
    from pathlib import Path

    inserts = Path(__file__).parent / 'data' / 'master-inserts'
    section = next(item for item in json.loads((inserts / 'static_section.json').read_text())
                   if item['identifier'] == 'portal-announcements.content')
    page = next(item for item in json.loads((inserts / 'page.json').read_text())
                if item['identifier'] == 'portal-announcements')
    for item in (section, page):
        item['consortia'] = [test_consortium['uuid']]
        item.pop('submission_centers', None)
    section = testapp.post_json('/static-sections/', section, status=201).json['@graph'][0]
    assert section['filetype'] == 'jsx'
    assert section['content'].strip() == '<Announcements session={session} />'
    page = testapp.post_json('/pages/', page, status=201).json['@graph'][0]
    assert page['@type'][0] == 'Page'
    from ..types import page as page_module
    monkeypatch.setattr(page_module, 'get_iterable_search_results', lambda *args, **kwargs: iter([page]))
    response = anontestapp.get('/portal-announcements?frame=embedded', status=200).json
    assert response['@type'][0] == 'Portal-announcementsPage'
    assert response['title'] == 'Announcements'
    assert response['content'][0]['uuid'] == section['uuid']
    assert response['parent']['@id'] == '/'


def test_pinned_can_be_enabled_and_disabled(testapp, announcement):
    assert announcement['pinned'] is False
    item = patch_item(testapp, {'pinned': True}, announcement['uuid'])
    assert item['pinned'] is True
    assert patch_item(testapp, {'pinned': False}, announcement['uuid'])['pinned'] is False
    patch_item(testapp, {'pinned': 'true'}, announcement['uuid'], status=422)
