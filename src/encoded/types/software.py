from typing import Any, Dict, Optional, List
from snovault.server_defaults import add_last_modified
from encoded_core.types.software import Software as CoreSoftware
from snovault import (
    collection,
    load_schema,
    Item as SnovaultItem,
)

from .submitted_item import SubmittedItem


@collection(
    name="software",
    unique_key="submitted_id",
    properties={
        "title": "Software",
        "description": "Listing of software for analyses",
    },
)
class Software(SubmittedItem, CoreSoftware):
    item_type = "software"
    schema = load_schema("encoded:schemas/software.json")
    embedded_list = []
    immutable_properties = ("title", "version")

    def _update(
        self, properties: Dict[str, Any], sheets: Optional[List] = None
    ) -> None:
        add_last_modified(properties)
        return SnovaultItem._update(self, properties, sheets)
