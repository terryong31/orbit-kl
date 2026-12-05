"""
Request-level hardening for running the API on a public hostname (Cloudflare Tunnel).

- Body size cap, checked from Content-Length before the body is read.
- Security response headers.
- A per-client rate limit and a global concurrency cap for the expensive runs
  (each optimise/refine run is several SUMO simulations plus Gemini calls).
"""

from __future__ import annotations

import asyncio
import time
import uuid
from collections import defaultdict, deque

from fastapi import HTTPException, Request
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import settings

SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
    (b"cross-origin-resource-policy", b"same-site"),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
]


class HardeningMiddleware:
    """Pure ASGI so it does not buffer the SSE streams."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.max_body = settings.max_request_body_mb * 1024 * 1024

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        length = headers.get(b"content-length")
        if length is not None:
            try:
                too_big = int(length) > self.max_body
            except ValueError:
                too_big = True
            if too_big:
                await _plain(send, 413, b"Request body too large")
                return
        elif scope["method"] in ("POST", "PUT", "PATCH") and b"chunked" in headers.get(b"transfer-encoding", b""):
            await _plain(send, 411, b"Content-Length required")
            return

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                existing = {k.lower() for k, _ in message["headers"]}
                for k, v in SECURITY_HEADERS:
                    if k not in existing:
                        message["headers"].append((k, v))
            await send(message)

        await self.app(scope, receive, send_with_headers)


async def _plain(send: Send, status: int, body: bytes) -> None:
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"text/plain")]})
    await send({"type": "http.response.body", "body": body})


def client_key(request: Request) -> str:
    # Behind the tunnel every request comes from cloudflared on loopback; Cloudflare sets
    # CF-Connecting-IP itself and overwrites any value the caller sent.
    return request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "unknown")


class SlidingWindowLimiter:
    def __init__(self, limit: int, window_s: float) -> None:
        self.limit = limit
        self.window_s = window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        now = time.monotonic()
        q = self._hits[key]
        while q and now - q[0] > self.window_s:
            q.popleft()
        if len(q) >= self.limit:
            retry = int(self.window_s - (now - q[0])) + 1
            raise HTTPException(
                status_code=429,
                detail="Too many simulation runs from this client. Please wait and try again.",
                headers={"Retry-After": str(retry)},
            )
        q.append(now)


run_limiter = SlidingWindowLimiter(settings.runs_per_client_per_10min, 600.0)
extract_limiter = SlidingWindowLimiter(20, 600.0)
run_slots = asyncio.Semaphore(settings.max_concurrent_runs)


def guard_run_start(request: Request) -> None:
    """Call before starting an optimise/refine stream."""
    if run_slots.locked():
        raise HTTPException(
            status_code=429,
            detail="The simulator is busy with other runs. Please try again in a minute.",
            headers={"Retry-After": "30"},
        )
    run_limiter.check(client_key(request))


def is_valid_run_id(run_id: str) -> bool:
    try:
        uuid.UUID(run_id)
    except (ValueError, TypeError, AttributeError):
        return False
    return True
