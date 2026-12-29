import os
from typing import Any, Dict, Optional
from uuid import UUID

from pyramid.httpexceptions import HTTPNotFound
from pyramid.view import view_config
from snovault import collection, calculated_property, load_schema
from encoded_core.types.user_content import (
    get_local_file_contents,
    get_remote_file_contents,
    StaticSection as CoreStaticSection,
)

from snovault.util import debug_log

from .acl import ONLY_ADMIN_VIEW_ACL
from .user_content import UserContent

# Propsheet holding the content a section had before its last change. It is not a
# regular property because pages embed those, which would publish the old text.
PREVIOUS_SHEET = 'previous'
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

    def _update(self, properties: Dict[str, Any], sheets: Optional[Dict] = None) -> None:
        if self.item_type == StaticSection.item_type:
            current = self.propsheets.get('') or {}  # none yet while the item is being created
            previous = {field: current[field] for field in CONTENT_FIELDS if field in current}
            had_content = 'body' in previous or 'file' in previous
            if had_content and any(current.get(field) != properties.get(field) for field in CONTENT_FIELDS):
                previous['last_modified'] = current.get('last_modified')
                sheets = {**(sheets or {}), PREVIOUS_SHEET: previous}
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
