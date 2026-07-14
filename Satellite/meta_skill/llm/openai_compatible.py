"""Minimal OpenAI-compatible chat client for Forge code generation."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping


class OpenAICompatibleLLMError(RuntimeError):
    """A sanitized provider or response error."""


@dataclass(slots=True)
class OpenAICompatibleCodeGenerationClient:
    base_url: str
    api_key: str = field(repr=False)
    model: str
    provider: str = "custom"
    timeout_seconds: float = 180.0
    open_request: Callable[..., Any] = urllib.request.urlopen

    def __post_init__(self) -> None:
        value = self.api_key.strip()
        if value.lower().startswith("bearer "):
            value = value[7:].strip()
        self.api_key = value

    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        endpoint = self.base_url.rstrip("/") + "/chat/completions"
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "stream": False,
            "temperature": 0.1,
        }
        request = urllib.request.Request(
            endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with self.open_request(request, timeout=self.timeout_seconds) as response:
                raw = response.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:500]
            raise OpenAICompatibleLLMError(
                f"LLM HTTP {exc.code}: {_safe_provider_detail(detail)}"
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise OpenAICompatibleLLMError(
                f"LLM request failed: {type(exc).__name__}: {exc.reason if isinstance(exc, urllib.error.URLError) else exc}"
            ) from exc

        try:
            data = json.loads(raw)
            content = data["choices"][0]["message"]["content"]
        except (json.JSONDecodeError, KeyError, IndexError, TypeError) as exc:
            raise OpenAICompatibleLLMError("LLM response did not contain choices[0].message.content") from exc
        if isinstance(content, list):
            content = "".join(
                str(item.get("text", "")) if isinstance(item, Mapping) else str(item)
                for item in content
            )
        if not isinstance(content, str) or not content.strip():
            raise OpenAICompatibleLLMError("LLM returned empty implementation content")
        return content


def code_generation_client_from_environment(
    *,
    provider: str | None = None,
    model: str | None = None,
    timeout_seconds: float = 180.0,
    environ: Mapping[str, str] | None = None,
) -> OpenAICompatibleCodeGenerationClient | None:
    """Resolve an environment-only client without persisting credentials."""

    env = os.environ if environ is None else environ
    provider_name = str(provider or env.get("SATELLITE_LLM_PROVIDER") or "").strip().lower()
    api_key = str(env.get("SATELLITE_LLM_API_KEY") or "").strip()
    base_url = str(env.get("SATELLITE_LLM_BASE_URL") or "").strip()
    resolved_model = str(model or env.get("SATELLITE_LLM_MODEL") or "").strip()

    if not provider_name:
        if env.get("DEEPSEEK_API_KEY"):
            provider_name = "deepseek"
        elif env.get("OPENAI_API_KEY"):
            provider_name = "openai"
        elif env.get("OPENCLAW_GATEWAY_TOKEN"):
            provider_name = "openclaw"

    if provider_name == "deepseek":
        api_key = api_key or str(env.get("DEEPSEEK_API_KEY") or "").strip()
        base_url = base_url or str(env.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com/v1").strip()
        resolved_model = resolved_model or "deepseek-chat"
    elif provider_name == "openai":
        api_key = api_key or str(env.get("OPENAI_API_KEY") or "").strip()
        base_url = base_url or str(env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").strip()
        resolved_model = resolved_model or "gpt-4o-mini"
    elif provider_name == "openclaw":
        api_key = api_key or str(env.get("OPENCLAW_GATEWAY_TOKEN") or "").strip()
        base_url = base_url or _openclaw_base_url(env)
        resolved_model = resolved_model or "openclaw/default"

    if not (provider_name and api_key and base_url and resolved_model):
        return None
    return OpenAICompatibleCodeGenerationClient(
        base_url=base_url,
        api_key=api_key,
        model=resolved_model,
        provider=provider_name,
        timeout_seconds=timeout_seconds,
    )


def _openclaw_base_url(env: Mapping[str, str]) -> str:
    raw = str(
        env.get("OPENCLAW_GATEWAY_URL")
        or env.get("XHAUS_DEFAULT_WEBSOCKET")
        or "http://127.0.0.1:21658"
    ).strip()
    http = raw.replace("ws://", "http://", 1).replace("wss://", "https://", 1).rstrip("/")
    return http + "/v1"


def _safe_provider_detail(value: str) -> str:
    try:
        parsed: Any = json.loads(value)
    except json.JSONDecodeError:
        return " ".join(value.split())[:300]
    if isinstance(parsed, Mapping):
        error = parsed.get("error", parsed)
        if isinstance(error, Mapping):
            return str(error.get("message") or error.get("type") or "provider_error")[:300]
    return "provider_error"
