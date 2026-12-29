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
