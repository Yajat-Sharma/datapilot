from dataclasses import dataclass


@dataclass(frozen=True)
class InjectedError:
    row: int
    column: str | None
    error_type: str
    expected_fix: object | None
    must_not_autofix: bool = False


@dataclass(frozen=True)
class GroundTruth:
    dataset_name: str
    seed: int
    errors: list[InjectedError]
    clean_row_count: int
    clean_column_count: int

    def errors_of_type(self, error_type: str) -> list[InjectedError]:
        return [e for e in self.errors if e.error_type == error_type]
