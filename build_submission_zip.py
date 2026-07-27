#!/usr/bin/env python3
"""Build and validate the public XHAUS Release asset.

Examples:
    python build_submission_zip.py --check
    python build_submission_zip.py

The archive intentionally excludes local credentials, dependency folders,
runtime state, caches, and logs. It writes a versioned ZIP plus SHA-256 files
to ``dist/``.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
import zipfile
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
VERSION_FILE = ROOT / "VERSION"
GITHUB_ASSET_LIMIT = 2 * 1024**3
SAFETY_LIMIT = int(1.9 * 1024**3)

REQUIRED_FILES = (
    Path("VERSION"),
    Path("launcher.py"),
    Path("一键启动.bat"),
    Path("start.bat"),
    Path("一键停止.bat"),
    Path("stop.bat"),
    Path("doctor.bat"),
    Path("QUICKSTART.md"),
    Path("demo-llm.env.example"),
    Path("Sand_box/dynamic-sandbox/requirements.txt"),
    Path("XHAUS/requirements.txt"),
    Path("Satellite/requirements.txt"),
    Path("mobilegym/bench_env/requirements.txt"),
    Path("XHAUS_WEBPAGE/backend/package-lock.json"),
    Path("XHAUS_MINIPROGRAMM/backend/package-lock.json"),
    Path("mobilegym/package-lock.json"),
)

SKIP_DIR_NAMES = {
    ".git",
    ".tools",
    ".venv",
    ".run",
    ".vite",
    ".cache",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "__pycache__",
    "node_modules",
    "openclaw_runtime",
    "sandbox_runtime",
    "server_runtime",
    "runs",
    "reports",
    "dist",
    "build",
}

SKIP_FILE_NAMES = {
    ".DS_Store",
    "Thumbs.db",
    "Desktop.ini",
    "demo-llm.env",
    "project.private.config.json",
}

SKIP_SUFFIXES = (
    ".log",
    ".sqlite",
    ".sqlite3",
    ".db",
    ".pyc",
    ".pyo",
)

LFS_HEADER = b"version https://git-lfs.github.com/spec/v1"


def normalize_version(value: str) -> str:
    version = value.strip()
    if not version:
        raise ValueError("VERSION is empty")
    if not version.startswith("v"):
        version = f"v{version}"
    if not all(char.isalnum() or char in ".-_" for char in version):
        raise ValueError(f"invalid version: {version!r}")
    return version


def should_skip_dir(path: Path) -> bool:
    return path.name in SKIP_DIR_NAMES or path.name.startswith(".release-v")


def should_skip_file(path: Path) -> bool:
    if path.name in SKIP_FILE_NAMES or path.name.startswith("~$"):
        return True
    if path.suffix.lower() in SKIP_SUFFIXES:
        return True
    relative = path.relative_to(ROOT).as_posix()
    if relative.endswith("/backend/.env") or path.name == ".env":
        return True
    if path.name.startswith(".env.") and path.name != ".env.example":
        return True
    return False


def discover_files() -> list[Path]:
    files: list[Path] = []
    for base, dirs, names in os.walk(ROOT):
        base_path = Path(base)
        dirs[:] = sorted(
            name for name in dirs if not should_skip_dir(base_path / name)
        )
        for name in sorted(names):
            path = base_path / name
            if not should_skip_file(path):
                files.append(path)
    return files


def validate_source(files: list[Path]) -> None:
    missing = [str(path) for path in REQUIRED_FILES if not (ROOT / path).is_file()]
    if missing:
        raise RuntimeError("release source is incomplete; missing: " + ", ".join(missing))

    relative_files = {path.relative_to(ROOT).as_posix() for path in files}
    forbidden = sorted(
        name
        for name in relative_files
        if name == "demo-llm.env"
        or name.endswith("/.env")
        or "/node_modules/" in f"/{name}/"
        or "/.venv/" in f"/{name}/"
    )
    if forbidden:
        raise RuntimeError("private/generated files would enter archive: " + ", ".join(forbidden))

    pointers = []
    for path in files:
        try:
            if path.stat().st_size <= 1024 and path.read_bytes().startswith(LFS_HEADER):
                pointers.append(path.relative_to(ROOT).as_posix())
        except OSError as exc:
            raise RuntimeError(f"cannot read {path}: {exc}") from exc
    if pointers:
        preview = ", ".join(pointers[:10])
        raise RuntimeError(
            f"Git LFS pointer files found ({len(pointers)}): {preview}. "
            "Run git lfs pull or build from the complete v3 asset."
        )


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(8 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_archive(archive: Path, version: str, expected_count: int) -> None:
    prefix = f"XHAUS-{version}/"
    with zipfile.ZipFile(archive) as handle:
        bad = handle.testzip()
        if bad:
            raise RuntimeError(f"ZIP CRC validation failed at {bad}")
        names = handle.namelist()
        if len(names) != expected_count:
            raise RuntimeError(
                f"ZIP entry count mismatch: expected {expected_count}, got {len(names)}"
            )
        if any(not name.startswith(prefix) for name in names):
            raise RuntimeError("ZIP contains entries outside its versioned top-level folder")
        forbidden = [
            name
            for name in names
            if name.endswith("/demo-llm.env")
            or name.endswith("/.env")
            or "/node_modules/" in name
            or "/.venv/" in name
        ]
        if forbidden:
            raise RuntimeError("ZIP contains private/generated entries: " + ", ".join(forbidden))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--version",
        default=VERSION_FILE.read_text(encoding="utf-8").strip()
        if VERSION_FILE.is_file()
        else "",
        help="release tag, e.g. v4 (defaults to VERSION)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="validate the source tree without creating the large ZIP",
    )
    args = parser.parse_args()
    version = normalize_version(args.version)
    files = discover_files()
    validate_source(files)

    total_size = sum(path.stat().st_size for path in files)
    print(f"version: {version}")
    print(f"source files: {len(files):,}")
    print(f"uncompressed size: {total_size / 1024**3:.2f} GiB")
    print("credentials: excluded (demo-llm.env is never packaged)")
    print("Git LFS pointers: none")
    if args.check:
        print("release source check: OK")
        return 0

    DIST.mkdir(parents=True, exist_ok=True)
    archive = DIST / f"XHAUS-{version}.zip"
    prefix = PurePosixPath(f"XHAUS-{version}")
    print(f"building: {archive}")
    with zipfile.ZipFile(
        archive,
        "w",
        compression=zipfile.ZIP_DEFLATED,
        compresslevel=6,
        allowZip64=True,
    ) as handle:
        for index, path in enumerate(files, start=1):
            relative = PurePosixPath(path.relative_to(ROOT).as_posix())
            handle.write(path, str(prefix / relative))
            if index % 10_000 == 0:
                print(f"  archived {index:,}/{len(files):,} files")

    validate_archive(archive, version, len(files))
    size = archive.stat().st_size
    if size >= GITHUB_ASSET_LIMIT:
        raise RuntimeError(
            f"asset is {size / 1024**3:.2f} GiB, above GitHub's 2 GiB per-file limit"
        )
    if size >= SAFETY_LIMIT:
        print("WARNING: asset is close to GitHub's 2 GiB per-file limit")

    digest = sha256_file(archive)
    checksum = DIST / f"XHAUS-{version}.zip.sha256"
    checksum.write_text(f"{digest}  {archive.name}\n", encoding="ascii")
    sums = DIST / "SHA256SUMS.txt"
    sums.write_text(f"{digest}  {archive.name}\n", encoding="ascii")

    print(f"archive files: {len(files):,}")
    print(f"archive size: {size:,} bytes ({size / 1024**3:.2f} GiB)")
    print(f"sha256: {digest}")
    print(f"archive validation: OK")
    print(f"output: {archive}")
    print(f"checksum: {checksum}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, zipfile.BadZipFile) as exc:
        print(f"[release build error] {exc}", file=sys.stderr)
        raise SystemExit(1)
