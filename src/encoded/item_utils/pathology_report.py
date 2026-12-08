from typing import Any, Dict, List


def get_pathologic_findings(properties: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Get pathologic findings recorded for the report."""
    return properties.get("pathologic_findings", [])


def get_pathologic_findings_present(properties: Dict[str, Any]) -> List[str]:
    """Get types of pathologic findings marked as present, in report order.

    Brain pathology reports have no `pathologic_findings`, so they get an empty list.
    """
    result = []
    for finding in get_pathologic_findings(properties):
        finding_type = finding.get("finding_type")
        if (
            finding.get("finding_present") == "Yes"
            and finding_type
            and finding_type not in result
        ):
            result.append(finding_type)
    return result
