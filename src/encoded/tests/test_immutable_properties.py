from types import SimpleNamespace
from typing import Any, Dict, Iterator, List, Optional

import pytest
from snovault.loadxl import load_all_gen
from webtest.app import TestApp

from ..types.base import Item
from ..types.immutable_properties import (
    EDIT_IMMUTABLE_PROPERTIES_PERMISSION,
    IMMUTABLE_PROPERTY_CHANGE_ERROR,
    get_changed_immutable_properties,
    get_immutable_properties,
    is_value_set,
    normalize_value,
    validate_immutable_properties_on_edit,
)
from ..types.sequencing import Sequencing
from ..types.software import Software
from ..types.submitted_item import (
    SUBMITTED_ITEM_ADD_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS,
    SUBMITTED_ITEM_EDIT_PUT_VALIDATORS,
)
from .utils import (
    assert_keys_conflict,
    assert_validation_error_as_expected,
    get_formatted_resource_path,
    get_item,
    patch_item,
    post_item,
)

SOFTWARE_ERROR_START = f"Software: {IMMUTABLE_PROPERTY_CHANGE_ERROR}"
SEQUENCING_ERROR_START = f"Sequencing: {IMMUTABLE_PROPERTY_CHANGE_ERROR}"


@pytest.fixture
def software_item(test_submission_center: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "submitted_id": "TEST_SOFTWARE_IMMUTABLE-TOOL",
        "category": ["Alignment"],
        "version": "1.0.0",
        "title": "Immutable tool",
        "submission_centers": [test_submission_center["uuid"]],
    }


@pytest.fixture
def sequencing_item(
    test_submission_center: Dict[str, Any], test_sequencer: Dict[str, Any]
) -> Dict[str, Any]:
    return {
        "submitted_id": "TEST_SEQUENCING_IMMUTABLE-RUN",
        "submission_centers": [test_submission_center["uuid"]],
        "sequencer": test_sequencer["uuid"],
        "read_type": "Paired-end",
        "target_read_length": 150,
        "target_coverage": 90,
    }


@pytest.fixture
def software(
    submission_center_user_app: TestApp, software_item: Dict[str, Any]
) -> Dict[str, Any]:
    """Software created by a non-admin."""
    return post_item(submission_center_user_app, software_item, "Software")


@pytest.fixture
def sequencing(
    submission_center_user_app: TestApp, sequencing_item: Dict[str, Any]
) -> Dict[str, Any]:
    """Sequencing created by a non-admin."""
    return post_item(submission_center_user_app, sequencing_item, "Sequencing")


def stored_value(testapp: TestApp, item: Dict[str, Any], key: str) -> Any:
    return get_item(testapp, item["uuid"], frame="raw").get(key)


def put_item(
    app: TestApp, body: Dict[str, Any], item: Dict[str, Any], status: int = 200
) -> Dict[str, Any]:
    path = get_formatted_resource_path(item["uuid"])
    return app.put_json(path, body, status=status).json


def raw_properties(testapp: TestApp, item: Dict[str, Any]) -> Dict[str, Any]:
    """Raw properties, minus those that cannot be sent back in a PUT."""
    raw = dict(get_item(testapp, item["uuid"], frame="raw"))
    for key in ("uuid", "date_created", "last_modified", "schema_version"):
        raw.pop(key, None)
    return raw


# --- Declarations ---


def test_declared_immutable_properties() -> None:
    assert Item.immutable_properties == ()
    assert Software.immutable_properties == ("title", "version")
    assert Sequencing.immutable_properties == ("target_coverage", "target_read_count")
    # `name` is admin-only already, so protecting it would be dead weight
    assert "name" not in Software.immutable_properties


@pytest.mark.parametrize("item_class", [Software, Sequencing])
def test_declared_properties_exist_in_schema(item_class: Any) -> None:
    schema_properties = item_class.schema["properties"]
    for name in item_class.immutable_properties:
        assert name in schema_properties


def test_validator_wiring() -> None:
    validator = validate_immutable_properties_on_edit
    assert validator in SUBMITTED_ITEM_EDIT_PUT_VALIDATORS
    assert validator in SUBMITTED_ITEM_EDIT_PATCH_VALIDATORS
    assert validator not in SUBMITTED_ITEM_ADD_VALIDATORS
    assert EDIT_IMMUTABLE_PROPERTIES_PERMISSION == "edit_immutable_properties"


def test_undeclared_type_has_no_immutable_properties(app: Any) -> None:
    assert get_immutable_properties(Item) == ()


# --- Helpers ---


@pytest.mark.parametrize(
    "value,expected",
    [(None, False), ("", False), ([], False), (0, True), ("a", True), (["a"], True)],
)
def test_is_value_set(value: Any, expected: bool) -> None:
    assert is_value_set(value) is expected


def test_normalize_value() -> None:
    assert normalize_value(90) == normalize_value(90.0)
    assert normalize_value(["b", "a"]) == normalize_value(["a", "b"])
    assert normalize_value("1.0.0") != normalize_value("1.0")


def test_get_changed_immutable_properties() -> None:
    existing = {"version": "1.0.0", "title": "a", "target_coverage": 90}
    properties = ("version", "title", "target_coverage", "target_read_count")
    final = {"version": "1.0.0", "title": "b", "target_read_count": 5}
    # title changed, target_coverage removed, target_read_count newly set
    assert get_changed_immutable_properties(properties, existing, final) == [
        "title",
        "target_coverage",
    ]
    assert get_changed_immutable_properties(properties, existing, existing) == []


# --- Software, non-admin ---


def test_non_admin_can_create_software(software: Dict[str, Any]) -> None:
    assert software["version"] == "1.0.0"


def test_non_admin_patch_same_values_and_other_properties(
    submission_center_user_app: TestApp, software: Dict[str, Any]
) -> None:
    """Round-two style PATCH of a just-created item."""
    patch_body = {
        "version": "1.0.0",
        "title": "Immutable tool",
        "commit": "abc1234",
    }
    patched = patch_item(submission_center_user_app, patch_body, software["uuid"])
    assert patched["commit"] == "abc1234"


@pytest.mark.parametrize(
    "patch_body",
    [{"version": "2.0.0"}, {"title": "Other tool"}, {"version": "2.0.0", "title": "Other tool"}],
)
def test_non_admin_cannot_change_established_software_values(
    patch_body: Dict[str, Any],
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software: Dict[str, Any],
) -> None:
    response = patch_item(
        submission_center_user_app, patch_body, software["uuid"], status=422
    )
    assert_validation_error_as_expected(
        response, location="body", name_start=SOFTWARE_ERROR_START
    )
    for key in patch_body:
        assert stored_value(testapp, software, key) == software[key]


def test_non_admin_cannot_delete_established_software_value(
    testapp: TestApp, submission_center_user_app: TestApp, software: Dict[str, Any]
) -> None:
    """Rejected (here also by schema, since title is required)."""
    path = get_formatted_resource_path(software["uuid"], add_on="delete_fields=title")
    submission_center_user_app.patch_json(path, {"commit": "x"}, status=422)
    assert stored_value(testapp, software, "title") == "Immutable tool"
    assert stored_value(testapp, software, "commit") is None


def test_non_admin_cannot_change_software_with_put(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software: Dict[str, Any],
) -> None:
    body = raw_properties(testapp, software)
    put_item(submission_center_user_app, body, software)  # Unchanged is fine
    changed = {**body, "version": "2.0.0"}
    response = put_item(submission_center_user_app, changed, software, status=422)
    assert_validation_error_as_expected(
        response, location="body", name_start=SOFTWARE_ERROR_START
    )
    assert stored_value(testapp, software, "version") == "1.0.0"


def test_non_admin_cannot_remove_software_value_with_put(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software: Dict[str, Any],
) -> None:
    body = raw_properties(testapp, software)
    body.pop("title")
    response = put_item(submission_center_user_app, body, software, status=422)
    # Missing required property and immutable change are both reported
    assert any(
        error["name"].startswith(SOFTWARE_ERROR_START) or "title" in error["name"]
        for error in response["errors"]
    )
    assert stored_value(testapp, software, "title") == "Immutable tool"


def test_check_only_patch_is_validated(
    submission_center_user_app: TestApp, software: Dict[str, Any]
) -> None:
    add_on = "check_only=true&skip_links=true"
    path = get_formatted_resource_path(software["uuid"], add_on=add_on)
    changed = submission_center_user_app.patch_json(
        path, {"version": "2.0.0"}, status=422
    ).json
    assert_validation_error_as_expected(
        changed, location="body", name_start=SOFTWARE_ERROR_START
    )
    submission_center_user_app.patch_json(path, {"version": "1.0.0"}, status=200)


def test_non_admin_can_set_previously_unset_value(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    sequencing: Dict[str, Any],
) -> None:
    assert "target_read_count" not in sequencing
    patched = patch_item(
        submission_center_user_app, {"target_read_count": 1000}, sequencing["uuid"]
    )
    assert patched["target_read_count"] == 1000


# --- Software, admin ---


def test_admin_can_change_software_values(
    testapp: TestApp, smaht_admin_app: TestApp, software: Dict[str, Any]
) -> None:
    patched = patch_item(testapp, {"version": "2.0.0"}, software["uuid"])
    assert patched["version"] == "2.0.0"
    patched = patch_item(
        smaht_admin_app, {"version": "3.0.0", "title": "Renamed"}, software["uuid"]
    )
    assert patched["version"] == "3.0.0"
    assert patched["title"] == "Renamed"


def test_admin_change_is_logged(
    testapp: TestApp, software: Dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    patch_item(testapp, {"version": "2.0.0"}, software["uuid"])
    assert "immutable_property_override" in caplog.text


def test_unrelated_edits_not_logged_as_override(
    testapp: TestApp, software: Dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    patch_item(testapp, {"commit": "abc1234"}, software["uuid"])
    assert "immutable_property_override" not in caplog.text


def test_admin_unvalidated_patch_still_admin_only(
    submission_center_user_app: TestApp, software: Dict[str, Any]
) -> None:
    path = get_formatted_resource_path(software["uuid"], add_on="validate=false")
    submission_center_user_app.patch_json(path, {"version": "2.0.0"}, status=[403, 422])


# --- Software, other paths ---


def test_duplicate_post_still_conflicts(
    submission_center_user_app: TestApp,
    software: Dict[str, Any],
    software_item: Dict[str, Any],
) -> None:
    changed = {**software_item, "version": "2.0.0"}
    response = post_item(submission_center_user_app, changed, "Software", status=409)
    assert_keys_conflict(response)


class FakeErrors:
    def __init__(self) -> None:
        self.added: List[Any] = []

    def add(self, *args: Any) -> None:
        self.added.append(args)


def make_context_and_request(
    method: str,
    stored: Dict[str, Any],
    upgraded: Dict[str, Any],
    body: Dict[str, Any],
    is_admin: bool = False,
    query: Optional[Dict[str, str]] = None,
) -> Any:
    """Fake item (raw properties differ from upgraded) and request."""
    context = SimpleNamespace(
        immutable_properties=("version",),
        properties=stored,
        upgrade_properties=lambda: upgraded,
        type_info=SimpleNamespace(name="Software"),
        uuid="some-uuid",
    )
    request = SimpleNamespace(
        method=method,
        json=body,
        params=query or {},
        errors=FakeErrors(),
        remote_user="someone",
        has_permission=lambda permission, ctx: is_admin
        and permission == EDIT_IMMUTABLE_PROPERTIES_PERMISSION,
    )
    return context, request


def test_validator_compares_against_upgraded_properties() -> None:
    """Existing values come from upgraded properties, not the stored ones."""
    stored = {"schema_version": "1", "version_string": "1.0.0"}
    upgraded = {"schema_version": "2", "version": "1.0.0"}
    context, request = make_context_and_request("PATCH", stored, upgraded, {"version": "1.0.0"})
    validate_immutable_properties_on_edit(context, request)
    assert not request.errors.added
    context, request = make_context_and_request("PATCH", stored, upgraded, {"version": "9.9.9"})
    validate_immutable_properties_on_edit(context, request)
    assert len(request.errors.added) == 1


def test_validator_patch_merges_and_put_replaces() -> None:
    existing = {"version": "1.0.0", "commit": "abc"}
    context, request = make_context_and_request("PATCH", existing, existing, {"commit": "def"})
    validate_immutable_properties_on_edit(context, request)
    assert not request.errors.added  # PATCH keeps version
    context, request = make_context_and_request("PUT", existing, existing, {"commit": "def"})
    validate_immutable_properties_on_edit(context, request)
    assert len(request.errors.added) == 1  # PUT omitting version removes it


def test_validator_delete_fields_and_admin_permission() -> None:
    existing = {"version": "1.0.0"}
    query = {"delete_fields": "commit, version"}
    context, request = make_context_and_request("PATCH", existing, existing, {}, query=query)
    validate_immutable_properties_on_edit(context, request)
    assert len(request.errors.added) == 1
    context, request = make_context_and_request(
        "PATCH", existing, existing, {}, is_admin=True, query=query
    )
    validate_immutable_properties_on_edit(context, request)
    assert not request.errors.added


# --- Sequencing ---


def test_non_admin_patch_unchanged_sequencing(
    submission_center_user_app: TestApp, sequencing: Dict[str, Any]
) -> None:
    patched = patch_item(
        submission_center_user_app,
        {"target_coverage": 90.0, "additional_notes": "Equal number"},
        sequencing["uuid"],
    )
    assert patched["additional_notes"] == "Equal number"


def test_non_admin_cannot_change_sequencing_coverage(
    testapp: TestApp, submission_center_user_app: TestApp, sequencing: Dict[str, Any]
) -> None:
    response = patch_item(
        submission_center_user_app, {"target_coverage": 30}, sequencing["uuid"], 422
    )
    assert_validation_error_as_expected(
        response, location="body", name_start=SEQUENCING_ERROR_START
    )
    assert stored_value(testapp, sequencing, "target_coverage") == 90


def test_non_admin_cannot_swap_sequencing_coverage_for_read_count(
    testapp: TestApp, submission_center_user_app: TestApp, sequencing: Dict[str, Any]
) -> None:
    path = get_formatted_resource_path(
        sequencing["uuid"], add_on="delete_fields=target_coverage"
    )
    response = submission_center_user_app.patch_json(
        path, {"target_read_count": 1000}, status=422
    ).json
    assert_validation_error_as_expected(
        response, location="body", name_start=SEQUENCING_ERROR_START
    )
    assert stored_value(testapp, sequencing, "target_coverage") == 90


def test_admin_can_change_sequencing_coverage(
    testapp: TestApp, sequencing: Dict[str, Any]
) -> None:
    patched = patch_item(testapp, {"target_coverage": 30}, sequencing["uuid"])
    assert patched["target_coverage"] == 30


# --- Types without declarations ---


def test_unrelated_type_unaffected(
    testapp: TestApp, submission_center_user_app: TestApp, software: Dict[str, Any]
) -> None:
    """Other properties of the same item remain editable by non-admins."""
    patched = patch_item(
        submission_center_user_app, {"category": ["Alignment", "Variant Calling"]},
        software["uuid"],
    )
    assert "Variant Calling" in patched["category"]


# --- loadxl round one create / round two patch ---


def run_loadxl(app: TestApp, store: Dict[str, List[Dict[str, Any]]], **kwargs: Any) -> str:
    """Run loadxl as ingestion does and return its combined output."""
    output: Iterator[bytes] = load_all_gen(
        app,
        store,
        None,
        overwrite=True,
        from_json=True,
        continue_on_exception=True,
        noset_last_modified=True,
        **kwargs,
    )
    return "".join(
        line.decode() if isinstance(line, bytes) else str(line) for line in output
    )


def loadxl_store(
    software_item: Dict[str, Any], sequencing_item: Dict[str, Any]
) -> Dict[str, List[Dict[str, Any]]]:
    software = {**software_item, "commit": "loaded-in-round-two"}
    sequencing = {**sequencing_item, "additional_notes": "Loaded in round two"}
    return {"software": [software], "sequencing": [sequencing]}


def test_loadxl_non_admin_create_then_patch(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software_item: Dict[str, Any],
    sequencing_item: Dict[str, Any],
) -> None:
    """New items are created in round one and enriched by a round-two PATCH."""
    store = loadxl_store(software_item, sequencing_item)
    output = run_loadxl(submission_center_user_app, store)
    assert "ERROR" not in output
    assert output.count("POST:") == 2
    assert output.count("PATCH:") == 2
    software = get_item(testapp, software_item["submitted_id"], "software", frame="raw")
    assert software["commit"] == "loaded-in-round-two"
    assert software["version"] == "1.0.0"
    sequencing = get_item(testapp, sequencing_item["submitted_id"], "sequencing", frame="raw")
    assert sequencing["additional_notes"] == "Loaded in round two"


def test_loadxl_non_admin_reload_with_changed_values(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software_item: Dict[str, Any],
    sequencing_item: Dict[str, Any],
) -> None:
    """Existing item found by submitted_id is skipped in round one, rejected in round two."""
    store = loadxl_store(software_item, sequencing_item)
    assert "ERROR" not in run_loadxl(submission_center_user_app, store)
    changed = loadxl_store(
        {**software_item, "version": "2.0.0"},
        {**sequencing_item, "target_coverage": 30},
    )
    output = run_loadxl(submission_center_user_app, changed)
    assert output.count("SKIP:") == 2
    assert "ERROR: /software/TEST_SOFTWARE_IMMUTABLE-TOOL" in output
    assert "ERROR: /sequencing/TEST_SEQUENCING_IMMUTABLE-RUN" in output
    assert "422" in output
    software = get_item(testapp, software_item["submitted_id"], "software", frame="raw")
    assert software["version"] == "1.0.0"
    sequencing = get_item(testapp, sequencing_item["submitted_id"], "sequencing", frame="raw")
    assert sequencing["target_coverage"] == 90


def test_loadxl_non_admin_validate_only_reports_changed_values(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software_item: Dict[str, Any],
    sequencing_item: Dict[str, Any],
) -> None:
    store = loadxl_store(software_item, sequencing_item)
    assert "ERROR" not in run_loadxl(submission_center_user_app, store)
    changed = loadxl_store(
        {**software_item, "version": "2.0.0"}, sequencing_item
    )
    output = run_loadxl(
        submission_center_user_app, changed, validate_only=True, skip_links=True
    )
    assert "ERROR: /software/TEST_SOFTWARE_IMMUTABLE-TOOL" in output
    software = get_item(testapp, software_item["submitted_id"], "software", frame="raw")
    assert software["version"] == "1.0.0"


def test_loadxl_admin_reload_with_changed_values(
    testapp: TestApp,
    submission_center_user_app: TestApp,
    software_item: Dict[str, Any],
    sequencing_item: Dict[str, Any],
) -> None:
    store = loadxl_store(software_item, sequencing_item)
    assert "ERROR" not in run_loadxl(submission_center_user_app, store)
    changed = loadxl_store(
        {**software_item, "version": "2.0.0"},
        {**sequencing_item, "target_coverage": 30},
    )
    output = run_loadxl(testapp, changed)
    assert "ERROR" not in output
    software = get_item(testapp, software_item["submitted_id"], "software", frame="raw")
    assert software["version"] == "2.0.0"
    sequencing = get_item(testapp, sequencing_item["submitted_id"], "sequencing", frame="raw")
    assert sequencing["target_coverage"] == 30
