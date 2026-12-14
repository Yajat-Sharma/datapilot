"""Import a Google Sheets tab from a share link by downloading Google's own CSV export.

Only Google's export endpoints are ever requested: the URL is rebuilt from the sheet ID, and
redirects are followed only to Google hosts, so a pasted link can't make the server fetch
anything else.
"""

import re
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse
from uuid import uuid4

import httpx
from fastapi import status
from fastapi.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.exceptions import CSVValidationError, FileTooLargeError
from app.schemas.upload import UploadPreviewResponse
from app.services.csv_processor import _parse_csv_and_store

# Signed-in links can carry an account (/u/0/) or Workspace domain (/a/example.com/) segment.
_ACCOUNT_PREFIX = r"^/(?:a/[A-Za-z0-9.-]+/)?spreadsheets/(?:u/\d{1,3}/)?"
_SHEET_PATH = re.compile(_ACCOUNT_PREFIX + r"d/([A-Za-z0-9_-]{20,})(?:/|$)")
_PUBLISHED_PATH = re.compile(_ACCOUNT_PREFIX + r"d/e/([A-Za-z0-9_-]{20,})(?:/|$)")
_GID = re.compile(r"^\d{1,12}$")
MAX_REDIRECTS = 5
TIMEOUT_SECONDS = 20.0

# Tests replace this with an httpx.MockTransport.
_transport: httpx.AsyncBaseTransport | None = None

NOT_SHARED_MESSAGE = (
    "This sheet isn't shared publicly. In Google Sheets, click Share, set General access to "
    "\"Anyone with the link\", then paste the link again."
)


def build_export_url(raw_url: str) -> str:
    """Turn a Google Sheets share or publish link into its CSV export URL."""
    try:
        parsed = urlparse(raw_url.strip())
    except ValueError as exc:
        raise CSVValidationError("That doesn't look like a Google Sheets link.") from exc

    if parsed.scheme not in ("https", "http") or parsed.hostname != "docs.google.com":
        raise CSVValidationError(
            "Paste a Google Sheets link that starts with https://docs.google.com/spreadsheets/."
        )

    gid = None
    for source in (parse_qs(parsed.query), parse_qs(parsed.fragment)):
        values = source.get("gid")
        if values and _GID.match(values[0]):
            gid = values[0]
            break
    gid_query = f"&gid={gid}" if gid else ""

    published = _PUBLISHED_PATH.match(parsed.path)
    if published:
        return (
            f"https://docs.google.com/spreadsheets/d/e/{published.group(1)}/pub?output=csv"
            f"{gid_query}"
        )
    regular = _SHEET_PATH.match(parsed.path)
    if regular:
        return (
            f"https://docs.google.com/spreadsheets/d/{regular.group(1)}/export?format=csv"
            f"{gid_query}"
        )
    raise CSVValidationError("That doesn't look like a Google Sheets link.")


def _is_google_host(url: httpx.URL) -> bool:
    host = (url.host or "").lower()
    return url.scheme == "https" and (
        host == "docs.google.com" or host.endswith(".googleusercontent.com")
    )


def _filename_from_headers(headers: httpx.Headers) -> str:
    raw = headers.get("content-disposition", "")
    star = re.search(r"filename\*=UTF-8''([^;]+)", raw, flags=re.IGNORECASE)
    plain = re.search(r'filename="([^"]*)"', raw, flags=re.IGNORECASE)
    name = unquote(star.group(1)) if star else (plain.group(1) if plain else "")
    name = Path(name.replace("\\", "/")).name.strip()
    if not name:
        return "google-sheet.csv"
    return name if name.lower().endswith(".csv") else f"{name}.csv"


async def _download_csv(export_url: str, target: Path, max_bytes: int) -> tuple[str, int]:
    url = httpx.URL(export_url)
    async with httpx.AsyncClient(
        transport=_transport, timeout=TIMEOUT_SECONDS, follow_redirects=False
    ) as client:
        for _ in range(MAX_REDIRECTS + 1):
            async with client.stream("GET", url) as response:
                if response.is_redirect:
                    location = response.headers.get("location", "")
                    next_url = url.join(location)
                    if not _is_google_host(next_url):
                        # Google sends private sheets to its sign-in page.
                        raise CSVValidationError(NOT_SHARED_MESSAGE)
                    url = next_url
                    continue

                if response.status_code in (401, 403):
                    raise CSVValidationError(NOT_SHARED_MESSAGE)
                if response.status_code == 404:
                    raise CSVValidationError(
                        "Couldn't find that sheet. Check the link, or that the sheet still exists."
                    )
                if response.status_code >= 400:
                    raise CSVValidationError(
                        "Google Sheets couldn't export that tab. Open it, copy the link again, "
                        "and paste it here.",
                        status_code=status.HTTP_502_BAD_GATEWAY,
                    )

                content_type = response.headers.get("content-type", "").lower()
                if "text/html" in content_type:
                    raise CSVValidationError(NOT_SHARED_MESSAGE)

                total = 0
                with target.open("wb") as buffer:
                    async for chunk in response.aiter_bytes():
                        total += len(chunk)
                        if total > max_bytes:
                            max_mb = max_bytes // (1024 * 1024)
                            raise FileTooLargeError(
                                f"This sheet is bigger than the {max_mb} MB limit.",
                            )
                        buffer.write(chunk)
                if total == 0:
                    raise CSVValidationError("That sheet is empty.")
                return _filename_from_headers(response.headers), total

    raise CSVValidationError(
        "Google Sheets redirected too many times. Try copying the link again.",
        status_code=status.HTTP_502_BAD_GATEWAY,
    )


async def import_google_sheet(raw_url: str, settings: Settings) -> UploadPreviewResponse:
    """Download one tab of a shared Google Sheet as CSV and register it as a dataset."""
    export_url = build_export_url(raw_url)
    with tempfile.TemporaryDirectory(prefix="datapilot_gsheet_") as temp_dir:
        temp_path = Path(temp_dir) / f"{uuid4().hex}.csv"
        try:
            filename, size = await _download_csv(
                export_url, temp_path, settings.max_upload_size_bytes
            )
        except httpx.TimeoutException as exc:
            raise CSVValidationError(
                "Google Sheets took too long to respond. Try again in a moment.",
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            ) from exc
        except httpx.HTTPError as exc:
            raise CSVValidationError(
                "Couldn't reach Google Sheets. Try again in a moment.",
                status_code=status.HTTP_502_BAD_GATEWAY,
            ) from exc
        return await run_in_threadpool(
            _parse_csv_and_store,
            temp_path=temp_path,
            filename=filename,
            file_size_bytes=size,
            preview_limit=settings.preview_row_limit,
        )
