from typing import List

from snovault import collection, load_schema

from .submitted_file import SubmittedFile


def _build_histology_image_embedded_list() -> List[str]:
    """Embeds for the histology browse table, facets and summary chart.

    Each image has one pathology report, whose fields fill the table row.
    Brain-only fields resolve because snovault merges the report subtypes'
    schemas for the abstract `PathologyReport` link.
    """
    return [
        "pathology_reports.status",
        "pathology_reports.outcome",
        "pathology_reports.unacceptable_description",
        "pathology_reports.additional_notes",
        "pathology_reports.final_neuropathological_diagnosis",
        "pathology_reports.pathologic_findings_present",
        "pathology_reports.tissue_autolysis_score",
        "pathology_reports.tissue_samples.accession",
        "pathology_reports.tissue_samples.external_id",
        "pathology_reports.tissue_samples.sample_sources.tissue_type",
        "pathology_reports.tissue_samples.sample_sources.category",
        "pathology_reports.tissue_samples.sample_sources.external_id",
        "pathology_reports.tissue_samples.sample_sources.donor.display_title",
        "pathology_reports.tissue_samples.sample_sources.donor.external_id",
        "pathology_reports.tissue_samples.sample_sources.donor.age",
        "pathology_reports.tissue_samples.sample_sources.donor.sex",
        "pathology_reports.tissue_samples.sample_sources.donor.hardy_scale",
        "pathology_reports.tissue_samples.sample_sources.donor.donor_groups",
        "pathology_reports.tissue_samples.sample_sources.donor.protected_donor",
    ]


@collection(
    name="histology-images",
    unique_key="submitted_id",
    properties={
        "title": "Histology Images",
        "description": "Histological image files of tissue samples",
    },
)
class HistologyImage(SubmittedFile):
    item_type = "histology_image"
    schema = load_schema("encoded:schemas/histology_image.json")
    embedded_list = _build_histology_image_embedded_list()
