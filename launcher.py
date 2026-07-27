#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""XHAUS 一键启动 / 停止 / 状态检查（macOS / Windows / Linux 通用）。

用法:
    python launcher.py start    安装依赖并启动全部服务
    python launcher.py stop     停止由本脚本启动的全部服务
    python launcher.py status   查看各服务运行状态
    python launcher.py doctor   检查发布包、运行环境、端口与本地配置
    python launcher.py --version

服务与端口:
    dynamic-sandbox  http://127.0.0.1:8787   生活沙盒 (FastAPI)
    web-backend      http://127.0.0.1:3000   Web 控制台 (Express)
    mini-backend     http://127.0.0.1:3001   小程序后端 + 浏览器控制台 (Express)
    mobilegym        http://127.0.0.1:3002   手机模拟器 (Vite)
    openclaw-gateway ws://127.0.0.1:18790    内置对话网关, 安装于
                                             openclaw_runtime/ 并使用独立配置目录,
                                             不影响系统 OpenClaw

环境变量:
    XHAUS_GATEWAY_PORT=18790        内置网关端口
    XHAUS_USE_SYSTEM_GATEWAY=1      显式复用系统 OpenClaw（默认不启用）
"""

import json
import hashlib
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import traceback
import urllib.request
from datetime import datetime
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(__file__).resolve().parent
RUN_DIR = ROOT / ".run" / "launcher"
LAUNCH_LOG = RUN_DIR / "launcher.log"
VERSION_FILE = ROOT / "VERSION"
APP_VERSION = VERSION_FILE.read_text(encoding="utf-8").strip() if VERSION_FILE.exists() else "dev"
# 动态沙盒原本的默认目录是 ~/.openclaw。作为一键包运行时，所有可写状态
# 必须留在项目内，避免与用户已安装的 OpenClaw 争用同一份快照/上下文文件。
SANDBOX_RUNTIME = ROOT / "sandbox_runtime"
SANDBOX_SNAPSHOT_DIR = SANDBOX_RUNTIME / "snapshots"
SANDBOX_ACTIVE_CONTEXT_PATH = SANDBOX_RUNTIME / "active-context.json"
PLAYWRIGHT_BROWSERS = ROOT / ".run" / "playwright-browsers"
IS_WIN = os.name == "nt"
VENV_DIR = ROOT / ".venv"
VENV_PY = VENV_DIR / ("Scripts" if IS_WIN else "bin") / ("python.exe" if IS_WIN else "python")

WEB_BACKEND = ROOT / "XHAUS_WEBPAGE" / "backend"
MINI_BACKEND = ROOT / "XHAUS_MINIPROGRAMM" / "backend"
SANDBOX_DIR = ROOT / "Sand_box" / "dynamic-sandbox"
MOBILEGYM_DIR = ROOT / "mobilegym"
XHAUS_DIR = ROOT / "XHAUS"

REQUIREMENTS = [
    SANDBOX_DIR / "requirements.txt",
    XHAUS_DIR / "requirements.txt",
    ROOT / "Satellite" / "requirements.txt",
    MOBILEGYM_DIR / "bench_env" / "requirements.txt",
]

GATEWAY_PORT = int(os.environ.get("XHAUS_GATEWAY_PORT", "18790"))
USE_SYSTEM_GATEWAY = os.environ.get("XHAUS_USE_SYSTEM_GATEWAY") == "1"
OPENCLAW_VERSION = "2026.6.1"
OC_RUNTIME = ROOT / "openclaw_runtime"
OC_STATE = OC_RUNTIME / "state"
OC_CONFIG = OC_STATE / "openclaw.json"
OC_TOKEN_FILE = OC_STATE / "gateway.token"
OC_MJS = OC_RUNTIME / "node_modules" / "openclaw" / "openclaw.mjs"
OC_OWNER_FILE = RUN_DIR / "openclaw-gateway.owner"
DEMO_KEYS_FILE = ROOT / "demo-llm.env"
_NODE_CHILD_PROCESS_SUPPORTED = None


def append_launcher_log(level, msg):
    """Best-effort persistent diagnostics for double-click users."""
    try:
        RUN_DIR.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now().astimezone().isoformat(timespec="seconds")
        with LAUNCH_LOG.open("a", encoding="utf-8", newline="\n") as handle:
            for line in str(msg).splitlines() or [""]:
                handle.write(f"{timestamp} [{level}] {line}\n")
    except OSError:
        pass


def info(msg):
    print(f"[XHAUS] {msg}", flush=True)
    append_launcher_log("INFO", msg)


def die(msg):
    print(f"\n[XHAUS][错误] {msg}", flush=True)
    append_launcher_log("ERROR", msg)
    sys.exit(1)


def port_open(port, host="127.0.0.1"):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def http_ok(url, timeout=3):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return 200 <= resp.status < 400
    except Exception:
        return False


NPM_MIRROR = "https://registry.npmmirror.com"
PYPI_MIRROR = "https://pypi.tuna.tsinghua.edu.cn/simple"
PLAYWRIGHT_MIRROR = "https://cdn.npmmirror.com/binaries/playwright"
PYTHON_IMPORT_PROBE = "import fastapi, uvicorn, pydantic, websocket, yaml, openai, playwright"


def file_fingerprint(paths, *extra):
    digest = hashlib.sha256()
    for path in paths:
        path = Path(path)
        digest.update(str(path.relative_to(ROOT)).replace("\\", "/").encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    for value in extra:
        digest.update(str(value).encode("utf-8"))
        digest.update(b"\0")
    return digest.hexdigest()


def read_json(path):
    try:
        parsed = json.loads(Path(path).read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except (OSError, json.JSONDecodeError, TypeError):
        return {}


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def check_release_layout():
    required = [
        ROOT / "launcher.py",
        ROOT / "XHAUS_WEBPAGE" / "backend" / "package.json",
        ROOT / "XHAUS_MINIPROGRAMM" / "backend" / "package.json",
        ROOT / "mobilegym" / "package.json",
        SANDBOX_DIR / "requirements.txt",
        XHAUS_DIR / "requirements.txt",
    ]
    missing = [str(path.relative_to(ROOT)) for path in required if not path.is_file()]
    if missing:
        die(
            "发布包不完整，缺少以下文件：\n  - "
            + "\n  - ".join(missing)
            + "\n请重新下载 v4 Release 中的完整 XHAUS-v4.zip，"
              "不要使用 GitHub 自动生成的 Source code 压缩包。"
        )
    try:
        RUN_DIR.mkdir(parents=True, exist_ok=True)
        probe = RUN_DIR / ".write-test"
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
    except OSError as exc:
        die(
            f"项目目录不可写：{ROOT}\n{exc}\n"
            "请先完整解压到桌面或 D 盘普通目录后再启动；不要直接在 ZIP 内运行，"
            "也不要放在 Program Files 等受保护目录。"
        )


def run(cmd, cwd=None, env=None, check=True, capture=False):
    """前台运行一条命令。Windows 上经 cmd /c 以兼容 npm.cmd。"""
    if IS_WIN:
        cmd = ["cmd", "/c"] + cmd
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, env=env,
                          capture_output=capture, text=capture,
                          encoding="utf-8" if capture else None,
                          errors="replace" if capture else None)
    if check and proc.returncode != 0:
        detail = f"\n{proc.stderr[-800:]}" if capture and proc.stderr else ""
        die(f"命令执行失败 (exit {proc.returncode}): {' '.join(map(str, cmd))}{detail}")
    return proc


def npm_install(cmd, cwd=None, env=None):
    """npm 安装: 官方源失败时自动切换国内镜像 (npmmirror) 重试。"""
    proc = run(cmd, cwd=cwd, env=env, check=False, capture=True)
    if proc.stdout:
        print(proc.stdout.rstrip(), flush=True)
    if proc.returncode == 0:
        return True
    first_detail = "\n".join(
        part.strip() for part in (proc.stdout, proc.stderr) if part and part.strip()
    )
    if re.search(r"\b(EPERM|EBUSY)\b|operation not permitted|resource busy", first_detail, re.I):
        die(
            "npm 依赖文件正在被运行中的服务或安全软件占用。\n"
            "请先双击“一键停止.bat”，确认 Node 进程已退出后重新启动。\n"
            f"详细信息：\n{first_detail[-1200:]}"
        )
    info("npm 官方源安装失败，切换国内镜像 (registry.npmmirror.com) 重试 ...")
    retry = run(
        cmd + ["--registry", NPM_MIRROR],
        cwd=cwd,
        env=env,
        check=False,
        capture=True,
    )
    if retry.stdout:
        print(retry.stdout.rstrip(), flush=True)
    if retry.returncode != 0:
        detail = "\n".join(
            part.strip() for part in (retry.stdout, retry.stderr) if part and part.strip()
        )
        die(
            f"npm 官方源和国内镜像均安装失败 (exit {retry.returncode})。"
            f"\n{detail[-1200:]}"
        )
    return True


def spawn(name, cmd, cwd, env=None):
    """后台启动服务, 日志与 PID 落在 .run/launcher/ 下。"""
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    log = open(RUN_DIR / f"{name}.log", "ab")
    kwargs = dict(cwd=str(cwd), stdout=log, stderr=subprocess.STDOUT,
                  stdin=subprocess.DEVNULL, env=env)
    if IS_WIN:
        kwargs["creationflags"] = (subprocess.CREATE_NEW_PROCESS_GROUP
                                   | getattr(subprocess, "CREATE_NO_WINDOW", 0))
    else:
        kwargs["start_new_session"] = True
    try:
        proc = subprocess.Popen(cmd, **kwargs)
    finally:
        log.close()
    (RUN_DIR / f"{name}.pid").write_text(str(proc.pid), encoding="utf-8")
    return proc


def log_tail(name, limit=1600):
    try:
        data = (RUN_DIR / f"{name}.log").read_bytes()[-limit:]
        return data.decode("utf-8", errors="replace").strip()
    except OSError:
        return ""


def wait_http(name, url, timeout=90, process=None):
    start = time.time()
    while time.time() - start < timeout:
        if http_ok(url):
            info(f"{name} 就绪: {url}")
            return True
        if process is not None and process.poll() is not None:
            detail = log_tail(name)
            info(
                f"{name} 启动后立即退出 (exit {process.returncode})。"
                + (f"\n最后日志：\n{detail}" if detail else "")
            )
            return False
        time.sleep(1)
    detail = log_tail(name)
    if detail:
        info(f"{name} 在 {timeout} 秒内未就绪。最后日志：\n{detail}")
    return False


def node_bin(tool):
    return shutil.which(tool)


def windows_listening_pids(port):
    if not IS_WIN:
        return []
    try:
        listing = subprocess.run(
            ["netstat", "-ano", "-p", "tcp"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    pids = []
    for line in listing.splitlines():
        if "LISTENING" not in line:
            continue
        columns = line.split()
        if len(columns) >= 5 and columns[1].endswith(f":{port}") and columns[-1].isdigit():
            pids.append(int(columns[-1]))
    return list(dict.fromkeys(pids))


def windows_process_command_line(pid):
    if not IS_WIN:
        return ""
    try:
        probe = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                f"(Get-CimInstance Win32_Process -Filter 'ProcessId = {int(pid)}').CommandLine",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        return probe.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def port_owner_detail(port):
    """Return a best-effort owner description without killing anything."""
    if IS_WIN:
        try:
            pids = windows_listening_pids(port)
            if not pids:
                return ""
            pid = str(pids[0])
            task = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
            ).stdout.strip()
            image = task.split('","', 1)[0].strip('"') if task else "未知进程"
            return f"占用者: {image} (PID {pid})"
        except (OSError, subprocess.SubprocessError):
            return ""
    try:
        result = subprocess.run(
            ["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        rows = result.stdout.strip().splitlines()
        return f"占用者: {rows[1]}" if len(rows) > 1 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def node_child_process_supported(node):
    """检查 Node 能否拉起 Vite 实际依赖的 esbuild 子进程。"""
    global _NODE_CHILD_PROCESS_SUPPORTED
    if _NODE_CHILD_PROCESS_SUPPORTED is not None:
        return _NODE_CHILD_PROCESS_SUPPORTED
    esbuild = MOBILEGYM_DIR / "node_modules" / "@esbuild" / "win32-x64" / "esbuild.exe"
    child = str(esbuild if IS_WIN and esbuild.exists() else node)
    probe = (
        "const {spawnSync}=require('node:child_process');"
        "const r=spawnSync(process.argv[1],['--version']);"
        "process.exit(r.error ? 1 : 0);"
    )
    try:
        result = subprocess.run(
            [node, "-e", probe, child], cwd=ROOT, timeout=10,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        _NODE_CHILD_PROCESS_SUPPORTED = result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        _NODE_CHILD_PROCESS_SUPPORTED = False
    if not _NODE_CHILD_PROCESS_SUPPORTED:
        info("检测到当前 Windows 阻止 Node 创建子进程（spawn EPERM）；"
             "原生 Vite 无法在当前权限下运行。")
    return _NODE_CHILD_PROCESS_SUPPORTED


def read_env_file(path):
    result = {}
    if not path.exists():
        return result
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            result[key.strip()] = value.strip()
    return result


def merge_env_file(path, updates, overwrite=False):
    """合并 .env；overwrite=True 时用 updates 覆盖同名已有键。"""
    existing = read_env_file(path)
    changed = {
        key: value
        for key, value in updates.items()
        if key not in existing or (overwrite and existing[key] != value)
    }
    if not changed:
        return False
    lines = path.read_text(encoding="utf-8").rstrip("\n").splitlines() if path.exists() else []
    written = set()
    result = []
    for line in lines:
        key, sep, _ = line.partition("=")
        key = key.strip()
        if overwrite and sep and key in changed:
            result.append(f"{key}={changed[key]}")
            written.add(key)
        else:
            result.append(line)
    result += [f"{key}={value}" for key, value in changed.items() if key not in written]
    path.write_text("\n".join(result) + "\n", encoding="utf-8")
    return True


def check_prereqs():
    if sys.version_info < (3, 10):
        die(f"需要 Python 3.10+，当前为 {sys.version.split()[0]}。"
            "请安装新版 Python: https://www.python.org/downloads/")
    node = node_bin("node")
    if not node:
        die("未找到 Node.js。请安装 Node.js 18+ (推荐 22+):\n"
            "  macOS:   brew install node  或访问 https://nodejs.org\n"
            "  Windows: winget install OpenJS.NodeJS.LTS  或访问 https://nodejs.org")
    out = subprocess.run(
        [node, "--version"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    ).stdout.strip()
    m = re.match(r"v(\d+)", out)
    major = int(m.group(1)) if m else 0
    if major < 18:
        die(f"Node.js 版本过低 ({out})，需要 18+ (推荐 22+)。")
    if major < 22:
        info(f"提示: 当前 Node {out}，mobilegym 官方建议 22+，一般仍可运行。")
    if major % 2 == 1:
        info(f"提示: 当前 Node {out} 为非 LTS 主版本；公开 Release 推荐使用 Node 22 或 24 LTS。")
    if not node_bin("npm"):
        die("未找到 npm，请重新安装 Node.js。")
    info(
        f"环境检查通过: XHAUS {APP_VERSION} / "
        f"Python {sys.version.split()[0]} ({sys.executable}) / Node {out}"
    )


def check_lfs_assets():
    """检测媒体文件是否仍是 Git LFS 指针（ZIP 下载不含 LFS 内容会导致界面空白）。"""
    probe = WEB_BACKEND / "public" / "assets" / "start-ui-reference.png"
    try:
        if probe.exists() and probe.stat().st_size < 400 \
                and probe.read_bytes()[:24].startswith(b"version https://git-lfs"):
            info("警告: 图片资源是 Git LFS 指针（可能来自不含 LFS 的 ZIP 下载），"
                 "网页会缺少美术素材。请使用附带完整资源的项目包，"
                 "或安装 git-lfs 后重新 git clone 本仓库。")
    except Exception:
        pass


def venv_healthy():
    if not VENV_PY.is_file():
        return False
    try:
        probe = subprocess.run(
            [str(VENV_PY), "-c", "import sys; print(sys.version_info[:2])"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        return probe.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def remove_broken_venv():
    try:
        resolved = VENV_DIR.resolve()
        if resolved.parent != ROOT.resolve() or resolved.name != ".venv":
            die(f"拒绝清理非项目虚拟环境目录：{resolved}")
        shutil.rmtree(resolved)
    except OSError as exc:
        die(
            f"检测到损坏的 .venv，但无法自动清理：{exc}\n"
            "请先双击“一键停止.bat”，关闭占用该目录的 Python 进程后重试。"
        )


def python_imports_ok(env):
    try:
        return subprocess.run(
            [str(VENV_PY), "-c", PYTHON_IMPORT_PROBE],
            env=env,
            timeout=30,
            capture_output=True,
        ).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def ensure_venv():
    # pip decodes requirements files with the Windows locale by default.
    # Force UTF-8 mode for both double-click and direct launcher.py usage.
    pip_env = os.environ.copy()
    pip_env["PYTHONUTF8"] = "1"
    pip_env["PYTHONIOENCODING"] = "utf-8"
    pip_env["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"

    for requirement in REQUIREMENTS:
        if not requirement.is_file():
            die(f"缺少 Python 依赖清单：{requirement.relative_to(ROOT)}")

    if VENV_DIR.exists() and not venv_healthy():
        info("检测到损坏或已失效的 .venv，正在自动重建 ...")
        remove_broken_venv()

    if not VENV_PY.is_file():
        info("创建 Python 虚拟环境 .venv ...")
        rc = subprocess.run([sys.executable, "-m", "venv", str(VENV_DIR)]).returncode
        if rc != 0:
            die(
                "创建虚拟环境失败。请确认当前目录可写，并在 Python 安装器中启用 pip/venv。"
            )
    if not venv_healthy():
        die("虚拟环境创建后仍无法运行；请把项目移动到较短的纯英文路径后重试。")

    fingerprint = file_fingerprint(
        REQUIREMENTS,
        f"python={sys.version_info.major}.{sys.version_info.minor}",
        "extra=requests",
    )
    stamp_path = VENV_DIR / ".xhaus-deps.json"
    stamp = read_json(stamp_path)
    if stamp.get("fingerprint") == fingerprint and python_imports_ok(pip_env):
        info("Python 依赖未变化且校验通过，跳过安装。")
        ensure_playwright_chromium()
        return

    args = [
        str(VENV_PY),
        "-m",
        "pip",
        "install",
        "-q",
        "--disable-pip-version-check",
        "--prefer-binary",
        "--retries",
        "2",
        "--timeout",
        "20",
    ]
    for req in REQUIREMENTS:
        args += ["-r", str(req)]
    args += ["requests"]  # bench_env 代码依赖但其 requirements.txt 未列出
    info("安装 Python 依赖 (fastapi / uvicorn / websocket-client 等) ...")
    rc = subprocess.run(args, env=pip_env).returncode
    if rc != 0:
        info("PyPI 官方源安装失败，切换国内镜像 (清华源) 重试 ...")
        rc = subprocess.run(args + ["-i", PYPI_MIRROR], env=pip_env).returncode
    if rc != 0:
        die(
            "Python 依赖安装失败。请检查网络、代理或杀毒软件后重试；"
            f"诊断日志：{LAUNCH_LOG}"
        )
    if not python_imports_ok(pip_env):
        die("Python 依赖安装完成但导入校验失败，请运行 doctor.bat 查看诊断信息。")
    write_json(
        stamp_path,
        {
            "version": APP_VERSION,
            "fingerprint": fingerprint,
            "python": sys.version.split()[0],
        },
    )
    info("Python 依赖就绪。")
    ensure_playwright_chromium()


def ensure_playwright_chromium():
    """GUI 任务执行需要 Playwright Chromium; 安装失败只降级不阻塞启动。"""
    PLAYWRIGHT_BROWSERS.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    # 不使用用户 AppData，避免受管 Windows 对该目录的写入限制，也让一键包可搬迁。
    env["PLAYWRIGHT_BROWSERS_PATH"] = str(PLAYWRIGHT_BROWSERS)
    # 不在此处调用 sync_playwright()：某些受管 Windows 会限制进程管道，
    # 即便浏览器二进制已完整存在也会让检测误判为“未安装”并反复下载。
    has_browser = any(PLAYWRIGHT_BROWSERS.glob("chromium-*/chrome-*/chrome.exe"))
    if has_browser:
        return
    info("安装 Playwright Chromium（GUI 手机操作功能需要，约 150MB）...")
    rc = subprocess.run([str(VENV_PY), "-m", "playwright", "install", "chromium"], env=env).returncode
    if rc != 0:
        info("官方源下载失败，切换国内镜像 (npmmirror CDN) 重试 ...")
        env["PLAYWRIGHT_DOWNLOAD_HOST"] = PLAYWRIGHT_MIRROR
        rc = subprocess.run([str(VENV_PY), "-m", "playwright", "install", "chromium"],
                            env=env).returncode
    if rc != 0:
        info("警告: Chromium 安装失败，MobileGym GUI 执行不可用（其余功能不受影响）。")


def npm_tree_ok(path, env):
    """Validate an existing pre-v4 node_modules without mutating it."""
    try:
        result = run(
            ["npm", "ls", "--depth=0", "--silent"],
            cwd=path,
            env=env,
            check=False,
            capture=True,
        )
        return result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def ensure_npm_deps():
    jobs = [
        ("Web 后端", WEB_BACKEND, {}, Path("express/package.json")),
        ("小程序后端", MINI_BACKEND, {}, Path("express/package.json")),
        (
            "mobilegym",
            MOBILEGYM_DIR,
            {"PUPPETEER_SKIP_DOWNLOAD": "1"},
            Path("vite/bin/vite.js"),
        ),
    ]
    node_version = subprocess.run(
        [node_bin("node"), "--version"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    ).stdout.strip()
    for label, path, extra_env, verify_rel in jobs:
        package_lock = path / "package-lock.json"
        package_json = path / "package.json"
        source = package_lock if package_lock.is_file() else package_json
        if not source.is_file():
            die(f"{label} 缺少 {source.name}，发布包不完整。")
        fingerprint = file_fingerprint([source], f"node={node_version}")
        node_modules = path / "node_modules"
        stamp_path = node_modules / ".xhaus-deps.json"
        stamp = read_json(stamp_path)
        if (
            (node_modules / verify_rel).is_file()
            and stamp.get("fingerprint") == fingerprint
        ):
            info(f"{label} npm 依赖未变化且校验通过，跳过安装。")
            continue
        env = os.environ.copy()
        env.update(extra_env)
        if (
            (node_modules / verify_rel).is_file()
            and not stamp.get("fingerprint")
            and npm_tree_ok(path, env)
        ):
            write_json(
                stamp_path,
                {
                    "version": APP_VERSION,
                    "fingerprint": fingerprint,
                    "node": node_version,
                    "adopted": True,
                },
            )
            info(f"{label} 旧版 npm 依赖校验通过，已升级指纹并跳过重装。")
            continue
        if node_modules.exists():
            info(f"检测到 {label} npm 依赖不完整、过期或 Node 版本已变化，正在修复 ...")
        sub = "ci" if (path / "package-lock.json").exists() else "install"
        info(f"安装 {label} npm 依赖 (npm {sub}) ...")
        npm_install(
            [
                "npm",
                sub,
                "--no-audit",
                "--no-fund",
                "--fetch-retries=2",
                "--fetch-timeout=60000",
            ],
            cwd=path,
            env=env,
        )
        if not (node_modules / verify_rel).is_file():
            die(f"{label} npm 安装结束但关键文件缺失：node_modules/{verify_rel}")
        write_json(
            stamp_path,
            {
                "version": APP_VERSION,
                "fingerprint": fingerprint,
                "node": node_version,
            },
        )


def ensure_mobilegym_data():
    """MobileGym 应用内容数据: 已解压则跳过, 有分卷则自动恢复, 否则仅提示。"""
    data_dir = MOBILEGYM_DIR / "mobilegym-data"
    if data_dir.is_dir():
        return
    restore = MOBILEGYM_DIR / "demo-data" / "restore-demo-data.py"
    parts = list((MOBILEGYM_DIR / "demo-data").glob("mobilegym-data-*.tar.0*"))
    if restore.exists() and parts and all(p.stat().st_size > 1024 for p in parts):
        info("恢复 MobileGym 应用数据（约 2.4GB，仅首次需要）...")
        rc = subprocess.run([str(VENV_PY), str(restore)]).returncode
        if rc == 0 and data_dir.is_dir():
            info("MobileGym 应用数据已恢复。")
        else:
            info("警告: MobileGym 数据恢复失败，App 内容图片会缺失（不影响其他功能）。")
    else:
        info("提示: 未找到 MobileGym 数据包（mobilegym-data/ 或 demo-data 分卷），"
             "手机模拟器可用但 App 内容图片会缺失。")


def ensure_env_files():
    web_env = WEB_BACKEND / ".env"
    if not web_env.exists():
        info("生成 Web 后端 .env (随机 JWT_SECRET) ...")
        web_env.write_text(
            f"PORT=3000\n"
            f"JWT_SECRET={secrets.token_hex(32)}\n"
            f"XHAUS_PYTHON={VENV_PY}\n"
            f"MOBILEGYM_ROOT={MOBILEGYM_DIR}\n"
            f"MOBILEGYM_ENV_URL=http://127.0.0.1:3002\n"
            f"MOBILEGYM_LIVE_DEMO_URL=http://127.0.0.1:3002/web/index.html\n"
            f"MOBILEGYM_LIVE_API_BASE=http://127.0.0.1:3000\n"
            f"MOBILEGYM_PYTHON={VENV_PY}\n",
            encoding="utf-8")
    mini_env = MINI_BACKEND / ".env"
    if not mini_env.exists():
        info("生成小程序后端 .env (PORT=3001, 随机 JWT_SECRET) ...")
        mini_env.write_text(
            f"PORT=3001\n"
            f"JWT_SECRET={secrets.token_hex(32)}\n"
            f"XHAUS_PYTHON={VENV_PY}\n"
            f"XHUAS_WEB_RUNTIME_ROOT={WEB_BACKEND.parent / 'server_runtime'}\n",
            encoding="utf-8")
    demo_keys = read_env_file(DEMO_KEYS_FILE)
    if demo_keys:
        if merge_env_file(web_env, demo_keys):
            info(f"已从 demo-llm.env 合并 {len(demo_keys)} 项演示配置到 Web 后端 .env。")


# ---------------- OpenClaw Gateway ----------------

def oc_env():
    env = os.environ.copy()
    env["OPENCLAW_STATE_DIR"] = str(OC_STATE)
    env["OPENCLAW_CONFIG_PATH"] = str(OC_CONFIG)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def oc_cli(args, capture=True, check=False):
    node = node_bin("node")
    kwargs = {"timeout": 120}
    if capture:
        kwargs.update(capture_output=True, text=True,
                      encoding="utf-8", errors="replace")
    return subprocess.run([node, str(OC_MJS)] + args, env=oc_env(), **kwargs)


def ensure_bundled_openclaw():
    package_json = OC_RUNTIME / "node_modules" / "openclaw" / "package.json"
    installed = str(read_json(package_json).get("version") or "")
    if OC_MJS.is_file() and installed == OPENCLAW_VERSION:
        info(f"内置 OpenClaw {installed} 已安装且校验通过，跳过下载。")
        return
    if OC_RUNTIME.exists():
        info(
            "检测到内置 OpenClaw 不完整或版本不匹配"
            f"（当前 {installed or '未知'}，需要 {OPENCLAW_VERSION}），正在修复 ..."
        )
    else:
        info(f"下载内置 OpenClaw {OPENCLAW_VERSION}（约 360MB，仅首次需要）...")
    OC_RUNTIME.mkdir(parents=True, exist_ok=True)
    npm_install(
        [
            "npm",
            "install",
            "--prefix",
            str(OC_RUNTIME),
            f"openclaw@{OPENCLAW_VERSION}",
            "--no-audit",
            "--no-fund",
            "--fetch-retries=2",
            "--fetch-timeout=60000",
        ],
        cwd=ROOT,
    )
    installed = str(read_json(package_json).get("version") or "")
    if not OC_MJS.is_file() or installed != OPENCLAW_VERSION:
        die("内置 OpenClaw 安装失败，请检查网络后重试。")


def normalize_agent_id(value):
    slug = re.sub(r"[^a-z0-9_-]+", "-", value.strip().lower()).strip("-")[:64]
    return slug or "main"


def preset_agents():
    """从 XHAUS 人格预设目录生成内置网关的 agent 清单, 并拷贝 profile 文档。"""
    presets_dir = XHAUS_DIR / "xhaus" / "templates" / "profiles" / "presets"
    agents = []
    if not presets_dir.is_dir():
        return agents
    for preset in sorted(presets_dir.iterdir()):
        if not preset.is_dir():
            continue
        agent_id = normalize_agent_id(preset.name)
        workspace = OC_STATE / f"workspace-{agent_id}"
        workspace.mkdir(parents=True, exist_ok=True)
        for doc in preset.glob("*.md"):
            target = workspace / doc.name
            if not target.exists():
                shutil.copyfile(doc, target)
        agents.append({
            "id": agent_id,
            "name": agent_id,
            "workspace": str(workspace),
            "agentDir": str(OC_STATE / "agents" / agent_id / "agent"),
        })
    return agents


def bootstrap_oc_config():
    OC_STATE.mkdir(parents=True, exist_ok=True)
    (OC_STATE / "workspace").mkdir(exist_ok=True)
    if OC_CONFIG.exists() and OC_TOKEN_FILE.exists():
        token = OC_TOKEN_FILE.read_text(encoding="utf-8").strip()
        try:
            cfg = json.loads(OC_CONFIG.read_text(encoding="utf-8"))
            gateway = cfg.setdefault("gateway", {})
            changed = False
            for key, value in (("mode", "local"), ("port", GATEWAY_PORT),
                               ("bind", "loopback")):
                if gateway.get(key) != value:
                    gateway[key] = value
                    changed = True
            auth = gateway.setdefault("auth", {})
            if auth.get("mode") != "token" or auth.get("token") != token:
                auth.update({"mode": "token", "token": token})
                changed = True
            chat_completions = gateway.setdefault("http", {}) \
                .setdefault("endpoints", {}).setdefault("chatCompletions", {})
            if chat_completions.get("enabled") is not True:
                chat_completions["enabled"] = True
                changed = True
            if changed:
                OC_CONFIG.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        except (OSError, json.JSONDecodeError):
            pass
        return token
    token = secrets.token_hex(24)
    cfg = {
        "gateway": {
            "mode": "local",
            "port": GATEWAY_PORT,
            "bind": "loopback",
            "auth": {"mode": "token", "token": token},
            "http": {"endpoints": {"chatCompletions": {"enabled": True}}},
        },
        "agents": {
            "defaults": {"workspace": str(OC_STATE / "workspace")},
            "list": preset_agents(),
        },
    }
    OC_CONFIG.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    OC_TOKEN_FILE.write_text(token, encoding="utf-8")
    info(f"已生成内置网关配置（含 {len(cfg['agents']['list'])} 个人格 Agent，"
         "独立目录 openclaw_runtime/state，不影响系统环境）。")
    return token


def sync_models_into_gateway():
    """把 Web 后端 .env 中的 LLM Key 写入内置网关的模型目录, 并设默认模型。"""
    env_vars = read_env_file(WEB_BACKEND / ".env")
    if not any(k.endswith("_API_KEY") and v for k, v in env_vars.items()):
        info("提示: Web 后端 .env 未配置任何 LLM Key，网关无可用模型，"
             "对话会返回模型错误。可在 demo-llm.env 中提供演示 Key。")
        return
    node = node_bin("node")
    env = oc_env()
    dry = subprocess.run(
        [node, "scripts/sync-openclaw-models.js", "--dry-run"],
        cwd=str(WEB_BACKEND),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    refs = []
    if dry.returncode == 0:
        try:
            models = json.loads(dry.stdout)["synced_models"]
            preferred = env_vars.get("DEFAULT_CHAT_MODEL", "")
            models.sort(key=lambda m: m["id"] != preferred)
            refs = [m["ref"] for m in models]
        except Exception:
            refs = []
    if not refs:
        detail = (dry.stderr or dry.stdout or "")[-200:].strip()
        info(f"模型同步预检失败，跳过（{detail or '无可读取的错误输出'}）。")
        return
    result = subprocess.run(
        [node, "scripts/sync-openclaw-models.js"],
        cwd=str(WEB_BACKEND),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "")[-200:].strip()
        info(f"模型同步失败，跳过（{detail or '无可读取的错误输出'}）。")
        return
    cfg = json.loads(OC_CONFIG.read_text(encoding="utf-8"))
    cfg.setdefault("agents", {}).setdefault("defaults", {}) \
       .setdefault("model", {})["primary"] = refs[0]
    OC_CONFIG.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    info(f"已同步 {len(refs)} 个模型到内置网关，默认模型: {refs[0]}")


def bridge_ping(token):
    env = oc_env()
    env["XHAUS_DEFAULT_WEBSOCKET"] = f"ws://127.0.0.1:{GATEWAY_PORT}"
    env["OPENCLAW_GATEWAY_TOKEN"] = token
    try:
        proc = subprocess.run(
            [str(VENV_PY), "frontend_chat_bridge.py"],
            input='{"mode":"ping"}', cwd=str(XHAUS_DIR), env=env,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=60)
        for line in proc.stdout.splitlines():
            line = line.strip()
            if line.startswith("{"):
                return json.loads(line)
    except Exception:
        pass
    return {}


def auto_pair_device(token):
    """自动批准本机设备配对, 打通对话及模型切换所需权限。"""
    uuid_re = re.compile(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    for _ in range(4):
        status = bridge_ping(token)
        scopes = status.get("scopes") if isinstance(status.get("scopes"), list) else []
        if status.get("writable") and "operator.admin" in scopes:
            info("对话链路就绪: Gateway ready (operator.write/admin 已授权)。")
            return True
        listing = oc_cli(["devices", "list"])
        pending = uuid_re.findall(listing.stdout or "")
        if not pending:
            time.sleep(2)
            continue
        for req_id in dict.fromkeys(pending):
            oc_cli(["devices", "approve", req_id])
        time.sleep(1)
    status = bridge_ping(token)
    scopes = status.get("scopes") if isinstance(status.get("scopes"), list) else []
    if status.get("writable") and "operator.admin" in scopes:
        info("对话链路就绪: Gateway ready (operator.write/admin 已授权)。")
        return True
    info(f"设备自动配对未完成: {status.get('detail', '未知状态')}")
    return False


def gateway_env_updates(token):
    ws = f"ws://127.0.0.1:{GATEWAY_PORT}"
    return {
        "OPENCLAW_GATEWAY_TOKEN": token,
        "OPENCLAW_GATEWAY_URL": ws,
        "XHAUS_DEFAULT_WEBSOCKET": ws,
        "OPENCLAW_CHAT_COMPLETIONS_URL": f"http://127.0.0.1:{GATEWAY_PORT}/v1/chat/completions",
        "OPENCLAW_AUTHORIZATION": f"Bearer {token}",
        "OPENCLAW_STATE_DIR": str(OC_STATE),
        "OPENCLAW_CONFIG_PATH": str(OC_CONFIG),
        "OPENCLAW_CLI": str(OC_RUNTIME / "node_modules" / ".bin"
                            / ("openclaw.cmd" if IS_WIN else "openclaw")),
    }


def prepare_gateway():
    """返回 'external' / 'system' / 'bundled' / None。须在启动后端前调用。"""
    if USE_SYSTEM_GATEWAY:
        OC_OWNER_FILE.unlink(missing_ok=True)
        if port_open(GATEWAY_PORT):
            info(f"OpenClaw Gateway 已在端口 {GATEWAY_PORT} 运行，直接使用。")
            return "external"
        system_cli = shutil.which("openclaw")
        if system_cli:
            info(f"使用系统 openclaw CLI 启动 Gateway (端口 {GATEWAY_PORT}) ...")
            cmd = [system_cli, "gateway", "--port", str(GATEWAY_PORT)]
            if IS_WIN:
                cmd = ["cmd", "/c"] + cmd
            spawn("openclaw-gateway", cmd, ROOT)
            for _ in range(90):
                if port_open(GATEWAY_PORT):
                    info("OpenClaw Gateway 就绪。")
                    return "system"
                time.sleep(1)
            info("系统 Gateway 未能启动（详见 .run/launcher/openclaw-gateway.log），"
                 "改用内置网关。")
    if port_open(GATEWAY_PORT) and OC_CONFIG.exists() and OC_TOKEN_FILE.exists():
        info(f"内置 OpenClaw Gateway 已在端口 {GATEWAY_PORT} 运行，直接使用。")
        return "bundled"
    # 内置网关
    ensure_bundled_openclaw()
    token = bootstrap_oc_config()
    sync_models_into_gateway()
    updates = gateway_env_updates(token)
    for env_path in (WEB_BACKEND / ".env", MINI_BACKEND / ".env"):
        merge_env_file(env_path, updates, overwrite=True)
    node = node_bin("node")
    info(f"启动内置 OpenClaw Gateway (端口 {GATEWAY_PORT}) ...")
    spawn("openclaw-gateway",
          [node, str(OC_MJS), "gateway", "--port", str(GATEWAY_PORT),
           "--allow-unconfigured"],
          ROOT, env=oc_env())
    OC_OWNER_FILE.write_text("bundled\n", encoding="utf-8")
    for _ in range(30):
        if port_open(GATEWAY_PORT):
            info("内置 Gateway 已监听。")
            return "bundled"
        time.sleep(1)
    info("内置 Gateway 未能在 30 秒内监听端口 "
         "(详见 .run/launcher/openclaw-gateway.log)，对话功能可能不可用。")
    return None


def services():
    node = node_bin("node")
    vite = MOBILEGYM_DIR / "node_modules" / "vite" / "bin" / "vite.js"
    # MobileGym 依赖 Vite 的 import.meta.glob、开发服务器插件和资源代理；
    # 不能用简化的静态回退代替，否则应用会在初始化时黑屏。
    mobilegym_cmd = [node, str(vite), "--host", "127.0.0.1", "--port", "3002", "--strictPort"]
    return [
        {
            "name": "dynamic-sandbox",
            "cmd": [str(VENV_PY), "-m", "uvicorn", "app.main:app",
                    "--host", "127.0.0.1", "--port", "8787", "--no-access-log"],
            "cwd": SANDBOX_DIR,
            "port": 8787,
            "health": "http://127.0.0.1:8787/health",
        },
        {
            "name": "mobilegym",
            "cmd": mobilegym_cmd,
            "cwd": MOBILEGYM_DIR,
            "port": 3002,
            "health": "http://127.0.0.1:3002/",
        },
        {
            "name": "web-backend",
            "cmd": [node, "src/server.js"],
            "cwd": WEB_BACKEND,
            "port": 3000,
            "health": "http://127.0.0.1:3000/health",
        },
        {
            "name": "mini-backend",
            "cmd": [node, "src/server.js"],
            "cwd": MINI_BACKEND,
            "port": 3001,
            "health": "http://127.0.0.1:3001/health",
        },
    ]


def cmd_start():
    print("=" * 56)
    print(f"  XHAUS {APP_VERSION} 本地 Demo 一键启动")
    print("=" * 56)
    append_launcher_log("START", f"start requested; root={ROOT}; python={sys.executable}")
    check_release_layout()
    check_prereqs()
    stop_legacy_mobilegym_fallback()
    check_lfs_assets()
    ensure_venv()
    ensure_npm_deps()
    if not node_child_process_supported(node_bin("node")):
        die(
            "MobileGym 仅使用原生 Vite，但 Windows 拒绝 Node 启动 esbuild 子进程（spawn EPERM）。\n"
            "这不是 Node 版本问题。请在终端防护或企业 VPN 策略中允许 node.exe 创建子进程，\n"
            "并允许 mobilegym\\node_modules\\@esbuild\\win32-x64\\esbuild.exe；完成后重新运行一键启动。"
        )
    ensure_mobilegym_data()
    ensure_env_files()

    # 不继承用户系统环境中遗留的 OpenClaw / Python / MobileGym 路径。
    # 动态沙盒的快照和上下文也固定写入一键包自己的运行目录。
    SANDBOX_SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    service_env = os.environ.copy()
    service_env.update({
        "XHAUS_PYTHON": str(VENV_PY),
        "MOBILEGYM_PYTHON": str(VENV_PY),
        "MOBILEGYM_ROOT": str(MOBILEGYM_DIR),
        "XHUAS_WEB_RUNTIME_ROOT": str(WEB_BACKEND.parent / "server_runtime"),
        "SANDBOX_SNAPSHOT_DIR": str(SANDBOX_SNAPSHOT_DIR),
        "SANDBOX_ACTIVE_CONTEXT_PATH": str(SANDBOX_ACTIVE_CONTEXT_PATH),
        "PLAYWRIGHT_BROWSERS_PATH": str(PLAYWRIGHT_BROWSERS),
    })

    gateway_mode = prepare_gateway()
    if gateway_mode == "bundled":
        token = OC_TOKEN_FILE.read_text(encoding="utf-8").strip()
        # dotenv 默认不会覆盖父进程的同名环境变量。这里必须显式覆盖，
        # 否则已有系统 OpenClaw 时后端仍会误连到系统网关。
        service_env.update(gateway_env_updates(token))

    started = {}
    for svc in services():
        if http_ok(svc["health"]):
            info(f"{svc['name']} 已在运行 (端口 {svc['port']})，跳过。")
            continue
        if port_open(svc["port"]):
            owner = port_owner_detail(svc["port"])
            die(f"端口 {svc['port']} 被其他程序占用，无法启动 {svc['name']}。\n"
                f"{owner + chr(10) if owner else ''}"
                f"请先关闭占用端口的程序，或运行: python launcher.py stop")
        info(f"启动 {svc['name']} (端口 {svc['port']}) ...")
        started[svc["name"]] = spawn(
            svc["name"], svc["cmd"], svc["cwd"], env=service_env
        )

    failed = [
        svc["name"]
        for svc in services()
        if not wait_http(
            svc["name"],
            svc["health"],
            process=started.get(svc["name"]),
        )
    ]
    if failed:
        die(f"以下服务未能就绪: {', '.join(failed)}。"
            f"日志见 {RUN_DIR}/<服务名>.log")

    if gateway_mode == "bundled":
        token = OC_TOKEN_FILE.read_text(encoding="utf-8").strip()
        auto_pair_device(token)

    print()
    print("=" * 56)
    print("  全部服务已启动")
    print("-" * 56)
    print("  Web 控制台 (主入口):  http://127.0.0.1:3000")
    print("  小程序后端控制台:     http://127.0.0.1:3001")
    print("  MobileGym 手机模拟器: http://127.0.0.1:3002")
    print("  生活沙盒 API:         http://127.0.0.1:8787/docs")
    print("-" * 56)
    print("  停止全部服务: 双击 一键停止 或 python launcher.py stop")
    print("=" * 56)
    try:
        import webbrowser
        webbrowser.open("http://127.0.0.1:3000")
    except Exception:
        pass


def kill_pid(pid):
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                           capture_output=True)
        else:
            os.killpg(pid, 15)
    except (ProcessLookupError, PermissionError, OSError):
        try:
            os.kill(pid, 15)
        except Exception:
            pass


def stop_legacy_mobilegym_fallback():
    """升级后清理旧版静态回退，确保 3002 真正切换回原生 Vite。"""
    pid_file = RUN_DIR / "mobilegym.pid"
    candidates = set()
    try:
        candidates.add(int(pid_file.read_text(encoding="utf-8").strip()))
    except (OSError, ValueError):
        pass

    # 旧版脚本可能由提升权限的窗口启动，PID 文件未及时更新。端口监听者才是
    # 可靠来源；仅在命令行确认是我们的静态回退后才会停止，绝不碰其他 3002 服务。
    if IS_WIN:
        try:
            listing = subprocess.run(
                ["netstat", "-ano", "-p", "tcp"], capture_output=True,
                text=True, encoding="utf-8", errors="replace", timeout=10,
            ).stdout
            for line in listing.splitlines():
                if "LISTENING" not in line or ":3002" not in line:
                    continue
                match = re.search(r"\s(\d+)\s*$", line)
                if match:
                    candidates.add(int(match.group(1)))
        except (OSError, subprocess.SubprocessError):
            pass

    stopped = False
    for pid in candidates:
        try:
            if IS_WIN:
                probe = subprocess.run(
                    ["powershell", "-NoProfile", "-Command",
                     f"(Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}').CommandLine"],
                    capture_output=True, text=True, encoding="utf-8", errors="replace",
                    timeout=10,
                )
                command_line = probe.stdout
            else:
                command_line = Path(f"/proc/{pid}/cmdline").read_text(errors="replace")
        except (OSError, subprocess.SubprocessError):
            continue
        if "mobilegym_static_server.py" not in command_line:
            continue
        info("检测到旧版 MobileGym 静态回退，切换回原生 Vite ...")
        kill_pid(pid)
        stopped = True

    if stopped:
        time.sleep(1)
    pid_file.unlink(missing_ok=True)


def cmd_stop():
    if not RUN_DIR.exists():
        info("没有找到运行记录 (.run/launcher)，无需停止。")
        return
    stopped = []
    for pid_file in RUN_DIR.glob("*.pid"):
        name = pid_file.stem
        if name == "openclaw-gateway":
            try:
                is_bundled = OC_OWNER_FILE.read_text(encoding="utf-8").strip() == "bundled"
            except OSError:
                is_bundled = False
            if not is_bundled:
                pid_file.unlink(missing_ok=True)
                info("跳过系统 OpenClaw Gateway（不由一键包停止）。")
                continue
        try:
            pid = int(pid_file.read_text().strip())
        except ValueError:
            pid_file.unlink(missing_ok=True)
            continue
        kill_pid(pid)
        pid_file.unlink(missing_ok=True)
        stopped.append(name)
    OC_OWNER_FILE.unlink(missing_ok=True)
    # PID files can be lost after an interrupted upgrade or manual cleanup.
    # Recover only listeners whose command line explicitly points inside this
    # release directory; never kill an unrelated process merely by port.
    if IS_WIN:
        root_marker = str(ROOT).lower()
        for svc in services():
            for pid in windows_listening_pids(svc["port"]):
                command_line = windows_process_command_line(pid)
                if root_marker not in command_line.lower():
                    continue
                kill_pid(pid)
                orphan_name = f"{svc['name']} (recovered PID {pid})"
                if orphan_name not in stopped:
                    stopped.append(orphan_name)
    if stopped:
        info(f"已停止: {', '.join(sorted(stopped))}")
    time.sleep(1)
    remaining = [p for p in (8787, 3000, 3001, 3002) if port_open(p)]
    if remaining:
        info(f"注意: 端口 {remaining} 仍被占用，可能存在本脚本之外启动的进程。")
    else:
        info("端口 8787 / 3000 / 3001 / 3002 已全部释放。")


def cmd_status():
    rows = [(s["name"], s["port"], s["health"]) for s in services()]
    rows.append(("openclaw-gateway", GATEWAY_PORT, None))
    for name, port, health in rows:
        if health:
            state = "运行中" if http_ok(health) else ("端口占用" if port_open(port) else "未运行")
        else:
            state = "运行中" if port_open(port) else "未运行"
        print(f"  {name:<18} 端口 {port:<6} {state}")


def cmd_doctor():
    print("=" * 64)
    print(f"  XHAUS {APP_VERSION} 发布包诊断")
    print("=" * 64)
    print(f"  项目目录: {ROOT}")
    print(f"  当前 Python: {sys.version.split()[0]} ({sys.executable})")
    print(f"  Python UTF-8: {sys.flags.utf8_mode == 1}")

    fatal = False
    required = [
        ROOT / "launcher.py",
        WEB_BACKEND / "package.json",
        MINI_BACKEND / "package.json",
        MOBILEGYM_DIR / "package.json",
        *REQUIREMENTS,
    ]
    for path in required:
        exists = path.is_file()
        fatal = fatal or not exists
        print(f"  [{'OK' if exists else '缺失'}] {path.relative_to(ROOT)}")

    node = node_bin("node")
    npm = node_bin("npm")
    print(f"  [{'OK' if node else '缺失'}] Node.js: {node or '未找到'}")
    print(f"  [{'OK' if npm else '缺失'}] npm: {npm or '未找到'}")
    fatal = fatal or not node or not npm or sys.version_info < (3, 10)
    if node:
        result = subprocess.run(
            [node, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        print(f"       Node 版本: {result.stdout.strip() or '无法读取'}")

    print(f"  [{'OK' if venv_healthy() else '未就绪'}] .venv")
    configured = read_env_file(DEMO_KEYS_FILE)
    key_count = sum(1 for key, value in configured.items() if key.endswith("_API_KEY") and value)
    print(f"  [信息] 本地模型 Key 数量: {key_count}（仅显示数量，不输出内容）")
    for svc in services():
        if http_ok(svc["health"]):
            state = "HTTP 正常"
        elif port_open(svc["port"]):
            state = "端口被占用"
            owner = port_owner_detail(svc["port"])
            if owner:
                state += f"；{owner}"
        else:
            state = "未运行"
        print(f"  [端口 {svc['port']}] {svc['name']}: {state}")
    gateway_state = "运行中" if port_open(GATEWAY_PORT) else "未运行"
    print(f"  [端口 {GATEWAY_PORT}] openclaw-gateway: {gateway_state}")
    print(f"  日志目录: {RUN_DIR}")
    print("=" * 64)
    if fatal:
        die("诊断发现必要文件或运行环境缺失。")
    info("基础诊断通过。若服务尚未运行，请重新双击一键启动。")


def main():
    action = sys.argv[1] if len(sys.argv) > 1 else "start"
    if action == "start":
        cmd_start()
    elif action == "stop":
        cmd_stop()
    elif action == "status":
        cmd_status()
    elif action == "doctor":
        cmd_doctor()
    elif action in {"--version", "-V", "version"}:
        print(APP_VERSION)
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        die("操作已由用户取消。")
    except SystemExit:
        raise
    except Exception as exc:
        append_launcher_log("CRASH", traceback.format_exc())
        die(
            f"启动器遇到未预期错误：{exc}\n"
            f"完整堆栈已保存到：{LAUNCH_LOG}\n"
            "请运行 doctor.bat，并将该日志一并反馈。"
        )
