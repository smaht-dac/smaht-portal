from typing import Any, Dict

import pytest
from pyramid.router import Router

from .utils import get_upgrader


@pytest.mark.parametrize(
    "announcement,expected",
    [
        ({"schema_version": "1"}, {"schema_version": "2"}),
        (
            {"schema_version": "1", "publish_at": "2026-12-22", "expire_at": "2026-12-31"},
            {"schema_version": "2", "publish_at": "2026-12-22", "expire_at": "2026-12-31"},
        ),
        (
            {"schema_version": "1", "publish_at": "2025-12-11T10:55:59-05:00", "expire_at": "2026-05-28T14:08:13-04:00"},
            {"schema_version": "2", "publish_at": "2025-12-11", "expire_at": "2026-05-28"},
        ),
        (
            # A midnight cutoff ended the previous day.
            {"schema_version": "1", "publish_at": "2027-01-01T00:00:00Z", "expire_at": "2027-01-01T00:00:00Z"},
            {"schema_version": "2", "publish_at": "2027-01-01", "expire_at": "2026-12-31"},
        ),
    ],
)
def test_upgrade_announcement_1_2(announcement: Dict[str, Any], expected: Dict[str, Any], app: Router) -> None:
    upgrader = get_upgrader(app)
    assert upgrader.upgrade("announcement", announcement, current_version="1", target_version="2") == expected
