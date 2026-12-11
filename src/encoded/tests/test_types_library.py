import json
from pathlib import Path
from typing import Any, Dict, Union
from uuid import uuid4

import pytest
from snovault.loadxl import LoadGenWrapper, load_all_gen
from webtest.app import TestApp

from .utils import (
    get_item_from_search,
    patch_item,
    post_item,
    post_item_and_return_location,
)

from ..item_utils import item as item_utils
from ..types.library import RIN_EXEMPT_ASSAYS


@pytest.mark.workbook
@pytest.mark.parametrize(
    "patch_body,expected_status", [
        ({"assay": "bulk_rna_seq", "analytes": ["TEST_ANALYTE_HELA-RNA"]}, 200), # RNA assay and RNA analyte
        ({"assay": "bulk_fiberseq", "analytes": ["TEST_ANALYTE_HELA-RNA"]}, 422), # DNA assay and RNA analyte
        (
            {
                "assay": "bulk_rna_seq",
                "analytes": ["TEST_ANALYTE_HELA-RNA"],
                "concatenated_reads": "Yes",
                "target_monomer_size": 10000
            }, 422
        ), #MAS ISO-Seq properties and incompatible assay
        (
            {
                "assay": "bulk_mas_iso_seq",
                "analytes": ["TEST_ANALYTE_HELA-RNA"],
                "concatenated_reads": "Yes",
                "target_monomer_size": 10000
            }, 200 #MAS ISO-Seq properties and compatible assay
        ),
    ]
)
def test_validate_rna_library_properties_on_patch(
    es_testapp: TestApp,
    workbook: None,
    patch_body: Dict[str, Any],
    expected_status: int
) -> None:
    """Ensure RNA library assay, and analytes, and RNA properties validated on PATCH."""
    identifier = item_utils.get_uuid(
        get_item_from_search(
            es_testapp, 'library', add_on="&assay.display_title=RNA-Seq"
        )
    )
    patch_item(es_testapp, patch_body, identifier, status=expected_status)


@pytest.mark.workbook
@pytest.mark.parametrize(
    "patch_body,expected_status", [
        ({"assay": "bulk_wgs", "analytes": ["TEST_ANALYTE_LIVER-DNA"]}, 200), # DNA assay and DNA analyte
        ({"assay": "bulk_rna_seq", "analytes": ["TEST_ANALYTE_LIVER-DNA"]}, 422), #RNA assay and DNA analyte patch
    ]
)
def test_validate_dna_library_properties_on_patch(
    es_testapp: TestApp,
    workbook: None,
    patch_body: Dict[str, Any],
    expected_status: int
) -> None:
    """Ensure DNA library assay, and analytes, and DNA properties validated on PATCH."""
    identifier = item_utils.get_uuid(
        get_item_from_search(
            es_testapp, 'library', add_on="&analytes.molecule=DNA"
        )
    )
    patch_item(es_testapp, patch_body, identifier, status=expected_status)


@pytest.mark.workbook
@pytest.mark.parametrize(
    "post_body,expected_status,index", [
        ({"assay": "bulk_rna_seq", "analytes": ["TEST_ANALYTE_HELA-RNA"]}, 201, 1), # RNA assay and analyte
        ({"assay": "bulk_fiberseq", "analytes": ["TEST_ANALYTE_HELA-RNA"]}, 422, 2), #DNA assay and RNA analyte
        (
            {
                "assay": "bulk_rna_seq",
                "analytes": ["TEST_ANALYTE_HELA-RNA"],
                "concatenated_reads": "Yes",
                "target_monomer_size": 10000
            }, 422, 3
        ), #MAS ISO-Seq properties and incompatible assay
        (
            {
                "assay": "bulk_mas_iso_seq",
                "analytes": ["TEST_ANALYTE_HELA-RNA"],
                "concatenated_reads": "Yes",
                "target_monomer_size": 10000
            }, 201, 4 #MAS ISO-Seq properties and compatible assay
        ),
    ]
)
def test_validate_rna_library_properties_on_post(
    es_testapp: TestApp,
    workbook: None,
    post_body: Dict[str, Any],
    expected_status: int,
    index: int
) -> None:
    """Ensure RNA library assay, and analytes, and RNA properties validated on POST."""
    library_insert = get_item_from_search(es_testapp,'library', add_on="&analytes.molecule=RNA")
    identifying_post_body = {
        "submitted_id": f"TEST_LIBRARY_RNA-TEST{index}",
        "submission_centers":  item_utils.get_submission_centers(library_insert),
        **post_body
    }
    post_item(es_testapp, identifying_post_body, 'library', status=expected_status)


@pytest.mark.workbook
@pytest.mark.parametrize(
    "post_body,expected_status,index", [
        ({"assay": "bulk_wgs", "analytes": ["TEST_ANALYTE_LIVER-DNA"]}, 201, 1), # DNA assay and analyte
        ({"assay": "bulk_rna_seq", "analytes": ["TEST_ANALYTE_LIVER-DNA"]}, 422, 2), #RNA assay and DNA analyte
    ]
)
def test_validate_dna_library_properties_on_post(
    es_testapp: TestApp,
    workbook: None,
    post_body: Dict[str, Any],
    expected_status: int,
    index: int
) -> None:
    """Ensure DNA library assay, and analytes, and DNA properties validated on POST."""
    library_insert = get_item_from_search(es_testapp,'library', add_on="&analytes.molecule=DNA")
    identifying_post_body = {
        "submitted_id": f"TEST_LIBRARY_DNA-TEST{index}",
        "submission_centers":  item_utils.get_submission_centers(library_insert),
        **post_body
    }
    post_item(es_testapp, identifying_post_body, 'library', status=expected_status)


def test_library_force_pass(
            testapp: TestApp,
            test_library: Dict[str, Any],
            test_rna_assay: Dict[str, Any]
        ) -> None:
    """ Tests that we can skip validation check by passing ?force_pass to patch invalid metadata to library."""
    atid = test_library['@id']
    testapp.patch_json(f'/{atid}', {'assay': 'bulk_rna_seq'}, status=422)  # fails without force_pass
    testapp.patch_json(f'/{atid}?force_pass', {'assay': 'bulk_rna_seq'}, status=200)


@pytest.fixture
def test_resolveome_rna_assay(
    testapp: TestApp, test_submission_center: Dict[str, Any]
) -> Dict[str, Any]:
    """Single-cell ResolveOME RNA assay (exempt from RIN requirement)."""
    item = {
        "identifier": RIN_EXEMPT_ASSAYS[0],
        "title": "ResolveOME RNA",
        "code": "106",
        "submission_centers": [test_submission_center["uuid"]],
        "valid_molecules": ["RNA"],
        "cell_isolation_method": "Single-cell",
        "category": "Single-cell RNA-seq",
    }
    return post_item_and_return_location(testapp, item, "assay")


def _post_rna_analyte(
    testapp: TestApp,
    submitted_id: str,
    sample: Dict[str, Any],
    submission_center: Dict[str, Any],
    **extra: Any,
) -> Dict[str, Any]:
    item = {
        "submitted_id": submitted_id,
        "molecule": ["RNA"],
        "molecule_detail": ["Total RNA"],
        "samples": [sample["uuid"]],
        "submission_centers": [submission_center["uuid"]],
        **extra,
    }
    return post_item_and_return_location(testapp, item, "analyte")


@pytest.fixture
def test_rna_analyte_with_rin(
    testapp: TestApp,
    test_submission_center: Dict[str, Any],
    test_cell_culture_sample: Dict[str, Any],
) -> Dict[str, Any]:
    return _post_rna_analyte(
        testapp,
        "TEST_ANALYTE_HELA-RNA-RIN",
        test_cell_culture_sample,
        test_submission_center,
        rna_integrity_number=8.5,
        rna_integrity_number_instrument="Agilent Bioanalyzer",
    )


@pytest.fixture
def test_rna_analyte_no_rin(
    testapp: TestApp,
    test_submission_center: Dict[str, Any],
    test_cell_culture_sample: Dict[str, Any],
) -> Dict[str, Any]:
    return _post_rna_analyte(
        testapp,
        "TEST_ANALYTE_HELA-RNA-NO-RIN",
        test_cell_culture_sample,
        test_submission_center,
    )


def test_rna_integrity_number_not_checked_on_post(
    testapp: TestApp,
    test_submission_center: Dict[str, Any],
    test_rna_assay: Dict[str, Any],
    test_rna_analyte_no_rin: Dict[str, Any],
) -> None:
    """RIN is not checked on POST, as loadxl POSTs Analytes without RIN in its first round."""
    post_body = {
        "submitted_id": "TEST_LIBRARY_RIN-POST",
        "submission_centers": [test_submission_center["uuid"]],
        "assay": test_rna_assay["uuid"],
        "analytes": [test_rna_analyte_no_rin["uuid"]],
    }
    post_item(testapp, post_body, "library", status=201)


@pytest.mark.parametrize(
    "assay_fixture,analyte_fixture,expected_status",
    [
        ("test_rna_assay", "test_rna_analyte_with_rin", 200),  # RIN present, not exempt
        ("test_rna_assay", "test_rna_analyte_no_rin", 422),  # RIN missing, not exempt
        ("test_resolveome_rna_assay", "test_rna_analyte_with_rin", 200),  # RIN present, exempt
        ("test_resolveome_rna_assay", "test_rna_analyte_no_rin", 200),  # RIN missing, exempt
        ("test_assay", "test_analyte", 200),  # DNA analyte, RIN not applicable
    ],
)
def test_validate_rna_integrity_number_on_edit(
    testapp: TestApp,
    test_submission_center: Dict[str, Any],
    request: pytest.FixtureRequest,
    assay_fixture: str,
    analyte_fixture: str,
    expected_status: int,
) -> None:
    """RIN required on RNA analytes for libraries, except for ResolveOME scRNA assays."""
    assay = request.getfixturevalue(assay_fixture)
    analyte = request.getfixturevalue(analyte_fixture)
    library = post_item(
        testapp,
        {
            "submitted_id": "TEST_LIBRARY_RIN-CHECK",
            "submission_centers": [test_submission_center["uuid"]],
            "assay": assay["uuid"],
            "analytes": [analyte["uuid"]],
        },
        "library",
    )
    response = patch_item(
        testapp, {"a260_a280_ratio": 2.0}, library["uuid"], status=expected_status
    )
    if expected_status == 422:
        assert "rna_integrity_number" in str(response)
        assert "TEST_ANALYTE_HELA-RNA-NO-RIN" in str(response)


def _load_inserts(testapp: TestApp, inserts_dir: str) -> Union[Exception, None]:
    """Load inserts via loadxl as `load_all` does, returning an Exception on failure.

    Skips setting `last_modified`, which links to the loadxl User (only in the workbook).
    """
    gen = LoadGenWrapper(load_all_gen(testapp, inserts_dir, [], noset_last_modified=True))
    for _ in gen:
        pass
    return None if gen.caught is None else Exception(gen.caught)


@pytest.mark.parametrize(
    "analyte_rin,expected_error",
    [
        ({"rna_integrity_number": 8.5, "rna_integrity_number_instrument": "Agilent Bioanalyzer"}, False),
        ({}, True),
    ],
)
def test_validate_rna_integrity_number_with_loadxl(
    testapp: TestApp,
    tmp_path: Path,
    test_submission_center: Dict[str, Any],
    test_cell_culture_sample: Dict[str, Any],
    test_rna_assay: Dict[str, Any],
    analyte_rin: Dict[str, Any],
    expected_error: bool,
) -> None:
    """Analyte and Library loaded together via loadxl (as for submissions and inserts).

    loadxl POSTs the Analyte without RIN in its first round, so the Library must not fail
    then; RIN is checked when loadxl PATCHes the Library in its second round.
    """
    analyte_uuid = str(uuid4())
    analyte = {
        "uuid": analyte_uuid,
        "submitted_id": "TEST_ANALYTE_LOADXL-RNA",
        "submission_centers": [test_submission_center["uuid"]],
        "molecule": ["RNA"],
        "molecule_detail": ["Total RNA"],
        "samples": [test_cell_culture_sample["uuid"]],
        **analyte_rin,
    }
    library = {
        "uuid": str(uuid4()),
        "submitted_id": "TEST_LIBRARY_LOADXL-RNA",
        "submission_centers": [test_submission_center["uuid"]],
        "assay": test_rna_assay["uuid"],
        "analytes": [analyte_uuid],
    }
    (tmp_path / "analyte.json").write_text(json.dumps([analyte]))
    (tmp_path / "library.json").write_text(json.dumps([library]))

    result = _load_inserts(testapp, f"{tmp_path}/")

    if expected_error:
        assert isinstance(result, Exception)
        assert "rna_integrity_number is required" in str(result)
    else:
        assert not result, repr(result)


def test_validate_rna_integrity_number_on_patch(
    testapp: TestApp,
    test_submission_center: Dict[str, Any],
    test_rna_assay: Dict[str, Any],
    test_resolveome_rna_assay: Dict[str, Any],
    test_rna_analyte_with_rin: Dict[str, Any],
    test_rna_analyte_no_rin: Dict[str, Any],
) -> None:
    """RIN check uses merged existing + patched assay/analytes on PATCH."""
    rin_library = post_item(
        testapp,
        {
            "submitted_id": "TEST_LIBRARY_RIN-PATCH-1",
            "submission_centers": [test_submission_center["uuid"]],
            "assay": test_rna_assay["uuid"],
            "analytes": [test_rna_analyte_with_rin["uuid"]],
        },
        "library",
    )
    # Swapping in an RNA analyte without RIN on a non-exempt assay fails
    patch_item(
        testapp,
        {"analytes": [test_rna_analyte_no_rin["uuid"]]},
        rin_library["uuid"],
        status=422,
    )
    # Patching an unrelated property on a valid library still passes
    patch_item(testapp, {"a260_a280_ratio": 2.0}, rin_library["uuid"], status=200)

    resolveome_library = post_item(
        testapp,
        {
            "submitted_id": "TEST_LIBRARY_RIN-PATCH-2",
            "submission_centers": [test_submission_center["uuid"]],
            "assay": test_resolveome_rna_assay["uuid"],
            "analytes": [test_rna_analyte_no_rin["uuid"]],
        },
        "library",
    )
    # Moving a RIN-less library off the exempt assay fails
    patch_item(
        testapp,
        {"assay": test_rna_assay["uuid"]},
        resolveome_library["uuid"],
        status=422,
    )
    # ... unless force_pass is given
    testapp.patch_json(
        f"/{resolveome_library['uuid']}?force_pass",
        {"assay": test_rna_assay["uuid"]},
        status=200,
    )
