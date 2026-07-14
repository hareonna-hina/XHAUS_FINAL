"""Small helpers shared by evaluation components."""

from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Mapping

from spec import SkillSpec


def skill_dir_from_forge_result(spec: SkillSpec, forge_result: Any) -> Path:
    data = forge_result.as_dict() if hasattr(forge_result, "as_dict") else dict(forge_result)
    workspace = Path(str(data.get("workspace", "")))
    return workspace / spec.name


def safe_read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def load_json_file(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def list_package_files(skill_dir: Path) -> list[Path]:
    if not skill_dir.exists():
        return []
    return sorted(path for path in skill_dir.rglob("*") if path.is_file())


def relative_file(path: Path, root: Path) -> str:
    try:
        return str(path.relative_to(root))
    except ValueError:
        return str(path)


def normalize_text(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\u4e00-\u9fff]+", " ", value.lower())).strip()


def text_tokens(value: str) -> set[str]:
    return {token for token in normalize_text(value).split() if len(token) >= 3}


def run_executor_subprocess(
    executor_path: Path,
    payload: Mapping[str, Any],
    *,
    timeout_seconds: float,
) -> tuple[bool, dict[str, Any], str, str]:
    script = r'''
from __future__ import annotations
import importlib.util
import json
import sys
from pathlib import Path

executor_path = Path(sys.argv[1])
payload = json.loads(sys.stdin.read() or "{}")
spec = importlib.util.spec_from_file_location("_satellite_eval_executor", executor_path)
module = importlib.util.module_from_spec(spec)
assert spec is not None and spec.loader is not None
spec.loader.exec_module(module)
result = module.run(**payload)
print(json.dumps(result, ensure_ascii=False))
'''
    try:
        completed = subprocess.run(
            [sys.executable, "-B", "-c", script, str(executor_path)],
            input=json.dumps(dict(payload), ensure_ascii=False),
            text=True,
            capture_output=True,
            timeout=timeout_seconds,
            cwd=str(executor_path.parent),
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        return False, {}, exc.stdout or "", (exc.stderr or "") + "\nTIMEOUT"
    if completed.returncode != 0:
        return False, {}, completed.stdout, completed.stderr
    try:
        return True, json.loads(completed.stdout.strip().splitlines()[-1]), completed.stdout, completed.stderr
    except (IndexError, json.JSONDecodeError) as exc:
        return False, {}, completed.stdout, f"{completed.stderr}\nJSON decode failed: {exc}"


def module_available(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, AttributeError, ValueError):
        return False
