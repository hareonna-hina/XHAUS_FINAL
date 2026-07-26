#!/usr/bin/env python3
"""构建作品提交包（XHAUS.zip）。

用 Python zipfile 而非系统 zip 命令：强制 UTF-8 文件名标志，
避免 Windows 解压时中文文件名乱码。在仓库根目录执行：

    python3 build_submission_zip.py

产物生成在仓库上一级目录。
"""
import os
import zipfile

SRC = os.path.dirname(os.path.abspath(__file__))
PARENT = os.path.dirname(SRC)
FOLDER = os.path.basename(SRC)
OUT = os.path.join(PARENT, "XHAUS.zip")

SKIP_DIR_SUFFIXES = (
    "mobilegym/node_modules",
    "XHAUS_WEBPAGE/backend/node_modules",
    "XHAUS_MINIPROGRAMM/backend/node_modules",
    "openclaw_runtime/state",
    "mobilegym/runs",
)
SKIP_DIR_NAMES = {
    ".git", ".tools", ".venv", ".run", ".vite",
    "openclaw_runtime", "sandbox_runtime", "server_runtime",
}

def skip_dir(rel):
    rel = rel.replace(os.sep, "/")
    if any(rel.endswith(s) for s in SKIP_DIR_SUFFIXES):
        return True
    # 发布时可能在源码目录中建立临时 Git 克隆；这些内容不属于一键包。
    if os.path.basename(rel).startswith(".release-v3"):
        return True
    return os.path.basename(rel) in SKIP_DIR_NAMES

def skip_file(rel, name):
    if name == ".DS_Store" or name.startswith("~$"):
        return True
    if name.endswith((".log", ".sqlite", ".sqlite3", ".db")):
        return True
    return rel.replace(os.sep, "/").endswith("backend/.env")

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for base, dirs, files in os.walk(SRC):
        rel_base = os.path.relpath(base, PARENT)
        dirs[:] = [d for d in dirs if not skip_dir(os.path.join(rel_base, d))]
        for f in sorted(files):
            rel = os.path.join(rel_base, f)
            if skip_file(rel, f):
                continue
            z.write(os.path.join(base, f), rel)
            count += 1

size = os.path.getsize(OUT)
print(f"folder: {FOLDER}")
print(f"files: {count}")
print(f"size: {size:,} bytes = {size/1024**3:.2f} GiB = {size/10**9:.2f} GB")
print("1.7GB limit:", "OK" if size < 1.7 * 10**9 else "OVER")
print(f"output: {OUT}")
