from typing import List
from snovault import collection, load_schema
from snovault.util import debug_log, get_item_or_none
from encoded.validator_decorators import link_related_validator

from pyramid.view import view_config

from .submitted_item import (
    SUBMITTED_ITEM_ADD_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PUT_VALIDATORS,
    SubmittedItem,
)

from .base import (
    collection_add,
    item_edit,
    Item
)

from .utils import get_properties, get_property_for_validation

from ..item_utils import (
    item as item_utils,
    assay as assay_utils,
    analyte as analyte_utils
)

ASSAY_DEPENDENT = {
    "target_monomer_size": ["bulk_mas_iso_seq"]
}

# Assays whose RNA analytes are not required to have `rna_integrity_number`
# (single-cell ResolveOME RNA, where RIN is not measured per cell).
# NOTE: keep in step with RIN_EXEMPT_ASSAYS in submitr validators/analyte_rin_validator.py.
RIN_EXEMPT_ASSAYS = ["resolveome_rna"]

def _build_library_embedded_list():
    """Embeds for search on libraries."""
    return [
        "analytes.molecule",
        "library_preparation.strand",
    ]


@collection(
    name="libraries",
    unique_key="submitted_id",
    properties={
        "title": "Libraries",
        "description": "Sequencing libraries",
    },
)
class Library(SubmittedItem):
    item_type = "library"
    schema = load_schema("encoded:schemas/library.json")
    embedded_list = _build_library_embedded_list()

    class Collection(Item.Collection):
        pass

@link_related_validator
def validate_molecule_specific_assay_on_add(context, request):
    """Check that analyte.molecule includes the correct molecule for molecule-specific assays."""
    if 'force_pass' in request.query_string:
        return
    data = request.json
    return check_molecule_specific_assay(request, data['analytes'], data['assay'])
    

@link_related_validator
def validate_molecule_specific_assay_on_edit(context, request):
    """Check that analyte.molecule includes the correct molecule for molecule-specific assays."""
    if 'force_pass' in request.query_string:
        return
    existing_properties = get_properties(context)
    properties_to_update = get_properties(request)
    analytes = get_property_for_validation('analytes', existing_properties, properties_to_update)
    assay = get_property_for_validation('assay', existing_properties, properties_to_update)
    return check_molecule_specific_assay(request, analytes, assay)


def check_molecule_specific_assay(request, analytes: List[str], assay: str):
    """Check that analyte.molecule includes the correct molecule for molecule-specific assays.
    
    The assays with `valid_molecules` property may need to be updated as new techologies come out 
    or are added to the portal.
    """
    molecules = []
    for analyte in analytes:
        molecules += analyte_utils.get_molecule(
            get_item_or_none(request, analyte, 'analytes')
        )
    assay_item = get_item_or_none(request, assay, 'assays')
    valid_molecules = assay_utils.get_valid_molecules(assay_item)
    if valid_molecules:
        overlap = list(set(molecules) & set(valid_molecules))
        if not overlap:
            msg = f"Assay {assay} is specific to molecules: {valid_molecules}."
            return request.errors.add('body', 'Library: invalid links', msg)
    return request.validated.update({})


def validate_assay_specific_properties_on_add(context, request):
    """Check that assay is appropriate for assay-specific properties on add."""
    if 'force_pass' in request.query_string:
        return
    data = request.json
    all_property_keys = [key for key in data.keys()]
    assay = data["assay"]
    return check_assay_specific_properties(request, assay, all_property_keys)

    
def validate_assay_specific_properties_on_edit(context, request):
    """Check that assay is appropriate for assay-specific properties on edit."""
    if 'force_pass' in request.query_string:
        return
    existing_properties = get_properties(context)
    properties_to_update = get_properties(request)
    all_property_keys = list(set().union(existing_properties.keys(), properties_to_update.keys()))
    assay = get_property_for_validation('assay', existing_properties, properties_to_update)
    return check_assay_specific_properties(request, assay, all_property_keys)


def check_assay_specific_properties(request, assay: str, properties: List[str]):
    """Check that assay is appropriate for assay-specific properties.
    
    Assay-specific properties are in `ASSAY_DEPENDENT`
    """
    for key in ASSAY_DEPENDENT.keys():
        if key in properties:
            assay_id = item_utils.get_identifier(
                get_item_or_none(request, assay, 'assays')
            )
            if assay_id not in ASSAY_DEPENDENT[key]:
                msg = f"Property {key} not compatible with assay {assay_id}. Valid for assays {', '.join(ASSAY_DEPENDENT[key])}"
                return request.errors.add('body', 'Library: invalid property value', msg)
    return request.validated.update({})


# NOTE: Do not add a POST (add) version of this validator. RIN on linked Analytes is only
# reliable after loadxl's second pass. loadxl (used for submissions and inserts) first
# POSTs each item with only its required and identifying fields, so an Analyte created in
# the same load has no `rna_integrity_number` yet when its Library is POSTed, and a POST
# check would reject valid submissions. loadxl then PATCHes every item with its full
# contents (Analytes before Libraries), and this validator runs on that PATCH.
@link_related_validator
def validate_rna_integrity_number_on_edit(context, request):
    """Check that RNA analytes have `rna_integrity_number` unless the assay is exempt on edit."""
    if 'force_pass' in request.query_string:
        return
    existing_properties = get_properties(context)
    properties_to_update = get_properties(request)
    analytes = get_property_for_validation('analytes', existing_properties, properties_to_update)
    assay = get_property_for_validation('assay', existing_properties, properties_to_update)
    return check_rna_integrity_number(request, analytes or [], assay)


def check_rna_integrity_number(request, analytes: List[str], assay: str):
    """Check that all RNA analytes linked to the library have `rna_integrity_number`.

    RIN lives on Analyte, but the assay lives on Library, so this is enforced here.
    Assays in `RIN_EXEMPT_ASSAYS` (e.g. single-cell ResolveOME RNA) are exempt.
    """
    assay_id = item_utils.get_identifier(
        get_item_or_none(request, assay, 'assays') or {}
    )
    if assay_id in RIN_EXEMPT_ASSAYS:
        return request.validated.update({})
    
    missing = []
    for analyte in analytes:
        analyte_item = get_item_or_none(request, analyte, 'analytes') or {}
        if (
            "RNA" in analyte_utils.get_molecule(analyte_item)
            and analyte_utils.get_rna_integrity_number(analyte_item) is None
        ):
            missing.append(item_utils.get_submitted_id(analyte_item) or analyte)
    if missing:
        msg = (
            f"Property rna_integrity_number is required for RNA analytes used with"
            f" assay {assay_id}: {', '.join(missing)}"
        )
        return request.errors.add('body', 'Library: invalid links', msg)
    return request.validated.update({})


LIBRARY_ADD_VALIDATORS = SUBMITTED_ITEM_ADD_VALIDATORS + [
    validate_molecule_specific_assay_on_add,
    validate_assay_specific_properties_on_add,
]

@view_config(
    context=Library.Collection,
    permission='add',
    request_method='POST',
    validators=LIBRARY_ADD_VALIDATORS,
)
@debug_log
def library_add(context, request, render=None):
    return collection_add(context, request, render)


LIBRARY_EDIT_PATCH_VALIDATORS = SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS + [
    validate_molecule_specific_assay_on_edit,
    validate_assay_specific_properties_on_edit,
    validate_rna_integrity_number_on_edit,
]

LIBRARY_EDIT_PUT_VALIDATORS = SUBMITTED_ITEM_EDIT_PUT_VALIDATORS + [
    validate_molecule_specific_assay_on_edit,
    validate_assay_specific_properties_on_edit,
    validate_rna_integrity_number_on_edit,
]

@view_config(
    context=Library,
    permission='edit',
    request_method='PUT',
    validators=LIBRARY_EDIT_PUT_VALIDATORS,
)
@view_config(
    context=Library,
    permission='edit',
    request_method='PATCH',
    validators=LIBRARY_EDIT_PATCH_VALIDATORS,
)
@debug_log
def library_edit(context, request, render=None):
    return item_edit(context, request, render)
