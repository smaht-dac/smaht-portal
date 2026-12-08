from typing import Dict, List, Optional, Union

from snovault import abstract_collection, calculated_property, load_schema

from .submitted_item import SubmittedItem
from ..item_utils import pathology_report as pathology_report_utils


def _build_pathology_report_embedded_list() -> List[str]:
    """Embeds for tissue and donor, used to facet and filter reports."""
    return [
        "tissue_samples.external_id",
        "tissue_samples.sample_sources.tissue_type",
        "tissue_samples.sample_sources.category",
        "tissue_samples.sample_sources.external_id",
        "tissue_samples.sample_sources.donor.display_title",
        "tissue_samples.sample_sources.donor.external_id",
        "tissue_samples.sample_sources.donor.age",
        "tissue_samples.sample_sources.donor.sex",
        "tissue_samples.sample_sources.donor.hardy_scale",
    ]


@abstract_collection(
    name="pathology-reports",
    unique_key="submitted_id",
    properties={
        "title": "Pathology Reports",
        "description": "Pathology reports for tissue samples",
    },
)
class PathologyReport(SubmittedItem):
    item_type = "pathology_report"
    base_types = ["PathologyReport"] + SubmittedItem.base_types
    schema = load_schema("encoded:schemas/pathology_report.json")
    embedded_list = _build_pathology_report_embedded_list()

    @calculated_property(
        schema={
            "title": "Pathologic Findings Present",
            "description": "Types of pathologic findings marked as present",
            "type": "array",
            "items": {
                "type": "string",
            },
        }
    )
    def pathologic_findings_present(
        self,
        pathologic_findings: Optional[List[Dict[str, Union[str, int]]]] = None,
    ) -> Optional[List[str]]:
        result = pathology_report_utils.get_pathologic_findings_present(
            {"pathologic_findings": pathologic_findings or []}
        )
        return result or None
