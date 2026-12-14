import pytest

from app.services.rate_limit import get_sheet_listing_limiter, get_upload_limiter


@pytest.fixture(autouse=True)
def _fresh_upload_limit():
    """Each test starts with an empty upload count, so the suite's many uploads aren't limited."""
    get_upload_limiter().reset()
    get_sheet_listing_limiter().reset()
    yield
