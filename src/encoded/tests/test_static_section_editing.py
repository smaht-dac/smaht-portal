"""Backend support for editing documentation in place: previous version, images, RST conversion."""
from typing import Any, Dict

import pytest
from webtest.app import TestApp

from ..types.user_content import post_process_rst_html
from .test_types_image import RED_DOT
from .utils import post_item


RST_FILE = '/docs/source/troubleshooting.rst'
EDITED = '<div class="rst-container"><h3>New text</h3></div>'


@pytest.fixture
def section(testapp: TestApp, test_consortium: Dict[str, Any]) -> Dict[str, Any]:
    return post_item(testapp, {
        'identifier': 'doc', 'title': 'Doc', 'consortia': [test_consortium['uuid']], 'status': 'open',
        'section_type': 'Page Section', 'file': RST_FILE, 'options': {'filetype': 'rst', 'initial_header_level': 2},
    }, 'StaticSection')


def edit(testapp: TestApp, section: Dict[str, Any], body: str = EDITED) -> Dict[str, Any]:
    options = {'filetype': 'html', 'initial_header_level': 2}
    return replace_content(testapp, section, {'title': 'Doc', 'body': body, 'options': options})


def replace_content(testapp: TestApp, section: Dict[str, Any], content: Dict[str, Any]) -> Dict[str, Any]:
    """
    What the editor does. A PATCH cannot swap `file` for `body`: the schema allows only one of them
    and is checked before `delete_fields` is applied.
    """
    stored = testapp.get(f"/{section['uuid']}/?frame=raw&datastore=database").maybe_follow().json
    kept = {key: value for key, value in stored.items() if key not in ('title', 'body', 'file', 'options')}
    return testapp.put_json(f"/{section['uuid']}/", {**kept, **content}).json['@graph'][0]


def test_no_previous_version_before_first_change(testapp: TestApp, section: Dict[str, Any]) -> None:
    testapp.get(f"{section['@id']}@@previous-version", status=404)
    testapp.patch_json(section['@id'], {'status': 'in review'})
    testapp.get(f"{section['@id']}@@previous-version", status=404)


def test_first_edit_can_be_reverted_to_the_file(testapp: TestApp, section: Dict[str, Any]) -> None:
    edited = edit(testapp, section)
    assert edited['content_as_html'] == EDITED
    assert 'file' not in edited

    previous = testapp.get(f"{section['@id']}@@previous-version").json
    assert previous['file'] == RST_FILE
    assert previous['filetype'] == 'rst'
    assert previous['content_as_html'] == section['content_as_html']

    restored = replace_content(testapp, section, {field: previous[field] for field in ('title', 'file', 'options')})
    assert restored['content_as_html'] == section['content_as_html']
    # Restoring is itself a change, so it can be undone too.
    assert testapp.get(f"{section['@id']}@@previous-version").json['body'] == EDITED


def test_only_the_last_version_is_kept(testapp: TestApp, section: Dict[str, Any]) -> None:
    edit(testapp, section)
    edit(testapp, section, EDITED.replace('New', 'Newer'))
    testapp.patch_json(section['@id'], {'status': 'in review'})
    assert testapp.get(f"{section['@id']}@@previous-version").json['body'] == EDITED


def test_previous_version_is_not_public(
    testapp: TestApp, anontestapp: TestApp, section: Dict[str, Any], test_consortium: Dict[str, Any]
) -> None:
    edit(testapp, section, EDITED.replace('New text', 'Secret'))
    edit(testapp, section)
    page = post_item(testapp, {'identifier': 'doc-page', 'title': 'Doc', 'status': 'open',
                               'consortia': [test_consortium['uuid']], 'content': [section['uuid']]}, 'Page')
    anontestapp.get(f"{section['@id']}@@previous-version", status=403)
    for path in (section['@id'], f"{section['@id']}?frame=object", f"/pages/{page['uuid']}/"):
        assert 'Secret' not in anontestapp.get(path).maybe_follow().text


@pytest.mark.parametrize('status,expected', [('open', 200), ('in review', 403)])
def test_visitors_see_images_of_open_sections(
    testapp: TestApp, anontestapp: TestApp, test_consortium: Dict[str, Any], status: str, expected: int
) -> None:
    image = post_item(testapp, {'consortia': [test_consortium['uuid']], 'status': status,
                                'attachment': {'download': 'doc-1-red-dot.png', 'href': RED_DOT}}, 'Image')
    anontestapp.get(f"/images/{image['uuid']}/@@download/attachment/doc-1-red-dot.png", status=expected)


@pytest.mark.parametrize('raw,expected', [
    ('<p>a <tt class="literal"><span>hh:mm</span> <span>ss</span></tt></p>', '<p>a <code>hh:mm ss</code></p>'),
    ('<p>one\ntwo <em>x</em>\n<em>y</em></p>\n<p>z</p>', '<p>one two <em>x</em> <em>y</em></p><p>z</p>'),
    ('<div class="section">\n<p>a</p>\n</div>\n<pre>x\n  y</pre>', '<p>a</p><pre>x\n  y</pre>'),
])
def test_rst_html_keeps_all_words(raw: str, expected: str) -> None:
    assert post_process_rst_html(raw) == expected


def save_draft(testapp: TestApp, section: Dict[str, Any], body: str, status: int = 200, **changes: Any) -> Dict[str, Any]:
    """Saves on top of the current draft, as an editor that was just opened does."""
    current = testapp.get(f"{section['@id']}@@draft").json
    sent = {'title': 'Doc', 'body': body, 'live': current['live'], 'version': (current['draft'] or {}).get('version')}
    return testapp.put_json(f"{section['@id']}@@draft", {**sent, **changes}, status=status).json


def test_draft_is_shared_but_not_live(
    testapp: TestApp, admin_user_app: TestApp, anontestapp: TestApp, section: Dict[str, Any], test_consortium: Dict[str, Any]
) -> None:
    page = post_item(testapp, {'identifier': 'doc-page', 'title': 'Doc', 'status': 'open',
                               'consortia': [test_consortium['uuid']], 'content': [section['uuid']]}, 'Page')
    drafts_url = f"/{page['uuid']}/@@section-drafts"
    assert testapp.get(f"{section['@id']}@@draft").json['draft'] is None
    assert testapp.get(drafts_url).maybe_follow().json['drafts'] == {}

    save_draft(admin_user_app, section, '<p>Secret</p>')
    draft = testapp.get(f"{section['@id']}@@draft").json['draft']
    assert (draft['body'], draft['saved_by'], draft['live_changed']) == ('<p>Secret</p>', 'Test Admin', False)
    assert testapp.get(drafts_url).maybe_follow().json['drafts'] == {
        section['uuid']: {'saved_by': 'Test Admin', 'date_saved': draft['date_saved']}
    }

    # The section still comes from its file, and there is nothing to go back to.
    assert testapp.get(f"{section['@id']}?frame=raw").json['file'] == RST_FILE
    testapp.get(f"{section['@id']}@@previous-version", status=404)
    for path in (section['@id'], f"{section['@id']}?frame=object", f"/pages/{page['uuid']}/"):
        assert 'Secret' not in anontestapp.get(path).maybe_follow().text
    anontestapp.get(f"{section['@id']}@@draft", status=403)
    anontestapp.put_json(f"{section['@id']}@@draft", {}, status=403)
    anontestapp.delete_json(f"{section['@id']}@@draft", status=403)
    anontestapp.get(f"/pages/{page['uuid']}/@@section-drafts", status=403)


def test_draft_does_not_replace_a_newer_one(testapp: TestApp, section: Dict[str, Any]) -> None:
    first = save_draft(testapp, section, '<p>One</p>')['draft']
    second = save_draft(testapp, section, '<p>Two</p>')['draft']
    for version in (None, first['version']):
        assert 'Someone else' in save_draft(testapp, section, '<p>Mine</p>', status=409, version=version)['detail']
    testapp.delete_json(f"{section['@id']}@@draft?version={first['version']}", status=409)
    assert testapp.get(f"{section['@id']}@@draft").json['draft']['body'] == '<p>Two</p>'
    testapp.delete_json(f"{section['@id']}@@draft?version={second['version']}")
    assert testapp.get(f"{section['@id']}@@draft").json['draft'] is None
    save_draft(testapp, section, '<p>Late</p>', status=409, version=second['version'])
    save_draft(testapp, section, 1, status=422)


def test_draft_is_kept_until_it_is_published(testapp: TestApp, section: Dict[str, Any]) -> None:
    save_draft(testapp, section, EDITED)
    testapp.patch_json(section['@id'], {'file': RST_FILE})  # what a deploy does
    assert testapp.get(f"{section['@id']}@@draft").json['draft']['live_changed'] is False
    edit(testapp, section, '<p>Someone else</p>')
    assert testapp.get(f"{section['@id']}@@draft").json['draft']['live_changed'] is True
    edit(testapp, section)
    assert testapp.get(f"{section['@id']}@@draft").json['draft'] is None
    assert testapp.get(f"{section['@id']}@@previous-version").json['body'] == '<p>Someone else</p>'
