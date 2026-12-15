"""Protect established property values from non-admin changes.

Item classes can declare `immutable_properties`, a tuple of property names.
Once such a property has a value on an existing item, only callers holding
the `edit_immutable_properties` permission (granted to admins through the
root ACL) may change or remove it. The following remain allowed for everyone:

    - creating items (POST is never validated here)
    - setting a property that was previously unset
    - re-submitting an unchanged value

This exists because, for items keyed only by `submitted_id`, a PATCH that
keeps the `submitted_id` but changes what it stands for (e.g. a Software
`version`) silently changes the meaning of everything linked to the item.
Loadxl's second round PATCHes every row, including rows just created, so the
rule must be per-property rather than a lock on the whole item type.
"""
from typing import Any, Dict, Iterable, List, Tuple

import structlog
from pyramid.request import Request
from snovault import Item

log = structlog.getLogger(__name__)

EDIT_IMMUTABLE_PROPERTIES_PERMISSION = "edit_immutable_properties"
IMMUTABLE_PROPERTY_CHANGE_ERROR = "Immutable Property Change"


def get_immutable_properties(context: Item) -> Tuple[str, ...]:
    """Get the immutable properties declared on the item class."""
    return tuple(getattr(context, "immutable_properties", ()) or ())


def is_value_set(value: Any) -> bool:
    """Treat missing, null, empty string and empty list as unset."""
    return value is not None and value != "" and value != []


def normalize_value(value: Any) -> Any:
    """Make values comparable regardless of JSON round trips (90 vs 90.0)."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, list):
        return sorted((normalize_value(item) for item in value), key=repr)
    return value


def get_final_properties(
    existing: Dict[str, Any], request: Request
) -> Dict[str, Any]:
    """Get properties the item will have after the edit.

    PUT replaces the properties. PATCH merges into the existing properties and
    then removes any properties named in the `delete_fields` query parameter.
    Computed here, rather than read from `request.validated`, so the result
    does not depend on validator order.
    """
    update = request.json or {}
    if request.method == "PUT":
        return dict(update)
    final = {**existing, **update}
    for field in (request.params.get("delete_fields") or "").split(","):
        final.pop(field.strip(), None)
    return final


def get_changed_immutable_properties(
    properties: Iterable[str],
    existing: Dict[str, Any],
    final: Dict[str, Any],
) -> List[str]:
    """Get properties with an established value that the edit would change."""
    return [
        name
        for name in properties
        if is_value_set(existing.get(name))
        and normalize_value(existing[name]) != normalize_value(final.get(name))
    ]


def validate_immutable_properties_on_edit(context: Item, request: Request) -> None:
    """Reject non-admin PUT/PATCH that changes an established immutable property.

    Not for POST validators, and not for the indexer's check-only GET.
    """
    properties = get_immutable_properties(context)
    if not properties:
        return
    existing = context.upgrade_properties()
    final = get_final_properties(existing, request)
    changed = get_changed_immutable_properties(properties, existing, final)
    if not changed:
        return
    item_type = context.type_info.name
    if request.has_permission(EDIT_IMMUTABLE_PROPERTIES_PERMISSION, context):
        log.warning(
            "immutable_property_override",
            item_type=item_type,
            uuid=str(context.uuid),
            properties=changed,
            user=request.remote_user,
        )
        return
    identifier = existing.get("submitted_id") or str(context.uuid)
    request.errors.add(
        "body",
        f"{item_type}: {IMMUTABLE_PROPERTY_CHANGE_ERROR}",
        f"Cannot change or remove {', '.join(changed)} of existing {item_type}"
        f" {identifier} once set, because linked items refer to it. Only an admin"
        " may change it; otherwise create a new item with a new submitted_id.",
    )
