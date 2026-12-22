from typing import Any, Dict, Union

import pytest
from webtest.app import TestApp

from .utils import patch_item, post_item


@pytest.fixture
def static_section(
    testapp: TestApp,
    test_consortium: Dict[str, Any],
    test_submission_center: Dict[str, Any],
) -> Dict[str, Any]:
    item = {
        "identifier": "some-static-section",
        "consortia": [test_consortium["uuid"]],
        "submission_centers": [test_submission_center["uuid"]],
        "status": "open",
        "section_type": "Page Section",
        "options": {
            "filetype": "md",
            "collapsible": True,
        },
    }
    return post_item(testapp, item, "StaticSection")


@pytest.mark.parametrize(
    "identifier,expected_status",
    [
        ("should-work", 200),
        ("should_work", 200),
        ("should.work", 200),
        ("should.still.work", 200),
        ("should_work_123", 200),
        ("should/not_work", 422),
        ("should..not_work", 422),
    ],
)
def test_identifier_pattern(
    identifier: str,
    expected_status: int,
    testapp: TestApp,
    static_section: Dict[str, Any],
) -> None:
    """Test 'identifier' regex."""
    patch_body = {"identifier": identifier}
    patch_item(testapp, patch_body, static_section["uuid"], status=expected_status)


@pytest.mark.parametrize(
    "body,file,expected_status",
    [
        (None, None, 200),
        ("the body text", None, 200),
        (None, "the_file.name", 200),
        ("the body text", "the_file.name", 422),
    ]
)
def test_body_or_file_validation(
    body: Union[str, None],
    file: Union[str, None],
    expected_status: int,
    testapp: TestApp,
    static_section: Dict[str, Any],
) -> None:
    """Ensure 'body' and 'file' not both present."""
    patch_body = {}
    if body:
        patch_body["body"] = body
    if file:
        patch_body["file"] = file
    patch_item(testapp, patch_body, static_section["uuid"], status=expected_status)


@pytest.mark.parametrize('field,value', [
    ('featured', True),
    ('announcement_type', 'info'),
    ('announcement_date', '2026-12-22'),
    ('display_order', 0),
    ('publish_at', '2026-12-22'),
    ('expire_at', '2026-12-31'),
])
def test_announcement_settings_rejected_for_page_sections(testapp, static_section, field, value):
    """Both POST and merged PATCH validation enforce the schema condition."""
    result = patch_item(testapp, {field: value}, static_section['uuid'], status=422)
    assert any(error['name'] == 'Schema: section_type' for error in result['errors'])
    post_item(testapp, {
        'identifier': 'invalid-announcement-setting',
        'consortia': static_section['consortia'],
        'section_type': 'Page Section',
        field: value,
    }, 'StaticSection', status=422)
    item = patch_item(testapp, {'section_type': 'Announcement', field: value}, static_section['uuid'])
    assert item[field] == value


@pytest.mark.parametrize('section_type', ['Page Section', 'Search Info Header', 'Item Page Header', 'Home Page Slide'])
def test_default_featured_false_remains_valid_for_other_section_types(testapp, static_section, section_type):
    item = patch_item(testapp, {'section_type': section_type, 'featured': False}, static_section['uuid'])
    assert item['section_type'] == section_type
    assert item['featured'] is False


def test_announcement_settings_must_be_cleared_when_changing_section_type(testapp, static_section):
    item = patch_item(testapp, {
        'section_type': 'Announcement',
        'featured': True,
        'announcement_type': 'info',
        'announcement_date': '2026-12-22',
        'display_order': 0,
        'publish_at': '2026-12-22',
        'expire_at': '2026-12-31',
    }, static_section['uuid'])
    patch_item(testapp, {'section_type': 'Page Section'}, item['uuid'], status=422)
    testapp.patch_json(
        item['@id'] + '?delete_fields=announcement_type,announcement_date,display_order,publish_at,expire_at',
        {'featured': False}, status=200,
    )
    response = patch_item(testapp, {'section_type': 'Page Section'}, item['uuid'])
    assert response['section_type'] == 'Page Section'
    assert response['featured'] is False


def test_static_section_revision_history_not_tracked(
    testapp: TestApp, static_section: Dict[str, Any]
) -> None:
    """StaticSection opts out of Postgres revision-history tracking."""
    testapp.get(f'/{static_section["uuid"]}/@@revision-history', status=404)


def test_announcement_schedule_patch_validation(testapp, static_section):
    """An edit to just one bound must validate against the stored other bound."""
    patch_item(testapp, {
        'section_type': 'Announcement',
        'publish_at': '2026-12-22T12:00:00Z',
        'expire_at': '2026-12-23T12:00:00Z',
    }, static_section['uuid'])
    patch_item(testapp, {'publish_at': '2026-12-24T12:00:00Z'}, static_section['uuid'], status=422)
    patch_item(testapp, {'expire_at': '2026-12-21T12:00:00Z'}, static_section['uuid'], status=422)


def test_calendar_publication_dates_can_be_saved_and_edited(testapp, static_section):
    item = patch_item(testapp, {
        'section_type': 'Announcement',
        'publish_at': '2026-12-31',
        'expire_at': '2026-12-31',
    }, static_section['uuid'])
    assert item['publish_at'] == item['expire_at'] == '2026-12-31'
    patch_item(testapp, {'expire_at': '2026-12-30'}, static_section['uuid'], status=422)
    patch_item(testapp, {'publish_at': '2027-01-01'}, static_section['uuid'], status=422)


def test_homepage_announcements_use_visitor_permissions(testapp, anontestapp, static_section, monkeypatch):
    """Page calculations must run as the visitor, outside the shared object cache."""
    from .. import announcements

    card = patch_item(testapp, {
        'section_type': 'Announcement',
        'status': 'public',
        'featured': True,
        'body': '<b>Published</b>',
        'options': {'filetype': 'html'},
    }, static_section['uuid'])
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
    archive = anontestapp.get('/announcements/').json
    assert archive['@type'][0] == 'AnnouncementsPage'
    assert len(archive['announcements']) == 2  # Active and expired, excluding future.
    assert 'announcements' not in testapp.get('/?frame=object').json
    assert len(principals) == 3
    redirect = anontestapp.get('/announcements', status=301)
    assert '/announcements/' in redirect.location


@pytest.mark.parametrize('status,member_allowed', [
    ('released', True), ('open-network', True), ('draft', False),
])
def test_restricted_announcements_follow_item_acl(testapp, static_section, status, member_allowed):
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
    }, static_section['uuid'])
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
        # publication filtering must keep restricted items for authorized users.
        search_results = [card] if permitted else []
        for archive in (False, True):
            assert select_announcements(search_results, archive=archive) == search_results


def test_featured_toggle_controls_homepage_without_hiding_archive(testapp, anontestapp, static_section, monkeypatch):
    from .. import announcements

    card = patch_item(testapp, {'section_type': 'Announcement', 'status': 'public'}, static_section['uuid'])
    assert card['featured'] is False
    monkeypatch.setattr(announcements, 'search', lambda context, request: {'@graph': [card]})
    for featured in (False, True, False):
        card = patch_item(testapp, {'featured': featured}, static_section['uuid'])
        assert len(anontestapp.get('/').json['announcements']) == int(featured)
        assert len(anontestapp.get('/announcements/').json['announcements']) == 1
