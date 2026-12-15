"""Minimal OpenAI chat helper. No LangChain."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

DEFAULT_MODEL = "gpt-4o-mini"


def resolved_model(model: str = DEFAULT_MODEL) -> str:
    """Model name actually sent to the API (``OPENAI_MODEL`` wins)."""
    return os.environ.get("OPENAI_MODEL", model)


def llm_chat(
    system: str,
    user: str,
    *,
    model: str = DEFAULT_MODEL,
    temperature: float = 0.4,
    timeout: int = 60,
    seed: int | None = None,
) -> str | None:
    """Return assistant text, or None if unset / network / parse failure."""
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        return None
    base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
    url = base.rstrip("/") + "/chat/completions"
    payload_out = {
        "model": resolved_model(model),
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": temperature,
    }
    if seed is not None:
        # Best-effort reproducibility; the API does not guarantee determinism.
        payload_out["seed"] = int(seed)
    body = json.dumps(payload_out).encode()
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode())
        return payload["choices"][0]["message"]["content"]
    except (urllib.error.URLError, KeyError, TimeoutError, json.JSONDecodeError, OSError):
        return None


def llm_check(model: str = DEFAULT_MODEL, timeout: int = 30) -> str | None:
    """One tiny request. Returns None if the API answers, else the error text.

    ``llm_chat`` hides failures (a run falls back to heuristics), so callers
    that need the LLM should check here first and stop on an error.
    """
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        return "OPENAI_API_KEY is not set"
    base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
    body = json.dumps(
        {"model": resolved_model(model), "messages": [{"role": "user", "content": "ok"}], "max_tokens": 1}
    ).encode()
    req = urllib.request.Request(
        base.rstrip("/") + "/chat/completions",
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            json.loads(resp.read().decode())
        return None
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode()).get("error", {}).get("message", "")
        except (json.JSONDecodeError, OSError):
            detail = ""
        return f"HTTP {exc.code}: {detail or exc.reason}"
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        return f"{type(exc).__name__}: {exc}"
