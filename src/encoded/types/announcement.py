from snovault import collection, load_schema
from snovault.schema_utils import VALIDATOR_REGISTRY

from .acl import ONLY_ADMIN_VIEW_ACL
from .static_section import StaticSection
from ..announcements import validate_announcement_links_and_banner, validate_announcement_schedule


VALIDATOR_REGISTRY['validate_announcement_schedule'] = validate_announcement_schedule
VALIDATOR_REGISTRY['validate_announcement_links_and_banner'] = validate_announcement_links_and_banner


@collection(
    name='announcements',
    unique_key='announcement:identifier',
    acl=ONLY_ADMIN_VIEW_ACL,
    properties={'title': 'Announcements', 'description': 'Portal announcements'},
)
class Announcement(StaticSection):
    item_type = 'announcement'
    schema = load_schema('encoded:schemas/announcement.json')
    # Reuse StaticSection behavior without making announcements a subtype in
    # search or collection membership. Both remain UserContent items.
    base_types = StaticSection.base_types
    embedded_list = []
