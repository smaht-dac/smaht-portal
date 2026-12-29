from typing import Any, Dict, List

import pytest
from snovault.loadxl import LOADXL_USER_UUID
from webtest.app import TestApp

from ..commands.load_static_sections import load_static_sections
from .utils import post_item


RST_FILE = '/docs/source/troubleshooting.rst'
MD_FILE = '/docs/public/about_introduction.md'


@pytest.fixture
def loading_user(testapp: TestApp) -> Dict[str, Any]:
    """The loader records itself as the user who made the change."""
    return post_item(testapp, {'uuid': LOADXL_USER_UUID, 'email': 'loader@example.org', 'first_name': 'Load',
                               'last_name': 'User'}, 'User')


@pytest.fixture
def inserts(loading_user: Dict[str, Any], test_consortium: Dict[str, Any]) -> List[Dict[str, Any]]:
    common = {'consortia': [test_consortium['uuid']], 'status': 'open', 'section_type': 'Page Section'}
    return [
        {**common, 'uuid': '10000000-0000-4000-8000-000000000001', 'identifier': 'edited', 'title': 'From repo',
         'file': RST_FILE, 'options': {'filetype': 'rst'}},
        {**common, 'uuid': '10000000-0000-4000-8000-000000000002', 'identifier': 'untouched', 'title': 'From repo',
         'file': RST_FILE, 'options': {'filetype': 'rst'}},
        {**common, 'uuid': '10000000-0000-4000-8000-000000000003', 'identifier': 'with-body', 'title': 'From repo',
         'body': '<Component />', 'options': {'filetype': 'jsx'}},
        {**common, 'uuid': '10000000-0000-4000-8000-000000000004', 'identifier': 'new', 'title': 'From repo',
         'file': MD_FILE, 'options': {'filetype': 'md'}},
    ]


def get_raw(testapp: TestApp, insert: Dict[str, Any]) -> Dict[str, Any]:
    return testapp.get(f"/{insert['uuid']}/?frame=raw&datastore=database").maybe_follow().json


def test_portal_edits_survive_a_deploy(testapp: TestApp, inserts: List[Dict[str, Any]]) -> None:
    edited, untouched, with_body, new = inserts
    html = '<div class="rst-container"><p>Edited</p></div>'
    stored = {key: value for key, value in edited.items() if key != 'file'}
    post_item(testapp, {**stored, 'title': 'Edited', 'body': html, 'options': {'filetype': 'html'}}, 'StaticSection')
    post_item(testapp, {**untouched, 'title': 'Old', 'file': MD_FILE}, 'StaticSection')
    post_item(testapp, {**with_body, 'body': '<Old />'}, 'StaticSection')

    assert load_static_sections(testapp, inserts) is None

    result = get_raw(testapp, edited)
    assert (result['title'], result['body'], result['options']['filetype']) == ('Edited', html, 'html')
    assert 'file' not in result
    # The sections after the edited one are still updated or created.
    assert get_raw(testapp, untouched)['file'] == RST_FILE
    assert get_raw(testapp, untouched)['title'] == 'From repo'
    assert get_raw(testapp, with_body)['body'] == '<Component />'
    assert get_raw(testapp, new)['file'] == MD_FILE


def test_section_without_content_in_inserts_is_kept(testapp: TestApp, inserts: List[Dict[str, Any]]) -> None:
    """Pipeline docs: the insert has neither body nor file, the text exists only in the database."""
    insert = {key: value for key, value in inserts[3].items() if key != 'file'}
    post_item(testapp, {**insert, 'body': '<p>Text</p>', 'options': {'filetype': 'html'}}, 'StaticSection')
    assert load_static_sections(testapp, [insert]) is None
    assert get_raw(testapp, insert)['options']['filetype'] == 'html'


def test_restored_section_is_loaded_again(testapp: TestApp, inserts: List[Dict[str, Any]]) -> None:
    post_item(testapp, {**inserts[0], 'title': 'Old'}, 'StaticSection')
    assert load_static_sections(testapp, inserts[:1]) is None
    assert get_raw(testapp, inserts[0])['title'] == 'From repo'
