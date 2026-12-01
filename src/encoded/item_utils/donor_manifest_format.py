"""Pure formatting rules for the canonical donor manifest TSV.

This module is the single source of truth for the donor-manifest column set and
cell conventions. It is imported by both the offline CLI
(``encoded.commands.create_bulk_donor_manifest``) and the on-demand
``/donor-manifest/`` endpoint (``encoded.donor_manifest``), so the two cannot
drift. It deliberately has **no** pandas, Pyramid or Elasticsearch dependency so
it is safe to import in the web request path.

Cell conventions (the published "bulk donor manifest" contract):

* header row only (no comment rows), tab separated, LF line endings;
* column names are ``<ItemType>.<property>`` with unit suffixes for some
  columns (``CHANGED_COLUMNS``);
* an array of strings is joined with ``;``;
* when a donor has several items of one child type, each column's per-item
  values are joined with ``|`` (``NA`` for an item that lacks the value);
* a missing/empty value, or a type with no items, is ``NA``;
* an integer age of 89 (the de-identification cap) is ``89+``;
* embedded newlines collapse to a single space.

Neither ``;`` nor ``|`` is escaped in free text.
"""

from typing import Any, Callable, Dict, List, Optional

PUBLIC_ITEM_TYPES = ["Donor"]  # Top level item must be first - i.e. Donor
PROTECTED_ITEM_TYPES = [  # Top level item must be first - i.e. ProtectedDonor
    "ProtectedDonor",
    "Demographic",
    "DeathCircumstances",
    "MedicalHistory",
    "TissueCollection",
    "FamilyHistory",
    "MedicalTreatment",
    "Diagnosis",
    "Exposure",
]

IGNORED_PROPERTIES = [
    "accession",
    "alternate_accessions",
    "consortia",
    "date_created",
    "eligibility",
    "last_modified",
    "protocols",
    "schema_version",
    "status",
    "submission_centers",
    "submitted_by",
    "submitted_id",
    "tags",
    "tpc_submitted",
    "uuid",
]

CHANGED_COLUMNS = {
    "DeathCircumstances.death_pronounced_interval": "DeathCircumstances.death_pronounced_interval_h",
    "DeathCircumstances.ventilator_time": "DeathCircumstances.ventilator_time_h",
    "MedicalHistory.height": "MedicalHistory.height_m",
    "MedicalHistory.weight": "MedicalHistory.weight_kg",
    "TissueCollection.ischemic_time": "TissueCollection.ischemic_time_h",
    "TissueCollection.recovery_interval": "TissueCollection.recovery_interval_min",
    "TissueCollection.refrigeration_prior_to_procurement_time": "TissueCollection.refrigeration_prior_to_procurement_time_h",
    "Exposure.cessation_duration": "Exposure.cessation_duration_y",
    "Exposure.duration": "Exposure.duration_y",
}

NA = "NA"
LIST_DELIMITER = ";"
ITEM_DELIMITER = "|"
FORMULA_INJECTION_LEAD_CHARS = ("=", "+", "-", "@")

# Optional per-string transformation applied to submitter free text (leaf values only).
StringGuard = Callable[[str], str]


def neutralize_formula_injection(value: Any) -> Any:
    """Prefix a *string* that a spreadsheet would read as a formula with an apostrophe.

    Only string values are touched: numbers such as ``0`` or ``-1`` are returned
    unchanged, as are the ``NA`` placeholder and anything not starting with
    ``=``, ``+``, ``-`` or ``@`` (CWE-1236).
    """
    if isinstance(value, str) and value and value[0] in FORMULA_INJECTION_LEAD_CHARS:
        return "'" + value
    return value


def format_capped_age(value: Any) -> Any:
    """Represent the de-identification age cap (89) as '89+' in manifests."""
    if value == 89:
        return "89+"
    return value


VALUE_TRANSFORMS = {
    "Donor.age": format_capped_age,
    "ProtectedDonor.age": format_capped_age,
}


def sanitize_text_value(value: Any) -> Any:
    """Collapse embedded newlines so each manifest record stays on one line."""
    if isinstance(value, str):
        return value.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
    return value


def modify_properties(properties: List[str]) -> List[str]:
    """Modify property names based on CHANGED_COLUMNS mapping."""
    return [CHANGED_COLUMNS.get(prop, prop) for prop in properties]


def get_kept_properties(schemas: Dict[str, Any], public: bool = False) -> List[str]:
    """Get properties that are included in the bulk manifest from the schema."""
    all_kept_properties = []
    item_types = PUBLIC_ITEM_TYPES if public else PROTECTED_ITEM_TYPES
    for item_type in item_types:
        kept_properties = []
        if item_type == PUBLIC_ITEM_TYPES[0] or item_type == PROTECTED_ITEM_TYPES[0]:
            kept_properties += [f"{item_type}.accession"]
        kept_properties += [
            f"{item_type}.{prop}"
            for prop in schemas[item_type]["properties"].keys()
            if prop not in IGNORED_PROPERTIES
            and "calculatedProperty" not in schemas[item_type]["properties"][prop]
            and "linkTo" not in schemas[item_type]["properties"][prop]
        ]
        all_kept_properties += kept_properties
    return all_kept_properties


def _guarded(value: Any, guard: Optional[StringGuard]) -> Any:
    if guard is not None and isinstance(value, str):
        return guard(value)
    return value


def render_property_value(
    orig_col: str, value: Any, string_guard: Optional[StringGuard] = None
) -> Any:
    """Render one item's value for ``orig_col`` (``NA`` when empty).

    ``string_guard`` (e.g. formula neutralization) is applied to each string
    leaf *before* any repeated-field joining, so it can never be bypassed by a
    value that is not first in a joined cell, and it never touches numbers.
    """
    if isinstance(value, list):
        value = LIST_DELIMITER.join(
            str(_guarded(sanitize_text_value(element), string_guard)) for element in value
        )
    else:
        value = sanitize_text_value(value)
        if orig_col in VALUE_TRANSFORMS:
            value = VALUE_TRANSFORMS[orig_col](value)
        value = _guarded(value, string_guard)
    if value or value == 0:
        return value
    return NA


def format_item_columns(
    item_type: str,
    kept_properties: List[str],
    results: List[Dict[str, Any]],
    string_guard: Optional[StringGuard] = None,
) -> Dict[str, Any]:
    """Return ``{output column name: cell}`` for every kept column of ``item_type``.

    ``results`` are the (already ordered) items of that type belonging to one
    donor: no items gives ``NA`` everywhere, one item gives its plain values and
    several items give ``|``-joined values positionally aligned across columns.
    """
    cells: Dict[str, Any] = {}
    prefix = f"{item_type}."
    for column in kept_properties:
        if not column.startswith(prefix):
            continue
        sub = column[len(prefix):]
        out_col = CHANGED_COLUMNS.get(column, column)
        if len(results) > 1:
            values = []
            for hit in results:
                if sub in hit:
                    rendered = render_property_value(column, hit[sub], string_guard)
                    values.append(str(rendered))
                else:
                    values.append(NA)
            cells[out_col] = ITEM_DELIMITER.join(values)
        elif len(results) == 1 and sub in results[0]:
            cells[out_col] = render_property_value(column, results[0][sub], string_guard)
        else:
            cells[out_col] = NA
    return cells
