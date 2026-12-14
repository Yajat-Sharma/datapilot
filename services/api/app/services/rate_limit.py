"""Small in-memory rate limiter for uploads, so one visitor can't flood the server.

Counts are kept per client address in this process only, which is enough for a single server.
"""

from collections import deque
from functools import lru_cache
from threading import Lock
from time import monotonic

from fastapi import Request

from app.core.config import get_settings

UPLOAD_WINDOW_SECONDS = 600.0
# Forget clients that have been quiet for a whole window, checked at most this often.
_SWEEP_EVERY_SECONDS = 60.0


class SlidingWindowLimiter:
    """Allow at most ``max_events`` per key in any ``window_seconds`` span."""

    def __init__(self, max_events: int, window_seconds: float) -> None:
        self._max_events = max_events
        self._window = window_seconds
        self._events: dict[str, deque[float]] = {}
        self._lock = Lock()
        self._last_sweep = monotonic()

    def _sweep_locked(self, now: float) -> None:
        if now - self._last_sweep < _SWEEP_EVERY_SECONDS:
            return
        self._last_sweep = now
        cutoff = now - self._window
        for key in [k for k, q in self._events.items() if not q or q[-1] < cutoff]:
            del self._events[key]

    def hit(self, key: str) -> float | None:
        """Record one event. Returns None if allowed, else the seconds until the next is allowed."""
        if self._max_events <= 0:
            return None
        now = monotonic()
        with self._lock:
            self._sweep_locked(now)
            events = self._events.setdefault(key, deque())
            cutoff = now - self._window
            while events and events[0] < cutoff:
                events.popleft()
            if len(events) >= self._max_events:
                return max(1.0, events[0] + self._window - now)
            events.append(now)
            return None

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


def client_key(request: Request) -> str:
    """The visitor's address. Behind Render's proxy the real one is the first X-Forwarded-For entry.

    That entry can be forged by a client, which only lets a determined abuser dodge the limit; it
    never makes real visitors share one bucket and block each other.
    """
    forwarded = request.headers.get("x-forwarded-for", "")
    first = forwarded.split(",")[0].strip()
    if first:
        return first
    return request.client.host if request.client else "unknown"


@lru_cache
def get_upload_limiter() -> SlidingWindowLimiter:
    return SlidingWindowLimiter(get_settings().upload_rate_limit_per_10_min, UPLOAD_WINDOW_SECONDS)


@lru_cache
def get_sheet_listing_limiter() -> SlidingWindowLimiter:
    """Listing sheets stores nothing but still unzips a workbook, so it gets its own, looser limit.

    It is kept apart from the upload limit so picking a sheet doesn't use up two uploads.
    """
    return SlidingWindowLimiter(get_settings().upload_rate_limit_per_10_min * 2, UPLOAD_WINDOW_SECONDS)
