"""
Gemini LLM wrapper for LangGraph & multimodal intake using langchain-google-genai.
Reads configured models strictly from environment settings (`GEMINI_FAST_MODEL`,
`GEMINI_REPORT_MODEL`, and `GEMINI_FALLBACK_MODEL`).
"""

from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any, Type, TypeVar

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI
from pydantic import BaseModel

from app.config import settings

logger = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)

# Track models temporarily throttled during process lifetime
_QUOTA_COOLDOWN_MODELS: set[str] = set()


def _make_llm(model_name: str) -> ChatGoogleGenerativeAI:
    kwargs: dict[str, Any] = {
        "model": model_name,
        "google_api_key": settings.gemini_api_key,
        "max_retries": 0,
        "timeout": 12,
    }
    if "gemini-4" in model_name or "2.5" in model_name:
        kwargs["thinking_budget"] = 0
    return ChatGoogleGenerativeAI(**kwargs)


def _extract_json_block(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        brace_match = re.search(r"(\{.*\})", cleaned, re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(1)
    try:
        return json.loads(cleaned)
    except Exception:
        return None


def invoke_structured_gemini(
    tier: str,
    system_prompt: str,
    user_prompt: str,
    schema_cls: Type[T] | None = None,
    attachment_bytes: bytes | None = None,
    attachment_mime: str | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """
    Invoke configured Gemini model from settings (`gemini_fast_model` / `gemini_report_model`
    with failover to `gemini_fallback_model`), supporting optional binary PDF/image inputs.
    """
    if not settings.gemini_api_key:
        return None, "physics-deterministic"

    primary = settings.gemini_fast_model if tier == "fast" else settings.gemini_report_model
    candidates = [primary, settings.gemini_fallback_model]
    ordered_models: list[str] = []
    for m in candidates:
        if m and m not in ordered_models:
            ordered_models.append(m)

    active_models = [m for m in ordered_models if m not in _QUOTA_COOLDOWN_MODELS] or [
        m for m in [settings.gemini_fallback_model, primary] if m
    ]

    if attachment_bytes and attachment_mime:
        b64_data = base64.b64encode(attachment_bytes).decode("ascii")
        if attachment_mime.startswith("image/"):
            human_content: Any = [
                {"type": "text", "text": user_prompt},
                {"type": "image_url", "image_url": {"url": f"data:{attachment_mime};base64,{b64_data}"}},
            ]
        else:
            human_content = [
                {"type": "text", "text": user_prompt},
                {"type": "media", "mime_type": attachment_mime, "data": b64_data},
            ]
    else:
        human_content = user_prompt

    for model_name in active_models:
        try:
            llm = _make_llm(model_name)
            messages = [SystemMessage(content=system_prompt), HumanMessage(content=human_content)]
            resp = llm.invoke(messages)
            if isinstance(resp.content, str):
                content = resp.content
            elif isinstance(resp.content, list):
                content = "\n".join(
                    b.get("text", "") if isinstance(b, dict) else str(b) for b in resp.content
                )
            else:
                content = json.dumps(resp.content)
            parsed = _extract_json_block(content)
            if parsed is not None:
                return parsed, model_name
        except Exception as exc:
            err_str = str(exc)
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str or "quota" in err_str.lower() or "503" in err_str:
                _QUOTA_COOLDOWN_MODELS.add(model_name)
            logger.warning("Gemini model %s failed (%s); trying next fallback.", model_name, exc)

    _ = schema_cls
    return None, "physics-deterministic"
