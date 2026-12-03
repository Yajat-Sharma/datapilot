"""Tests for POST /api/upload validation, size limits, malformed CSVs, and cleanup."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app

client = TestClient(app)


def test_upload_valid_csv_returns_metadata_and_10_row_preview() -> None:
    rows = ["id,name,score,active"]
    for idx in range(1, 16):
        score = "" if idx == 2 else str(idx * 10.5)
        rows.append(f"{idx},User {idx},{score},{'true' if idx % 2 == 0 else 'false'}")
    csv_bytes = ("\n".join(rows) + "\n").encode("utf-8")

    response = client.post(
        "/api/upload",
        files={"file": ("sample_users.csv", csv_bytes, "text/csv")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["filename"] == "sample_users.csv"
    assert data["file_size_bytes"] == len(csv_bytes)
    assert data["row_count"] == 15
    assert data["column_count"] == 4
    assert data["columns"] == ["id", "name", "score", "active"]
    assert len(data["preview_rows"]) == 10
    assert data["preview_rows"][0]["name"] == "User 1"
    # Missing value (NaN in Pandas) should serialize cleanly as JSON null.
    assert data["preview_rows"][1]["score"] is None


def test_upload_sanitizes_path_traversal_filename() -> None:
    csv_bytes = b"col_a,col_b\n1,2\n"
    response = client.post(
        "/api/upload",
        files={"file": ("../../etc/passwd.csv", csv_bytes, "text/csv")},
    )
    assert response.status_code == 200
    assert response.json()["filename"] == "passwd.csv"


def test_upload_rejects_non_csv_extension() -> None:
    response = client.post(
        "/api/upload",
        files={"file": ("notes.txt", b"a,b\n1,2\n", "text/plain")},
    )
    assert response.status_code == 400
    assert "Only .csv files" in response.json()["detail"]


def test_upload_rejects_empty_file() -> None:
    response = client.post(
        "/api/upload",
        files={"file": ("empty.csv", b"", "text/csv")},
    )
    assert response.status_code == 400
    assert "empty" in response.json()["detail"].lower()


def test_upload_rejects_binary_file_disguised_as_csv() -> None:
    response = client.post(
        "/api/upload",
        files={"file": ("fake.csv", b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "text/csv")},
    )
    assert response.status_code == 400
    assert "binary" in response.json()["detail"].lower()


def test_upload_rejects_malformed_csv() -> None:
    malformed = b'id,name\n1,"unclosed quote\n2,bob\n'
    response = client.post(
        "/api/upload",
        files={"file": ("broken.csv", malformed, "text/csv")},
    )
    assert response.status_code == 400
    assert "malformed" in response.json()["detail"].lower()


def test_upload_enforces_size_limit() -> None:
    small_settings = Settings(free_max_upload_mb=1)
    app.dependency_overrides[get_settings] = lambda: small_settings
    try:
        oversized = b"a,b\n" + (b"1234567890,abcdefghij\n" * 60000)
        assert len(oversized) > small_settings.max_upload_size_bytes

        response = client.post(
            "/api/upload",
            files={"file": ("too_big.csv", oversized, "text/csv")},
        )
        assert response.status_code == 413
        assert "1 MB" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_upload_cleans_up_temp_directory(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("TMP", str(tmp_path))
    monkeypatch.setenv("TEMP", str(tmp_path))

    response = client.post(
        "/api/upload",
        files={"file": ("cleanup.csv", b"x,y\n10,20\n", "text/csv")},
    )
    assert response.status_code == 200
    leftover = list(tmp_path.glob("datapilot_upload_*"))
    assert leftover == []
