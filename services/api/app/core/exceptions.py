"""Custom domain exceptions and FastAPI exception handlers."""

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse


class CSVValidationError(Exception):
    """Raised when an uploaded file fails CSV validation or size checks."""

    def __init__(self, message: str, status_code: int = status.HTTP_400_BAD_REQUEST) -> None:
        self.message = message
        self.status_code = status_code
        super().__init__(message)


class FileTooLargeError(CSVValidationError):
    """Raised when an upload or import is over the caller's plan limit."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=status.HTTP_413_CONTENT_TOO_LARGE)


class DatasetNotFoundError(Exception):
    """Raised when a requested dataset_id does not exist or was evicted."""

    def __init__(self, dataset_id: str) -> None:
        self.message = (
            f"Dataset session '{dataset_id}' was not found. "
            "Sessions are kept in memory and expire after a period of inactivity. "
            "Upload the file again to start a fresh session."
        )
        self.status_code = status.HTTP_404_NOT_FOUND
        super().__init__(self.message)


class CleaningValidationError(Exception):
    """Raised when a requested cleaning transformation is invalid or unsafe."""

    def __init__(self, message: str, status_code: int = status.HTTP_400_BAD_REQUEST) -> None:
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def register_exception_handlers(app: FastAPI) -> None:
    """Register structured JSON error handlers on the FastAPI application."""

    @app.exception_handler(CSVValidationError)
    async def handle_csv_validation_error(
        _request: Request, exc: CSVValidationError
    ) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.exception_handler(DatasetNotFoundError)
    async def handle_dataset_not_found(
        _request: Request, exc: DatasetNotFoundError
    ) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.exception_handler(CleaningValidationError)
    async def handle_cleaning_validation_error(
        _request: Request, exc: CleaningValidationError
    ) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})
