import hashlib
import json
import os
from typing import Any, Dict, Optional
from uuid import UUID, uuid4

from dcicutils.misc_utils import utc_now_str
from pyramid.httpexceptions import HTTPConflict, HTTPNotFound
from pyramid.threadlocal import get_current_request
from pyramid.view import view_config
from snovault import COLLECTIONS, CONNECTION, collection, calculated_property, load_schema
from encoded_core.types.user_content import (
    get_local_file_contents,
    get_remote_file_contents,
    StaticSection as CoreStaticSection,
)

from snovault.server_defaults import get_userid
from snovault.util import debug_log
from snovault.validation import ValidationFailure

from .acl import ONLY_ADMIN_VIEW_ACL
from .page import Page
from .user_content import UserContent

# Propsheets holding the content a section had before its last change, and the text
# admins prepare before publishing it. They are not regular properties because pages
# embed those, which would make the old or unpublished text public.
PREVIOUS_SHEET = 'previous'
DRAFT_SHEET = 'draft'  # empty when there is no draft
CONTENT_FIELDS = ('title', 'body', 'file', 'options')


@collection(
    name="static-sections",
    unique_key="static_section:identifier",
    acl=ONLY_ADMIN_VIEW_ACL,
    properties={
        "title": "Static Sections",
        "description": "Static Sections for the Portal",
    })
class StaticSection(UserContent, CoreStaticSection):
    item_type = "static_section"
    schema = load_schema("encoded:schemas/static_section.json")
    # Set directly on StaticSection, not on the shared abstract UserContent
    # base - scoping the opt-out here only. Static content is edited by
    # admins and rendered from current content only; retaining every
    # Postgres revision adds storage growth without useful audit value.
    track_revisions = False
    embedded_list = []

    def _update(self, properties: Optional[Dict[str, Any]], sheets: Optional[Dict] = None) -> None:
        # No properties when only a draft is saved.
        if properties is not None and self.item_type == StaticSection.item_type:
            current = self.propsheets.get('') or {}  # none yet while the item is being created
            previous = {field: current[field] for field in CONTENT_FIELDS if field in current}
            had_content = 'body' in previous or 'file' in previous
            if had_content and any(current.get(field) != properties.get(field) for field in CONTENT_FIELDS):
                previous['last_modified'] = current.get('last_modified')
                sheets = {**(sheets or {}), PREVIOUS_SHEET: previous}
            draft = self.propsheets.get(DRAFT_SHEET)
            if draft and all((draft.get(field) or '') == (properties.get(field) or '') for field in ('title', 'body')):
                sheets = {**(sheets or {}), DRAFT_SHEET: {}}  # published
        super()._update(properties, sheets=sheets)

    class Collection(UserContent.Collection):
        def get(self, name, default=None):
            item = super().get(name, None)
            if item is not None:
                return item
            # Preserve old announcement URLs. Normal item permissions and the
            # canonical-URL redirect still run after traversal.
            item = self.connection.get_by_unique_key('announcement:identifier', name)
            if item is None:
                try:
                    item = self.connection.get_by_uuid(UUID(name))
                except (ValueError, TypeError, AttributeError):
                    return default
            return item if item is not None and item.item_type == 'announcement' else default

    @calculated_property(schema={
        "title": "Content",
        "description": "Content for the page",
        "type": "string"
    })
    def content(self, request, body=None, file=None):
        # TODO: refactor pathing code in encoded-core so this can work in another repo
        if isinstance(body, str) or isinstance(body, dict) or isinstance(body, list):
            # Don't need to load in anything. We don't currently support dict/json body (via schema) but could in future.
            return body

        if isinstance(file, str):
            if file[0:4] == 'http' and '://' in file[4:8]:  # Remote File
                return get_remote_file_contents(file)
            else:  # Local File
                file_path = os.path.abspath(
                    os.path.dirname(os.path.realpath(__file__)) + "/../../.." + file)  # Go to top of repo, append file
                return get_local_file_contents(file_path)

        return None

    @calculated_property(schema={
        "title": "File Type",
        "description": "Type of file used for content",
        "type": "string"
    })
    def filetype(self, request, body=None, file=None, options=None):
        return CoreStaticSection.filetype(self, request, body=body, file=file, options=options)


@view_config(name='previous-version', context=StaticSection, request_method='GET', permission='edit')
@debug_log
def previous_version(context, request):
    """The content this section had before its last change, stored and rendered."""
    previous = context.propsheets.get(PREVIOUS_SHEET)
    if not previous:
        raise HTTPNotFound('This section has no previous version.')
    stored = {field: previous.get(field) for field in ('body', 'file', 'options')}
    return {
        **previous,
        'filetype': context.filetype(request, **stored),
        'content': context.content(request, body=stored['body'], file=stored['file']),
        'content_as_html': context.content_as_html(request, **stored),
    }


def get_draft(section: StaticSection) -> Dict[str, Any]:
    """Always from the database: saving a draft does not index the section."""
    return section.db_model.propsheets.get(DRAFT_SHEET) or {}


def live_digest(context: StaticSection, request) -> str:
    """
    Identifies the live text. The modification date does not: each deploy changes
    that, while the text of a repository file can change without it.
    """
    live = context.db_model.properties
    text = context.content(request, body=live.get('body'), file=live.get('file'))
    return hashlib.sha256(json.dumps([live.get('title') or '', text]).encode()).hexdigest()


def draft_state(context: StaticSection, request) -> Dict[str, Any]:
    draft, live = get_draft(context), live_digest(context, request)
    return {'live': live, 'draft': {**draft, 'live_changed': draft['base'] != live} if draft else None}


def check_draft_version(context: StaticSection, version: Optional[str]) -> None:
    if get_draft(context).get('version') != (version or None):
        raise HTTPConflict('Someone else saved, published or discarded a draft of this section after you opened it. '
                           'Copy your changes, close this window and edit again.')


def get_user_name() -> Optional[str]:
    request = get_current_request()
    user = request.registry[COLLECTIONS]['user'].get(str(get_userid()))
    names = [user.properties.get(field) for field in ('first_name', 'last_name')] if user else []
    return ' '.join(filter(None, names)) or None


@view_config(name='draft', context=StaticSection, request_method='GET', permission='edit')
@debug_log
def read_draft(context, request):
    """The unpublished text of this section, if any, and an identifier of its live text."""
    return draft_state(context, request)


@view_config(name='draft', context=StaticSection, request_method='PUT', permission='edit')
@debug_log
def save_draft(context, request):
    """
    Stores `title` and `body` without publishing them. `version` is the draft the
    text is based on, if any, and `live` the live text a first draft started from.
    """
    sent = request.json
    if not isinstance(sent, dict) or any(not isinstance(sent.get(field), str) for field in ('title', 'body', 'live')):
        raise ValidationFailure('body', 'Draft', 'title, body and live are required')
    check_draft_version(context, sent.get('version'))
    context.update(None, {DRAFT_SHEET: {
        'title': sent['title'],
        'body': sent['body'],
        'base': get_draft(context).get('base') or sent['live'],
        'version': str(uuid4()),
        'saved_by': get_user_name(),
        'date_saved': utc_now_str(),
    }})
    return draft_state(context, request)


@view_config(name='draft', context=StaticSection, request_method='DELETE', permission='edit')
@debug_log
def discard_draft(context, request):
    check_draft_version(context, request.params.get('version'))
    context.update(None, {DRAFT_SHEET: {}})
    return draft_state(context, request)


@view_config(name='section-drafts', context=Page, request_method='GET', permission='edit')
@debug_log
def section_drafts(context, request):
    """Who saved a draft of which section of this page, and when."""
    drafts = {}
    for uuid in context.properties.get('content', []):
        section = request.registry[CONNECTION].get_by_uuid(uuid)
        draft = get_draft(section) if isinstance(section, StaticSection) else None
        if draft:
            drafts[str(section.uuid)] = {field: draft[field] for field in ('saved_by', 'date_saved')}
    return {'drafts': drafts}
