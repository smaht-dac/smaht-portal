from typing import Any, Dict, List

import pytest

from ..item_utils import pathology_report as pathology_report_utils


@pytest.mark.parametrize(
    "properties,expected",
    [
        ({}, []),
        ({"pathologic_findings": []}, []),
        (
            {
                "pathologic_findings": [
                    {"finding_type": "Inflammation", "finding_present": "No"},
                    {"finding_type": "Necrosis", "finding_present": "No"},
                ]
            },
            [],
        ),
        (
            {
                "pathologic_findings": [
                    {"finding_type": "Inflammation", "finding_present": "No"},
                    {"finding_type": "Other", "finding_present": "Yes"},
                    {"finding_type": "Necrosis", "finding_present": "Yes"},
                ]
            },
            ["Other", "Necrosis"],
        ),
        (
            {
                "pathologic_findings": [
                    {"finding_type": "Other", "finding_present": "Yes"},
                    {"finding_type": "Other", "finding_present": "Yes"},
                    {"finding_present": "Yes"},
                ]
            },
            ["Other"],
        ),
    ],
)
def test_get_pathologic_findings_present(
    properties: Dict[str, Any], expected: List[str]
) -> None:
    """Test listing finding types marked present, without duplicates."""
    result = pathology_report_utils.get_pathologic_findings_present(properties)
    assert result == expected
