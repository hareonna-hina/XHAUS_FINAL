#!/usr/bin/env python3
"""
XHAUS Profile 配置加载示例。

用法（在项目根目录 XHAUS/ 下）:
  python3 examples/load_profile_demo.py
  python3 examples/load_profile_demo.py --preset elegant_maid
  python3 examples/load_profile_demo.py --path /path/to/custom/profile
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow running without installing the package.
_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from xhaus.config import (  # noqa: E402
    available_presets,
    load_from_directory,
    load_preset,
    load_profile,
)


def _print_section(title: str) -> None:
    print()
    print(f"--- {title} ---")


def demo_preset(name: str) -> None:
    result = load_preset(name)
    print(result.report())
    if result.profile:
        _print_documents(result.profile)


def demo_all_presets() -> None:
    presets = available_presets()
    print(f"可用预设: {', '.join(presets) or '(无)'}")
    for name in presets:
        _print_section(f"预设: {name}")
        demo_preset(name)


def demo_missing_documents() -> None:
    """Demonstrate graceful handling when documents are missing."""
    import tempfile

    with tempfile.TemporaryDirectory(prefix="xhaus_demo_") as tmp:
        incomplete = Path(tmp) / "incomplete_role"
        incomplete.mkdir()
        (incomplete / "IDENTITY.md").write_text("# only identity\n", encoding="utf-8")
        _print_section("不完整自定义目录（应报错但不崩溃）")
        result = load_from_directory(incomplete)
        print(result.report())


def _print_documents(profile) -> None:
    for doc in profile.iter_documents():
        status = "OK" if doc.is_loaded else "MISSING"
        preview = ""
        if doc.content:
            first_line = doc.content.strip().splitlines()[0][:60]
            preview = f" | {first_line!r}..."
        print(f"  [{status}] {doc.kind.value}{preview}")


def main() -> int:
    parser = argparse.ArgumentParser(description="XHAUS Profile 加载示例")
    parser.add_argument("--preset", help="加载指定预设，如 default_butler")
    parser.add_argument("--path", help="加载自定义 Profile 目录")
    parser.add_argument("--all-presets", action="store_true", help="加载并展示所有预设")
    parser.add_argument("--demo-missing", action="store_true", help="演示缺失文档时的报错")
    args = parser.parse_args()

    print("XHAUS Profile 配置加载示例")
    print("=" * 40)

    if args.demo_missing:
        demo_missing_documents()
        return 0

    if args.path:
        result = load_profile(path=args.path)
        print(result.report())
        if result.profile:
            _print_documents(result.profile)
        return 0 if result.ok else 1

    if args.preset:
        demo_preset(args.preset)
        return 0

    if args.all_presets:
        demo_all_presets()
        return 0

    # Default: show both presets + missing-doc demo
    demo_all_presets()
    demo_missing_documents()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
