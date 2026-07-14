# Satellite 配置说明

本文档描述 Satellite 统一配置系统：字段含义、默认值、环境变量、优先级与安全影响。

## 配置优先级

从高到低：

1. **CLI** — `scripts/run_satellite.py` 参数（如 `--history-days`）
2. **ENV** — 环境变量（如 `SATELLITE_HISTORY_DAYS`）
3. **CONFIG_FILE** — `~/.openclaw/workspace/.satellite/config.toml`（或 `SATELLITE_CONFIG_PATH`）
4. **AUTO_DISCOVERY** — 从当前安装位置、父级 `skills/` 目录推断
5. **DEFAULT** — `config/defaults.py` 与 `config/satellite.default.toml`

使用 `python scripts/run_satellite.py config show --json` 可查看每个字段的 `provenance` 来源。

## CLI 命令

```bash
# 初始化配置文件（不覆盖已有文件）
python scripts/run_satellite.py config init

# 查看解析后的配置
python scripts/run_satellite.py config show
python scripts/run_satellite.py config show --json

# 启动前自检
python scripts/run_satellite.py config doctor

# 使用统一配置运行周期（可选）
python scripts/run_satellite.py run --run-id 20260701T160000Z-a13f
```

唯一运行入口为 `scripts/run_satellite.py run`；生产编排接口为 `meta_skill/lifecycle/run_lifecycle()`。

---

## `[paths]` 路径配置

| 字段 | 类型 | 默认值 | 环境变量 | 必填 | 热更新 | 安全影响 |
|------|------|--------|----------|------|--------|----------|
| `openclaw_workspace` | path | `~/.openclaw/workspace` | `OPENCLAW_WORKSPACE` | 否 | 否 | 决定所有派生路径 |
| `satellite_skill_dir` | path | `${workspace}/skills/Satellite` | — | 否 | 否 | 只读 Skill 代码，不存用户数据 |
| `create_skill_dir` | path | `${workspace}/skills/create-skill` | — | 否 | 否 | 缺失时 Skill 生成标记为 `CREATE_SKILL_UNAVAILABLE` |
| `state_dir` | path | `${workspace}/.satellite` | — | 否 | 否 | 全部运行时状态根目录 |
| `database_path` | path | `${state_dir}/data/satellite_memory.db` | `SATELLITE_MEMORY_DB_PATH` | 否 | 否 | 结构化历史与候选数据 |
| `history_markdown_dir` | path | `${state_dir}/history` | — | 否 | 是 | 人类可读摘要导出 |
| `long_term_memory_file` | path | `${workspace}/MEMORY.md` | — | 否 | 是 | OpenClaw 长期记忆（只读参考） |
| `daily_memory_dir` | path | `${workspace}/memory` | — | 否 | 是 | 日志嗅探默认 Markdown 源 |
| `runs_dir` | path | `${state_dir}/runs` | — | 否 | 否 | 单次运行产物 |
| `reports_dir` | path | `${state_dir}/reports` | `SATELLITE_REPORTS_DIR` | 否 | 是 | 权威报告存储（JSON + Markdown） |
| `package_reports_dir` | path | `${satellite_skill_dir}/../reports` | `SATELLITE_PACKAGE_REPORTS_DIR` | 否 | 是 | **Satellite 包内 `reports/`**，存放概述与镜像 |
| `backups_dir` | path | `${state_dir}/backups` | — | 否 | 否 | 认知文档备份 |
| `skills_install_dir` | path | `${workspace}/skills` | — | 否 | 否 | 正式 Skill 安装目录 |
| `cognition_*_file` | path | workspace 下四个 `.md` | — | 否 | 是 | 默认不自动写入 |

**单次运行目录：**

- `${runs_dir}/<run-id>/generated-skill` — Skill 草案暂存
- `${runs_dir}/<run-id>/reports` — 单次运行报告副本

---

## `[history]` 历史读取

| 字段 | 默认 | 环境变量 | 说明 |
|------|------|----------|------|
| `provider` | `auto` | `SATELLITE_HISTORY_PROVIDER` | `markdown` / `sqlite` / `auto` |
| `default_days` | `14` | `SATELLITE_HISTORY_DAYS` | 等效 CLI `--history-days` |
| `page_size` | `200` | — | 分页大小 |
| `max_sessions` | `200` | — | 会话上限 |
| `max_interactions` | `10000` | — | 交互上限 |
| `include_tool_events` | `true` | — | 是否包含工具事件 |
| `store_raw_messages` | `false` | — | 默认不存完整原始消息 |
| `write_markdown_summary` | `true` | — | 写入 `history_markdown_dir` |
| `deduplicate` | `true` | — | 去重导入 |
| `timezone` | `local` | — | 时间窗口计算 |

所有生产运行都会把经过归一化和脱敏的事件导入结构化 EventStore；不存在绕过数据库的旧 JSON 嗅探分支。

---

## `[database]` 数据库

| 字段 | 默认 | 说明 |
|------|------|------|
| `journal_mode` | `WAL` | SQLite 日志模式 |
| `busy_timeout_ms` | `5000` | 忙等待 |
| `foreign_keys` | `true` | 外键约束 |
| `auto_migrate` | `true` | 自动迁移 schema |
| `backup_before_migration` | `true` | 迁移前备份 |
| `retention_days` | `180` | 保留天数 |
| `fail_open` | `true` | **写入失败不阻断 OpenClaw** |

---

## `[context]` / `[candidate]` 分析阈值

集中管理原先散落在 `context/confidence_decay.py`、`candidate/candidate_policy.py` 等的阈值。详见 `config/satellite.default.toml`。

关键字段：

- `context.stable_interest_min_confidence` = `0.70`
- `context.project_merge_threshold` = `0.82`
- `candidate.min_frequency` = `3`
- `candidate.min_confidence` = `0.70`
- `candidate.existing_skill_overlap_threshold` = `0.75`

模块内部仍保留 dataclass 默认值；新代码应通过 `load_config()` 读取。

---

## `[create_skill]` / `[skill_generation]` / `[evaluation]` / `[cognition]`

| 分组 | 安全默认值 | 说明 |
|------|------------|------|
| `create_skill.enabled` | `true` | 目录不可用时状态为 `CREATE_SKILL_UNAVAILABLE`，不伪造可用 |
| `skill_generation.dry_run_by_default` | `true` | 默认不正式安装 |
| `skill_generation.auto_install` | `false` | 必须用户确认 |
| `skill_generation.llm_implementation_enabled` | `true` | 启用 LLM Implementer 生成领域实现 |
| `skill_generation.require_llm_implementation` | `true` | 无模型时 fail-closed，禁止把 Native 模板发布为业务 Skill |
| `skill_generation.llm_timeout_seconds` | `180` | 单次模型请求超时 |
| `skill_generation.llm_max_attempts` | `2` | JSON/语法/文档校验失败后的模型重试次数 |
| `skill_generation.max_historical_cases` | `5` | 传给模型的脱敏历史案例条数上限；单条 replay 另有大小限制 |
| `cognition.auto_apply` | `false` | 只生成建议，不自动改四个文档 |
| `evaluation.allow_unverified_install` | `false` | 未通过测试不得安装 |

控制环境变量：`SATELLITE_ENABLE_CREATE_SKILL_FORGE`、`MAX_FORGE_REPAIR_ATTEMPTS`、`SATELLITE_AUTO_INSTALL`、`SATELLITE_AUTO_APPLY`、`SATELLITE_LLM_IMPLEMENTATION_ENABLED`、`SATELLITE_LLM_REQUIRED`、`SATELLITE_LLM_TIMEOUT_SECONDS`、`SATELLITE_LLM_MAX_ATTEMPTS`、`SATELLITE_LLM_MAX_HISTORICAL_CASES`、`SATELLITE_ALLOW_NETWORK_EXPORT`。

LLM 连接只从进程环境读取，不写入 TOML：

- 通用：`SATELLITE_LLM_PROVIDER`、`SATELLITE_LLM_API_KEY`、`SATELLITE_LLM_BASE_URL`、`SATELLITE_LLM_MODEL`
- DeepSeek fallback：`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`
- OpenAI fallback：`OPENAI_API_KEY`、`OPENAI_BASE_URL`
- OpenClaw fallback：`OPENCLAW_GATEWAY_TOKEN`、`OPENCLAW_GATEWAY_URL`

DeepSeek/OpenAI 只有在 `privacy.allow_network_export=true` 时才允许调用；默认关闭网络导出。启用后会发送脱敏 SkillSpec、Forge 模板和有限历史案例。OpenClaw 本地 Gateway 不受该网络导出开关影响。

---

## `[reporting]` / `[privacy]` / `[runtime]`

- `reporting.mirror_to_package_reports` = `true`：同步写入 `Satellite/reports/` 并生成 `latest-overview.md`
- `privacy.redact_secrets` = `true`：脱敏 Token/API Key/路径
- `privacy.allow_network_export` = `false`：默认禁止调用外部 LLM
- `runtime.max_concurrency` = `1`：防止并发写库

---

## 必须由用户指定的配置

通常无需手动指定；以下情况建议显式配置：

- 非标准 workspace 布局 → `paths.openclaw_workspace`
- 自定义数据库位置 → `paths.database_path` 或 `SATELLITE_MEMORY_DB_PATH`
- 生产环境 LLM → 仍通过 `DEEPSEEK_API_KEY` 等环境变量（**不得写入 config.toml**）

## 可自动推断的配置

- `paths.openclaw_workspace` — 从 `OPENCLAW_WORKSPACE` 或安装目录向上查找含 `skills/` 的父目录
- `paths.satellite_skill_dir` — 从 workspace 或当前 `Satellite/` 包根目录
- `paths.package_reports_dir` — `Satellite/reports/`（与 `meta_skill` 并列）

---

## 默认目录结构

```
~/.openclaw/workspace/
├── AGENTS.md SOUL.md IDENTITY.md USER.md
├── MEMORY.md
├── memory/
├── skills/
│   ├── Satellite/          # satellite_skill_dir
│   │   ├── meta_skill/
│   │   └── reports/        # package_reports_dir（概述 + 镜像）
│   └── create-skill/
└── .satellite/             # state_dir
    ├── config.toml
    ├── data/satellite_memory.db
    ├── history/
    ├── runs/<run-id>/
    │   ├── generated-skill/
    │   └── reports/
    ├── reports/
    ├── backups/
    ├── logs/
    ├── cache/
    └── temp/
```

---

## 向后兼容

| 旧接口 | 新映射 |
|--------|--------|
| `SATELLITE_MEMORY_DB_PATH` | `paths.database_path` |
| `SATELLITE_EXPLANATION_REPORT_DIR` | `paths.reports_dir` |
| `SATELLITE_FORGE_WORKSPACE` | 仍可用；新默认 `paths.temp_dir` |
| `run_satellite.py run --hours` | 可显式覆盖历史窗口小时数；默认来自 `history.default_days * 24` |
| `legacy staging 目录` | 已移除；统一使用 `runs/<run-id>/generated-skill` |

---

## 示例

```toml
[history]
default_days = 14
provider = "markdown"

[reporting]
mirror_to_package_reports = true
```

复制模板：`cp config/satellite.example.toml ~/.openclaw/workspace/.satellite/config.toml`
