from typing import List, Dict, Any, Optional

from snovault import collection, load_schema, calculated_property
from snovault.util import debug_log, get_item_or_none
from pyramid.view import view_config
from pyramid.request import Request
from encoded.validator_decorators import link_related_validator

from .base import (
    collection_add,
    item_edit,
    Item
)
from .utils import (
    get_properties,
    get_property_for_validation,
)
from .submitted_item import (
    SUBMITTED_ITEM_ADD_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PUT_VALIDATORS,
)
from .sample_source import SampleSource
from ..item_utils import (
    tissue as tissue_utils,
    tissue_sample as tissue_sample_utils,
    pathology_report as pathology_report_utils,
    donor as donor_utils,
    item as item_utils,
    ontology_term as ot_utils,
)

from ..item_utils.utils import (
    RequestHandler,
    get_property_value_from_identifier,
    get_property_values,
)

def _build_tissue_embedded_list() -> List[str]:
    return [
        "donor.external_id",
        "donor.sex",
        "donor.age",
        "donor.status",
        "donor.protected_donor",
        "donor.study",
        "donor.tags",
        "donor.donor_groups",
        "uberon_id.identifier",
        "uberon_id.grouping_term",
        "uberon_id.description",
        "uberon_id.internal_code",
        "uberon_id.standardized_recovery_description",
    ]


@collection(
    name="tissues",
    unique_key="submitted_id",
    properties={
        "title": "Tissues",
        "description": "Tissues collected from an individual",
    },
)
class Tissue(SampleSource):
    item_type = "tissue"
    schema = load_schema("encoded:schemas/tissue.json")
    embedded_list = _build_tissue_embedded_list()

    rev = {
        "tissue_samples": ("TissueSample", "sample_sources")
    }

    class Collection(Item.Collection):
        pass

    @calculated_property(
        schema={
            "title": "Tissue Samples",
            "description": "Tissue samples derived from this tissue",
            "type": "array",
            "items": {
                "type": "string",
                "linkTo": "TissueSample",
            },
        },
    )
    def tissue_samples(self, request: Request) -> Optional[List[str]]:
        result = self.rev_link_atids(request, "tissue_samples")
        if result:
            return result
        return

    @calculated_property(
        schema={
            "title": "Pathology Summary",
            "description": (
                "Findings aggregated from pathology reports covering this tissue's"
                " samples, via Tissue -> TissueSample -> PathologyReport."
            ),
            "type": "object",
            "properties": {
                "autolysis_score": {
                    "title": "Autolysis Score",
                    "description": "Highest autolysis score across pathology reports for this tissue.",
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 3,
                },
                "non_target_tissue_present": {
                    "title": "Non-Target Tissue Present",
                    "type": "boolean",
                },
                "pathologic_finding_present": {
                    "title": "Pathologic Finding Present",
                    "type": "boolean",
                },
                "target_tissue_percentage": {
                    "title": "Target Tissue Percentage",
                    "description": "Highest target tissue percentage band across pathology reports for this tissue.",
                    "type": "string",
                    "enum": pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER,
                },
                "target_tissues": {
                    "title": "Target Tissues",
                    "description": (
                        "Per-subtype target tissue data aggregated across pathology reports for"
                        " this tissue (e.g. Endocardium/Myocardium/Epicardium for a Heart tissue),"
                        " one entry per distinct subtype actually reported. Only present for"
                        " tissues with NonBrainPathologyReport data; BrainPathologyReport has no"
                        " target_tissues concept."
                    ),
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "subtype": {
                                "title": "Target Tissue Subtype",
                                "type": "string",
                            },
                            "percentage": {
                                "title": "Target Tissue Percentage",
                                "type": "string",
                                "enum": pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER,
                            },
                            "autolysis_score": {
                                "title": "Autolysis Score",
                                "type": "integer",
                                "minimum": 0,
                                "maximum": 3,
                            },
                        },
                    },
                },
                "non_target_tissue_percentage": {
                    "title": "Non-Target Tissue Percentage",
                    "description": "Highest non-target tissue percentage band across pathology reports for this tissue.",
                    "type": "string",
                    "enum": pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER,
                },
                "non_target_tissues": {
                    "title": "Non-Target Tissues",
                    "description": (
                        "Per-subtype non-target tissue data aggregated across pathology reports for"
                        " this tissue (e.g. Fibroadipose/Lymphoid/Other), one entry per distinct"
                        " subtype actually reported. Only present for tissues with"
                        " NonBrainPathologyReport data; BrainPathologyReport has no non_target_tissues"
                        " concept. Unlike target_tissues, there's no per-subtype autolysis_score here"
                        " (non_target_tissues entries don't carry one)."
                    ),
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "subtype": {
                                "title": "Non-Target Tissue Subtype",
                                "type": "string",
                            },
                            "percentage": {
                                "title": "Non-Target Tissue Percentage",
                                "type": "string",
                                "enum": pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER,
                            },
                        },
                    },
                },
                "histology_images": {
                    "title": "Histology Images",
                    "type": "array",
                    "items": {
                        "type": "string",
                        "linkTo": "HistologyImage",
                    },
                },
                "brain_findings": {
                    "title": "Brain Neuropathology Findings",
                    "description": (
                        "Per-category neuropathology finding presence/description aggregated"
                        " across pathology reports for this tissue (e.g. Vascular,"
                        " Neurodegenerative). Only present for tissues with BrainPathologyReport"
                        " data; NonBrainPathologyReport's equivalent concept is"
                        " pathologic_finding_present."
                    ),
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "category": {
                                "title": "Finding Category",
                                "type": "string",
                            },
                            "present": {
                                "title": "Present",
                                "type": "boolean",
                            },
                            "description": {
                                "title": "Description",
                                "type": "string",
                            },
                        },
                    },
                },
                "brain_staging": {
                    "title": "Brain Neurodegenerative Staging",
                    "description": (
                        "Neurodegenerative disease staging/severity scores, aggregated (max per"
                        " field) across pathology reports for this tissue. Only present for"
                        " tissues with BrainPathologyReport data."
                    ),
                    "type": "object",
                    "properties": {
                        "abc_score_A": {"title": "ABC Score A", "type": "integer"},
                        "abc_score_B": {"title": "ABC Score B", "type": "integer"},
                        "abc_score_C": {"title": "ABC Score C", "type": "integer"},
                        "cerad_score": {"title": "CERAD", "type": "integer"},
                        "ad_neuropathologic_change_level": {
                            "title": "AD Neuropathologic Change",
                            "type": "string",
                            "enum": pathology_report_utils.BRAIN_STAGING_ORDINAL_ORDERS[
                                "ad_neuropathologic_change_level"
                            ],
                        },
                        "braak_pd": {"title": "Braak PD", "type": "integer"},
                        "small_vessel_disease": {
                            "title": "Small Vessel Disease",
                            "type": "string",
                            "enum": pathology_report_utils.BRAIN_STAGING_ORDINAL_ORDERS["small_vessel_disease"],
                        },
                        "braak_and_braak_ad": {
                            "title": "Braak & Braak AD",
                            "type": "string",
                            "enum": pathology_report_utils.BRAIN_STAGING_ORDINAL_ORDERS["braak_and_braak_ad"],
                        },
                        "thal": {"title": "Thal", "type": "integer"},
                        "caa_vonsattel": {"title": "CAA VonSattel", "type": "integer"},
                        "mckeith": {"title": "McKeith", "type": "integer"},
                        "vonsattel_hd": {"title": "VonSattel HD", "type": "integer"},
                    },
                },
                "brain_diagnosis": {
                    "title": "Brain Diagnosis Summary",
                    "description": (
                        "Review outcome and free-text diagnosis/notes from each pathology report"
                        " covering this tissue. Only present for tissues with BrainPathologyReport"
                        " data."
                    ),
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "outcome": {
                                "title": "Outcome",
                                "type": "string",
                                "enum": ["Acceptable", "Unacceptable"],
                            },
                            "final_neuropathological_diagnosis": {
                                "title": "Final Neuropathological Diagnosis",
                                "type": "string",
                            },
                            "additional_notes": {
                                "title": "Additional Notes",
                                "type": "string",
                            },
                            "unacceptable_description": {
                                "title": "Unacceptable Description",
                                "type": "string",
                            },
                        },
                    },
                },
            },
        },
    )
    def pathology_summary(self, request: Request) -> Optional[Dict[str, Any]]:
        """Roll up pathology report findings for this tissue's samples.

        Walks the Tissue -> TissueSample -> PathologyReport rev-link chain
        (no forward link exists for this), since PathologyReport data isn't
        submitted against Tissue directly.
        """
        request_handler = RequestHandler(request=request)
        tissue_sample_atids = self.rev_link_atids(request, "tissue_samples")
        if not tissue_sample_atids:
            return None
        tissue_samples = request_handler.get_items(tissue_sample_atids)
        pathology_report_atids = get_property_values(
            tissue_samples, tissue_sample_utils.get_pathology_reports
        )
        if not pathology_report_atids:
            return None
        pathology_reports = request_handler.get_items(pathology_report_atids)
        if not pathology_reports:
            return None

        # A BrainPathologyReport covers the whole brain and links every
        # region's TissueSample, so a brain-region Tissue takes only its own
        # region's score (see get_tissue_autolysis_score), not the brain-wide max.
        # tissue_type's code (from the ontology term) first, not external_id's
        # own protocol code: the reports hang off separate pathology Tissues
        # (e.g. SMHT001-3AP) sharing a region's ontology term (3AK - Brain,
        # Frontal Lobe), and are shown under that region's tissue_type.
        tissue_code = tissue_utils.get_tissue_type_code(
            self.properties, request_handler=request_handler
        ) or tissue_utils.get_protocol_id(self.properties)
        autolysis_scores = [
            score
            for score in (
                pathology_report_utils.get_tissue_autolysis_score(report, tissue_code=tissue_code)
                for report in pathology_reports
            )
            if score is not None
        ]
        non_target_flags = [
            flag
            for flag in (
                pathology_report_utils.has_non_target_tissue_presence(report)
                for report in pathology_reports
            )
            if flag is not None
        ]
        finding_flags = [
            flag
            for flag in (
                pathology_report_utils.has_pathologic_finding(report)
                for report in pathology_reports
            )
            if flag is not None
        ]
        target_tissue_bands = [
            band
            for band in (
                pathology_report_utils.get_target_tissue_percentage(report)
                for report in pathology_reports
            )
            if band is not None
        ]
        non_target_tissue_bands = [
            band
            for band in (
                pathology_report_utils.get_non_target_tissue_percentage(report)
                for report in pathology_reports
            )
            if band is not None
        ]
        histology_images = get_property_values(
            pathology_reports, pathology_report_utils.get_histology_images
        )

        # Per-subtype breakdown (e.g. Endocardium/Myocardium/Epicardium for a
        # Heart tissue) -- unlike target_tissue_percentage above, which
        # collapses every subtype down to one highest band, this keeps each
        # subtype's own percentage/autolysis_score separate. A Tissue can
        # rev-link more than 1 TissueSample (e.g. Fixed + Frozen), each with
        # its own PathologyReport, so the same subtype can appear in more
        # than one report -- aggregated here by taking the max percentage
        # band and max autolysis_score per subtype, same convention as the
        # scalar fields' own max-across-reports collapsing above.
        target_tissue_subtype_entries = get_property_values(
            pathology_reports, pathology_report_utils.get_target_tissue_subtypes
        )
        target_tissues_by_subtype: Dict[str, Dict[str, Any]] = {}
        for entry in target_tissue_subtype_entries:
            subtype = entry.get("subtype")
            if not subtype:
                continue
            bucket = target_tissues_by_subtype.setdefault(
                subtype, {"subtype": subtype, "percentage": None, "autolysis_score": None}
            )
            percentage = entry.get("percentage")
            if percentage in pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER and (
                bucket["percentage"] is None
                or pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER.index(percentage)
                > pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER.index(bucket["percentage"])
            ):
                bucket["percentage"] = percentage
            autolysis_score = entry.get("autolysis_score")
            if autolysis_score is not None and (
                bucket["autolysis_score"] is None or autolysis_score > bucket["autolysis_score"]
            ):
                bucket["autolysis_score"] = autolysis_score
        target_tissues = list(target_tissues_by_subtype.values()) or None

        # Same per-subtype max-band aggregation as target_tissues above, but
        # for non_target_tissues -- no autolysis_score bucket at all here,
        # since a non_target_tissues entry has no such field to aggregate
        # (see get_non_target_tissue_subtypes's own docstring).
        non_target_tissue_subtype_entries = get_property_values(
            pathology_reports, pathology_report_utils.get_non_target_tissue_subtypes
        )
        non_target_tissues_by_subtype: Dict[str, Dict[str, Any]] = {}
        for entry in non_target_tissue_subtype_entries:
            subtype = entry.get("subtype")
            if not subtype:
                continue
            bucket = non_target_tissues_by_subtype.setdefault(
                subtype, {"subtype": subtype, "percentage": None}
            )
            percentage = entry.get("percentage")
            if percentage in pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER and (
                bucket["percentage"] is None
                or pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER.index(percentage)
                > pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER.index(bucket["percentage"])
            ):
                bucket["percentage"] = percentage
        non_target_tissues = list(non_target_tissues_by_subtype.values()) or None

        # Brain-specific rollups -- both [] on every non-brain tissue (their
        # reports carry none of these fields, see get_brain_findings/
        # get_brain_staging_scores's own docstrings), collapsed the same
        # max-/OR-across-reports way as autolysis_score/target_tissues above.
        brain_findings = pathology_report_utils.get_merged_brain_findings(
            [pathology_report_utils.get_brain_findings(report) for report in pathology_reports]
        ) or None
        brain_staging = pathology_report_utils.get_max_brain_staging_scores(
            [pathology_report_utils.get_brain_staging_scores(report) for report in pathology_reports]
        ) or None
        brain_diagnosis = [
            summary
            for summary in (
                pathology_report_utils.get_brain_diagnosis_summary(report)
                for report in pathology_reports
            )
            if summary is not None
        ] or None

        return {
            "autolysis_score": max(autolysis_scores) if autolysis_scores else None,
            "non_target_tissue_present": any(non_target_flags) if non_target_flags else None,
            "pathologic_finding_present": any(finding_flags) if finding_flags else None,
            "target_tissue_percentage": (
                max(target_tissue_bands, key=pathology_report_utils.TARGET_TISSUE_PERCENTAGE_ORDER.index)
                if target_tissue_bands
                else None
            ),
            "target_tissues": target_tissues,
            "non_target_tissue_percentage": (
                max(non_target_tissue_bands, key=pathology_report_utils.NON_TARGET_TISSUE_PERCENTAGE_ORDER.index)
                if non_target_tissue_bands
                else None
            ),
            "non_target_tissues": non_target_tissues,
            "histology_images": histology_images or None,
            "brain_findings": brain_findings,
            "brain_staging": brain_staging,
            "brain_diagnosis": brain_diagnosis,
        }

    @calculated_property(
        schema={
            "title": "Category",
            "description": "Category of tissue type",
            "type": "string"
        }
    )
    def category(self, request: Request):
        """Get category of tissue type (either germ layer from OntologyTerm, Germ Cells, or Clinically Accessible).
        Special case for Fibroblasts (3AC) as they are mostly Mesoderm but OntologyTerm links to Ectoderm for Skin.
        """
        request_handler = RequestHandler(request=request)
        category = tissue_utils.get_category(self.properties, request_handler=request_handler)
        return category or None

    @calculated_property(
        schema={
            "title": "Tissue Type",
            "description": "Tissue type",
            "type": "string"
        }
    )
    def tissue_type(self, request: Request):
        """Get the tissue type from the properties.
        """
        request_handler = RequestHandler(request=request)
        tissue_type = tissue_utils.get_tissue_type(self.properties, request_handler=request_handler)
        return tissue_type or None

    @calculated_property(
        schema={
            "title": "Tissue Type Code",
            "description": "Leading TPC protocol code from tissue_type (e.g. \"3S\" for \"3S - Heart\")",
            "type": "string"
        }
    )
    def tissue_type_code(self, request: Request):
        """Get the leading TPC protocol code from tissue_type.
        """
        request_handler = RequestHandler(request=request)
        tissue_type_code = tissue_utils.get_tissue_type_code(self.properties, request_handler=request_handler)
        return tissue_type_code or None


@link_related_validator
def validate_external_id_on_add(context, request):
    """Check that `external_id` and donor links are correct if Benchmarking or Production tissue on add."""
    data = request.json
    external_id = data['external_id']
    donor = data["donor"]
    preservation_type = data.get("preservation_type")
    donor_item = get_item_or_none(request, donor, 'donors')
    uberon_id = data["uberon_id"]
    uberon_item = get_item_or_none(request, uberon_id, 'ontology-terms')
    if (study := donor_utils.get_study(donor_item)):
        if not assert_valid_external_id(external_id):
            msg = f"external_id {external_id} does not match {study} nomenclature."
            return request.errors.add('body', 'Tissue: invalid property', msg)
        elif not assert_external_id_donor_match(external_id, donor_item):
            msg = f"external_id {external_id} does not match Donor external_id {item_utils.get_external_id(donor_item)}."
            return request.errors.add('body', 'Tissue: invalid link', msg)
        elif not assert_uberon_id_external_id_match(external_id, uberon_item):
            msg = f"external_id {external_id} does not match valid ids for Uberon ID {item_utils.get_identifier(uberon_item)}:{item_utils.get_display_title(uberon_item)}."
            return request.errors.add('body', 'Tissue: invalid link', msg)
        elif assert_preservation_type_and_code_mismatch(external_id, preservation_type, uberon_item):
            msg = f"external_id {external_id} does not match valid tissue code for preservation_type {preservation_type}"
            return request.errors.add('body', 'Tissue: invalid property', msg)
        else:
            return request.validated.update({}) 


@link_related_validator
def validate_external_id_on_edit(context, request):
    """Check that `external_id` and donor links are correct if Benchmarking or Production tissue on edit."""
    existing_properties = get_properties(context)
    properties_to_update = get_properties(request)
    donor = get_property_for_validation('donor', existing_properties, properties_to_update)
    external_id = get_property_for_validation('external_id', existing_properties, properties_to_update)
    preservation_type = get_property_for_validation('preservation_type', existing_properties, properties_to_update)
    donor_item = get_item_or_none(request, donor, 'sample-sources')
    uberon_id = get_property_for_validation('uberon_id', existing_properties, properties_to_update)
    uberon_item = get_item_or_none(request, uberon_id, 'ontology-terms')
    if (study := donor_utils.get_study(donor_item)):
        if not assert_valid_external_id(external_id):
            msg = f"external_id {external_id} does not match {study} nomenclature."
            return request.errors.add('body', 'Tissue: invalid property', msg)
        elif not assert_external_id_donor_match(external_id, donor_item):
            msg = f"external_id {external_id} does not match Donor external_id {item_utils.get_external_id(donor_item)}."
            return request.errors.add('body', 'Tissue: invalid link', msg)
        elif not assert_uberon_id_external_id_match(external_id, uberon_item):
            msg = f"external_id {external_id} does not match valid ids for Uberon ID {item_utils.get_identifier(uberon_item)}:{item_utils.get_display_title(uberon_item)}."
            return request.errors.add('body', 'Tissue: invalid link', msg)
        elif assert_preservation_type_and_code_mismatch(external_id, preservation_type, uberon_item):
            msg = f"external_id {external_id} does not match valid tissue code for preservation_type {preservation_type}"
            return request.errors.add('body', 'Tissue: invalid property', msg)
        else:
            return request.validated.update({})


def assert_preservation_type_and_code_mismatch(external_id: str, preservation_type: str, uberon_item: Dict[str, Any]):
    """Check that if there are any expected preservation types associated with the codes in the valid_protocol_ids of the uberon item
        and the first part of the code is in the external_id, then there is not a mismatch between the expected preservation type
        and the provided preservation type. 
    """
    if (ot_codes := ot_utils.get_valid_protocol_ids(uberon_item)):
        for code in ot_codes:
            tissue_code, expected_preservation_type = (code.split('_', 1) + [''])[:2]
            if expected_preservation_type and tissue_code in external_id:
                return expected_preservation_type not in preservation_type
    return False


def assert_valid_external_id(external_id: str):
    """Check that external_id pattern matches Benchmarking or Production."""
    return tissue_utils.is_valid_external_id(external_id)


def assert_external_id_donor_match(external_id, donor):
    """Check that start of tissue external_id matches donor external_id."""
    donor_id = item_utils.get_external_id(donor)
    tissue_kit_id = tissue_utils.get_donor_id_from_external_id(external_id)
    return donor_id == tissue_kit_id


def assert_uberon_id_external_id_match(external_id: str, uberon_item: Dict[str, Any]):
    """Check that the protocol id of the external_id is in valid_protocol_ids for uberon_id."""
    protocol_id = tissue_utils.get_protocol_id_from_external_id(external_id)
    if (ot_codes := ot_utils.get_valid_protocol_ids(uberon_item)):
        valid_ids = [code.split('_')[0] for code in ot_codes]
        return protocol_id in valid_ids
    return True


TISSUE_ADD_VALIDATORS = SUBMITTED_ITEM_ADD_VALIDATORS + [
    validate_external_id_on_add
]

@view_config(
    context=Tissue.Collection,
    permission='add',
    request_method='POST',
    validators=TISSUE_ADD_VALIDATORS,
)
@debug_log
def tissue_add(context, request, render=None):
    return collection_add(context, request, render)


TISSUE_EDIT_PATCH_VALIDATORS = SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS + [
    validate_external_id_on_edit
]

TISSUE_EDIT_PUT_VALIDATORS = SUBMITTED_ITEM_EDIT_PUT_VALIDATORS + [
    validate_external_id_on_edit
]

@view_config(
    context=Tissue,
    permission='edit',
    request_method='PUT',
    validators=TISSUE_EDIT_PUT_VALIDATORS,
)
@view_config(
    context=Tissue,
    permission='edit',
    request_method='PATCH',
    validators=TISSUE_EDIT_PATCH_VALIDATORS,
)
@debug_log
def tissue_edit(context, request, render=None):
    return item_edit(context, request, render)
