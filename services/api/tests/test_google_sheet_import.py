"""Google Sheets import: link parsing, safe fetching and error messages."""

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.exceptions import CSVValidationError
from app.main import app
from app.services import gsheet_importer
from app.services.gsheet_importer import build_export_url

client = TestClient(app)
SHEET_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"


@pytest.fixture
def google(monkeypatch):
    """Route the importer's HTTP calls to a handler; record every requested URL."""
    requested: list[str] = []

    def install(handler):
        def wrapped(request: httpx.Request) -> httpx.Response:
            requested.append(str(request.url))
            return handler(request)

        monkeypatch.setattr(gsheet_importer, "_transport", httpx.MockTransport(wrapped))
        return requested

    return install


def _import(url: str):
    return client.post("/api/import/google-sheet", json={"url": url})


def test_share_links_become_export_urls() -> None:
    assert build_export_url(
        f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit#gid=42"
    ) == f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv&gid=42"
    assert build_export_url(
        f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit?usp=sharing"
    ) == f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv"
    assert build_export_url(
        f"https://docs.google.com/spreadsheets/d/e/2PACX-{SHEET_ID}/pubhtml?gid=7"
    ) == f"https://docs.google.com/spreadsheets/d/e/2PACX-{SHEET_ID}/pub?output=csv&gid=7"
    # Links copied while signed in carry an account or Workspace-domain segment.
    assert build_export_url(
        f"https://docs.google.com/spreadsheets/u/0/d/{SHEET_ID}/edit#gid=3"
    ) == f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv&gid=3"
    assert build_export_url(
        f"https://docs.google.com/a/example.com/spreadsheets/d/{SHEET_ID}/edit"
    ) == f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv"


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example.com/spreadsheets/d/" + SHEET_ID,
        "https://docs.google.com.evil.example/spreadsheets/d/" + SHEET_ID,
        "https://docs.google.com/document/d/" + SHEET_ID,
        "file:///etc/passwd",
        "not a url",
    ],
)
def test_non_google_sheets_links_are_rejected(url: str) -> None:
    with pytest.raises(CSVValidationError):
        build_export_url(url)


def test_public_sheet_is_imported(google) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "docs.google.com":
            return httpx.Response(307, headers={"location": "https://doc-0s-sheets.googleusercontent.com/export/abc"})
        return httpx.Response(
            200,
            content=b"Region,Revenue\nNorth,1440\nSouth,250\n",
            headers={
                "content-type": "text/csv",
                "content-disposition": "attachment; filename=\"Sales - Q3.csv\"; filename*=UTF-8''Sales%20-%20Q3.csv",
            },
        )

    requested = google(handler)
    response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit#gid=0")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["filename"] == "Sales - Q3.csv"
    assert data["columns"] == ["Region", "Revenue"]
    assert data["row_count"] == 2
    assert requested[0].startswith(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export")


def test_private_sheet_explains_how_to_share(google) -> None:
    google(lambda request: httpx.Response(302, headers={"location": "https://accounts.google.com/ServiceLogin"}))
    response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit")
    assert response.status_code == 400
    assert "Anyone with the link" in response.json()["detail"]


def test_redirect_off_google_is_never_followed(google) -> None:
    requested = google(
        lambda request: httpx.Response(302, headers={"location": "https://attacker.example/steal"})
    )
    response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit")
    assert response.status_code == 400
    assert all("attacker" not in url for url in requested)


def test_html_response_is_treated_as_private(google) -> None:
    google(lambda request: httpx.Response(200, content=b"<html>sign in</html>", headers={"content-type": "text/html"}))
    response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit")
    assert response.status_code == 400
    assert "isn't shared publicly" in response.json()["detail"]


def test_oversized_sheet_is_rejected(google, monkeypatch) -> None:
    from app.core.config import Settings, get_settings

    app.dependency_overrides[get_settings] = lambda: Settings(free_max_upload_mb=1)
    try:
        big = b"a\n" + b"x" * (1024 * 1024 + 10) + b"\n"
        google(lambda request: httpx.Response(200, content=big, headers={"content-type": "text/csv"}))
        response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit")
        assert response.status_code == 413
    finally:
        app.dependency_overrides.clear()


def test_missing_sheet_is_reported(google) -> None:
    google(lambda request: httpx.Response(404))
    response = _import(f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit")
    assert response.status_code == 400
    assert "Couldn't find" in response.json()["detail"]
