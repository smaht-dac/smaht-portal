from typing import Optional

import pytest

from ..types.file import get_download_location_expiration, soft_redirect_response


PUBLIC_URL = (
    "https://smaht-open-data-public.s3.amazonaws.com/"
    "smaht-production/files/abc/SMAFIEXAMPLE.tif"
)
SIGV2_URL = (
    "https://bucket.s3.amazonaws.com/key.tif"
    "?AWSAccessKeyId=AKIA&Signature=sig&Expires=1767225600"
)
SIGV4_URL = (
    "https://bucket.s3.amazonaws.com/key.tif"
    "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20260101T000000Z"
    "&X-Amz-Expires=129600&X-Amz-SignedHeaders=host&X-Amz-Signature=sig"
)


@pytest.mark.parametrize(
    "location,expected",
    [
        (PUBLIC_URL, None),
        (SIGV2_URL, "2026-01-01T00:00:00+00:00"),
        (SIGV4_URL, "2026-01-02T12:00:00+00:00"),
    ],
)
def test_get_download_location_expiration(location: str, expected: Optional[str]) -> None:
    """Public URLs never expire; presigned URLs expire per their signature version."""
    assert get_download_location_expiration(location) == expected


def test_soft_redirect_response_for_public_url() -> None:
    """Soft downloads of public open data return the URL instead of failing on a missing expiry."""
    assert soft_redirect_response(PUBLIC_URL) == {
        "@type": ["SoftRedirect"],
        "location": PUBLIC_URL,
        "expires": None,
    }
