from datetime import date, timedelta
from typing import Any, Dict

from snovault import upgrade_step


def calendar_date(value: str, is_expiry: bool) -> str:
    """The calendar day a legacy timestamp was written for (YYYY-MM-DD).

    Expiry is an inclusive last day, while a timestamp was an exclusive cutoff:
    a cutoff at exactly midnight therefore ends the previous day.
    """
    day = value[:10]
    if is_expiry and len(value) > 10 and value[11:19] in ('00:00:00', '00:00'):
        day = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
    return day


@upgrade_step("announcement", "1", "2")
def upgrade_announcement_1_2(value: Dict[str, Any], system: Dict[str, Any]) -> Dict[str, Any]:
    """Publication bounds become dates only; times and timezones are dropped."""
    for field in ("publish_at", "expire_at"):
        if isinstance(value.get(field), str) and len(value[field]) > 10:
            value[field] = calendar_date(value[field], field == "expire_at")
    return value
