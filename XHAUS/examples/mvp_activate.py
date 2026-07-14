#!/usr/bin/env python3
"""
Non-interactive MVP activation smoke test (requires running OpenClaw Gateway).

  export OPENCLAW_GATEWAY_TOKEN=...
  python3 examples/mvp_activate.py --url ws://127.0.0.1:18789 --preset default_butler
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from xhaus.core.activation import activate_xhaus  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="XHAUS MVP activation")
    parser.add_argument("--url", default="ws://127.0.0.1:18789")
    parser.add_argument("--preset", default="default_butler")
    parser.add_argument("--agent", default=None, help="override XHAUS_AGENT_ID")
    args = parser.parse_args()

    if args.agent:
        import os

        os.environ["XHAUS_AGENT_ID"] = args.agent

    result = activate_xhaus(
        websocket_url=args.url,
        preset_name=args.preset,
        profile_ok=True,
    )
    print(result.report())
    return 0 if result.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
