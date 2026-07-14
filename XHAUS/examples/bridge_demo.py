#!/usr/bin/env python3
"""
XHAUS MessageBridge demo — stub runtime only, no OpenClaw network.

  python3 examples/bridge_demo.py
"""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from xhaus.core.bridge import (  # noqa: E402
    BridgeAlreadyClosedError,
    BridgeNotMountedError,
    CallbackFrontendAdapter,
    MessageBridge,
)
from xhaus.core.connector import StubRuntimeConnector  # noqa: E402


def main() -> int:
    print("XHAUS MessageBridge 示例")
    print("=" * 40)

    inbound_log: list[str] = []

    frontend = CallbackFrontendAdapter(
        on_inbound=lambda m: inbound_log.append(m.content),
        on_status=lambda s: print(f"  [status] {s.state.value}"),
        on_error=lambda e: print(f"  [error] {e}"),
    )

    bridge = MessageBridge(name="demo")
    bridge.register_frontend(frontend)

    # Error: send before mount
    try:
        bridge.send("hello")
    except BridgeNotMountedError as exc:
        print(f"  预期错误: {exc}")

    connector = StubRuntimeConnector(endpoint="stub://demo")
    bridge.mount(connector)
    print(f"  挂载后: {bridge.status().to_dict()}")

    bridge.send("你好，XHAUS")
    reply = bridge.receive()
    print(f"  Runtime 回复: {reply.content if reply else '(无)'}")

    # Error: double close
    bridge.close()
    bridge.close()
    print(f"  关闭后: {bridge.status().state.value}")

    try:
        bridge.send("after close")
    except BridgeAlreadyClosedError as exc:
        print(f"  预期错误: {exc}")

    print()
    print("完成 — Bridge 未连接真实 OpenClaw。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
