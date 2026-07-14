#!/usr/bin/env python3
"""JSON-lines bridge used by the web/miniprogram backend.

It keeps the browser-facing Node service thin while reusing XHAUS' own
OpenClaw Gateway connector, including device identity signing and pairing
diagnostics.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from xhaus.core.activation import resolve_gateway_token
from xhaus.core.chat.session import OpenClawChatSession
from xhaus.core.connector.gateway_ws import GatewayWsError
from xhaus.core.connector.openclaw import OpenClawWebSocketConnector
from xhaus.core.device_pairing import is_pairing_required_error


ANSI_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")


def emit(event: str, **payload: Any) -> None:
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)


def read_payload() -> dict[str, Any]:
    raw = sys.stdin.read().strip()
    if not raw:
        return {}
    parsed = json.loads(raw)
    return parsed if isinstance(parsed, dict) else {}


def normalize_ws_url(value: str) -> str:
    url = value.strip()
    if url.startswith("http://"):
        return "ws://" + url[len("http://") :]
    if url.startswith("https://"):
        return "wss://" + url[len("https://") :]
    return url


def openclaw_config_path() -> Path:
    override = os.environ.get("OPENCLAW_CONFIG_PATH", "").strip()
    if override:
        return Path(override).expanduser()
    state_dir = os.environ.get("OPENCLAW_STATE_DIR", "").strip()
    root = Path(state_dir).expanduser() if state_dir else Path.home() / ".openclaw"
    return root / "openclaw.json"


def load_openclaw_config() -> dict[str, Any]:
    path = openclaw_config_path()
    if not path.is_file():
        return {}
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def resolve_gateway_url(payload: dict[str, Any]) -> str:
    explicit = str(payload.get("gateway_url") or "").strip()
    env_url = os.environ.get("OPENCLAW_GATEWAY_URL", "").strip()
    if explicit or env_url:
        return normalize_ws_url(explicit or env_url)

    config = load_openclaw_config()
    gateway = config.get("gateway") if isinstance(config.get("gateway"), dict) else {}
    configured_url = str(gateway.get("url") or "").strip()
    if configured_url:
        return normalize_ws_url(configured_url)

    port = gateway.get("port", 18789)
    try:
        port = int(port)
    except (TypeError, ValueError):
        port = 18789

    host = str(gateway.get("host") or gateway.get("hostname") or "127.0.0.1").strip()
    if not host or host in {"0.0.0.0", "::", "*"}:
        host = "127.0.0.1"
    return f"ws://{host}:{port}"


def resolve_agent_id(payload: dict[str, Any]) -> str:
    return (
        str(payload.get("agent_id") or payload.get("agent") or "").strip()
        or os.environ.get("XHAUS_AGENT_ID", "").strip()
        or "hausmeister"
    )


def pairing_hint(message: str, websocket_url: str) -> str:
    lower = message.lower()
    if is_pairing_required_error(message) or "operator.write" in lower:
        return (
            "OpenClaw Gateway 已连接，但当前设备缺少 operator.write 对话权限。"
            f"请在运行 Gateway 的机器上执行：openclaw devices approve --latest --url {websocket_url}，"
            "然后刷新页面重试。"
        )
    return message


def apply_model_override(
    connector: OpenClawWebSocketConnector,
    model_ref: str,
) -> None:
    model = str(model_ref or "").strip()
    if not model or "/" not in model:
        raise GatewayWsError("模型标识无效")
    client = connector.ws_client
    if client is None:
        raise GatewayWsError("Runtime 未连接，无法切换模型")
    client.request(
        "sessions.patch",
        {"key": connector.session_key, "model": model},
    )


def connect(payload: dict[str, Any]) -> tuple[OpenClawWebSocketConnector, str]:
    websocket_url = resolve_gateway_url(payload)
    token = os.environ.get("OPENCLAW_GATEWAY_TOKEN", "").strip() or resolve_gateway_token()
    session_key = str(payload.get("session_key") or "").strip()
    connector_options: dict[str, Any] = {
        "token": token,
        "agent_id": resolve_agent_id(payload),
        "connection_profile": "chat",
    }
    if session_key:
        connector_options["session_key"] = session_key
    connector = OpenClawWebSocketConnector(
        websocket_url,
        **connector_options,
    )
    connector.connect()
    return connector, websocket_url


def cli_fallback_enabled() -> bool:
    value = os.environ.get("XHAUS_OPENCLAW_AGENT_FALLBACK", "1").strip().lower()
    return value not in {"0", "false", "no", "off"}


def should_use_cli_fallback(message: str) -> bool:
    lower = message.lower()
    return any(
        marker in lower
        for marker in (
            "session_not_found",
            "session not found",
            "没有返回可渲染内容",
            "empty response",
        )
    )


def openclaw_cli_command() -> str:
    return os.environ.get("OPENCLAW_CLI", "").strip() or shutil.which("openclaw") or "openclaw"


def strip_ansi(text: str) -> str:
    return ANSI_RE.sub("", text)


def extract_reply_text(value: Any) -> str:
    if isinstance(value, dict):
        result = value.get("result")
        if isinstance(result, dict):
            payloads = result.get("payloads")
            if isinstance(payloads, list):
                parts: list[str] = []
                for payload in payloads:
                    if isinstance(payload, dict):
                        text = str(payload.get("text") or "").strip()
                        if text:
                            parts.append(text)
                        media_url = str(payload.get("mediaUrl") or "").strip()
                        media_urls = payload.get("mediaUrls")
                        if media_url:
                            parts.append(f"Attachment: {media_url}")
                        if isinstance(media_urls, list):
                            parts.extend(f"Attachment: {url}" for url in media_urls if url)
                    elif isinstance(payload, str) and payload.strip():
                        parts.append(payload.strip())
                if parts:
                    return "\n".join(parts).strip()

        choices = value.get("choices")
        if isinstance(choices, list) and choices:
            first = choices[0]
            if isinstance(first, dict):
                message = first.get("message")
                if isinstance(message, dict) and message.get("content"):
                    return str(message["content"]).strip()
                delta = first.get("delta")
                if isinstance(delta, dict) and delta.get("content"):
                    return str(delta["content"]).strip()

        for key in ("text", "reply", "message", "content", "summary"):
            current = value.get(key)
            if isinstance(current, str) and current.strip():
                return current.strip()
            nested = extract_reply_text(current)
            if nested:
                return nested

    if isinstance(value, list):
        parts = [extract_reply_text(item) for item in value]
        return "\n".join(part for part in parts if part).strip()

    return ""


def parse_cli_reply(stdout: str) -> str:
    clean = strip_ansi(stdout).strip()
    if not clean:
        return ""

    candidates = [clean]
    start = clean.find("{")
    end = clean.rfind("}")
    if start >= 0 and end > start:
        candidates.append(clean[start : end + 1])

    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
        except json.JSONDecodeError:
            continue
        reply = extract_reply_text(parsed)
        if reply:
            return reply

    return clean


def emit_text_chunks(text: str) -> None:
    for index in range(0, len(text), 18):
        emit("delta", text=text[index : index + 18])


def run_openclaw_agent_cli(payload: dict[str, Any], message: str) -> int:
    agent_id = resolve_agent_id(payload)
    timeout = int(float(payload.get("timeout") or 300))
    base_command = [
        openclaw_cli_command(),
        "agent",
        "--message",
        message,
        "--agent",
        agent_id,
    ]
    commands = [
        [*base_command, "--timeout", str(timeout), "--json"],
        [*base_command, "--timeout", str(timeout)],
        base_command,
    ]
    env = os.environ.copy()
    env["NO_COLOR"] = "1"
    env["FORCE_COLOR"] = "0"

    last_detail = ""
    proc: subprocess.CompletedProcess[str] | None = None
    for command in commands:
        try:
            proc = subprocess.run(
                command,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout + 45,
                env=env,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise GatewayWsError(f"OpenClaw agent CLI 调用失败: {exc}") from exc

        if proc.returncode == 0:
            break

        last_detail = strip_ansi(proc.stderr.strip() or proc.stdout.strip())
        lower = last_detail.lower()
        if "unknown option" not in lower and "unknown argument" not in lower:
            break

    if proc is None or proc.returncode != 0:
        raise GatewayWsError(f"OpenClaw agent CLI 返回失败: {last_detail}")

    reply = parse_cli_reply(proc.stdout)
    if not reply:
        raise GatewayWsError("OpenClaw agent CLI 没有返回可渲染内容")

    emit_text_chunks(reply)
    emit("done", text=reply, fallback="openclaw-agent-cli", agent=agent_id)
    return 0


def run_ping(payload: dict[str, Any]) -> int:
    connector: OpenClawWebSocketConnector | None = None
    websocket_url = resolve_gateway_url(payload)
    try:
        connector, websocket_url = connect(payload)
        scopes = connector.granted_scopes()
        writable = connector.can_chat()
        emit(
            "status",
            ok=True,
            writable=writable,
            transport="gateway",
            url=websocket_url,
            scopes=scopes,
            detail="Gateway ready" if writable else pairing_hint("missing operator.write", websocket_url),
        )
        return 0
    except Exception as exc:  # noqa: BLE001
        emit(
            "status",
            ok=False,
            writable=False,
            transport="gateway",
            url=websocket_url,
            detail=pairing_hint(str(exc), websocket_url),
        )
        return 1
    finally:
        if connector:
            connector.disconnect()


def run_chat(payload: dict[str, Any]) -> int:
    connector: OpenClawWebSocketConnector | None = None
    websocket_url = resolve_gateway_url(payload)
    message = str(payload.get("message") or "").strip()
    try:
        if not message:
            raise GatewayWsError("消息不能为空")

        connector, websocket_url = connect(payload)
        if not connector.can_chat():
            raise GatewayWsError(
                "缺少 operator.write 权限，无法发送对话"
                f"（granted: {connector.granted_scopes()}）"
            )

        model_ref = str(payload.get("model") or "").strip()
        if model_ref:
            apply_model_override(connector, model_ref)

        session = OpenClawChatSession(connector)

        def on_delta(delta: str) -> None:
            emit("delta", text=delta)

        final_text = session.send(
            message,
            on_delta=on_delta,
            timeout=float(payload.get("timeout") or 300),
        )
        emit("done", text=final_text)
        return 0
    except Exception as exc:  # noqa: BLE001
        if connector:
            connector.disconnect()
            connector = None
        if (
            message
            and not str(payload.get("model") or "").strip()
            and cli_fallback_enabled()
            and should_use_cli_fallback(str(exc))
        ):
            try:
                return run_openclaw_agent_cli(payload, message)
            except Exception as fallback_exc:  # noqa: BLE001
                emit(
                    "error",
                    message=pairing_hint(
                        f"{exc}；已尝试 OpenClaw agent CLI fallback，但仍失败：{fallback_exc}",
                        websocket_url,
                    ),
                )
                return 2
        emit("error", message=pairing_hint(str(exc), websocket_url))
        return 2
    finally:
        if connector:
            connector.disconnect()


def main() -> int:
    payload = read_payload()
    mode = str(payload.get("mode") or "chat")
    if mode == "ping":
        return run_ping(payload)
    return run_chat(payload)


if __name__ == "__main__":
    raise SystemExit(main())
