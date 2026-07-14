#!/usr/bin/env python3
"""Standalone console chat (skips wizard). Requires running OpenClaw Gateway."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from xhaus.cli.chat import run_console_chat  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="XHAUS console chat")
    parser.add_argument("--url", default="ws://127.0.0.1:18789")
    parser.add_argument("--agent", default=None)
    args = parser.parse_args()
    run_console_chat(args.url, agent_id=args.agent)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
