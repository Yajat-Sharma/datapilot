"""An unexpected server error must come back as JSON with CORS headers, not a bare CORS failure."""

from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.exceptions import UNEXPECTED_ERROR_MESSAGE
from app.main import create_app


def test_unhandled_exception_returns_json_500_with_cors_headers() -> None:
    app = create_app()

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("kaboom")

    origin = get_settings().cors_origin_list[0]
    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/boom", headers={"Origin": origin})

    assert response.status_code == 500
    assert response.json() == {"detail": UNEXPECTED_ERROR_MESSAGE}
    assert response.headers.get("access-control-allow-origin") == origin
