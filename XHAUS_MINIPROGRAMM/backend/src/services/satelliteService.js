const fs = require("fs");
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");
const historyArchive = require("./historyArchiveService");
const identityService = require("./identityService");
const {
  readJsonStrict,
  safeSkillName,
  safeSkillVersion,
  validateRegistryPackage,
} = require("./satellitePackage");
const {
  resolveSatelliteRuntime,
  validateSatelliteRuntime,
} = require("./satelliteRuntime");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const WORKSPACE_ROOT = path.resolve(BACKEND_ROOT, "..", "..");
const XHAUS_ROOT = process.env.XHAUS_ROOT ? path.resolve(process.env.XHAUS_ROOT) : path.join(WORKSPACE_ROOT, "XHAUS");
const SATELLITE_SOURCE = process.env.SATELLITE_ROOT ? path.resolve(process.env.SATELLITE_ROOT) : path.join(WORKSPACE_ROOT, "Satellite");
const SATELLITE_RUNTIME = resolveSatelliteRuntime(SATELLITE_SOURCE);
const RUNTIME_ROOT = path.join(XHAUS_ROOT, "runtime", "satellite");
const STATE_FILE = path.join(RUNTIME_ROOT, "state.json");
const STAGING_DIR = path.join(RUNTIME_ROOT, "staging");
const SELF_COGNITION_DIR = path.join(XHAUS_ROOT, "runtime", "self_cognition");
const REPORT_FILE = path.join(SELF_COGNITION_DIR, "Satellite-自动进化报告.md");
const IDENTITY_TARGET = path.join(SELF_COGNITION_DIR, "Satellite-identity.md");
const PYTHON_BIN = process.env.XHAUS_PYTHON || process.env.PYTHON || "python";
const TWO_WEEKS_HOURS = 14 * 24;
const DEFAULT_INTERVAL_MS = Number(process.env.XHAUS_SATELLITE_INTERVAL_MS || 6 * 60 * 60 * 1000);
const MIN_RECENT_TURNS = Number(process.env.XHAUS_SATELLITE_MIN_TURNS || 3);
const WINDOWS_ENV_NAMES = [
  "DEEPSEEK_API_KEY",
  "SATELLITE_LLM_API_KEY",
  "SATELLITE_LLM_PROVIDER",
  "SATELLITE_LLM_MODEL",
  "SATELLITE_LLM_BASE_URL",
  "OPENAI_API_KEY",
  "OPENCLAW_GATEWAY_TOKEN",
];

const runningUsers = new Set();
let schedulerStarted = false;

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir();
}

function userSkillsRoot() {
  return process.env.XHAUS_SKILLS_DIR || path.join(homeDir(), ".xhaus", "skills");
}

function userPaths(userId) {
  if (!identityService.safeUserId(userId)) {
    const proposalRoot = path.join(RUNTIME_ROOT, "proposal");
    return {
      runtimeRoot: RUNTIME_ROOT,
      stateFile: STATE_FILE,
      stagingDir: STAGING_DIR,
      selfCognitionDir: SELF_COGNITION_DIR,
      reportFile: REPORT_FILE,
      identityTarget: IDENTITY_TARGET,
      skillsRoot: userSkillsRoot(),
      memoryRoot: historyArchive.MEMORY_ROOT,
      proposalRoot,
      proposalRecord: path.join(RUNTIME_ROOT, "proposal.json"),
      proposalRegistry: path.join(proposalRoot, "registry"),
      resultFile: path.join(proposalRoot, "result.json"),
      durableRegistry: path.join(RUNTIME_ROOT, "registry"),
      databasePath: path.join(RUNTIME_ROOT, "data", "satellite_memory.db"),
    };
  }
  const selfCognitionDir = identityService.userPath(userId, "self_cognition");
  const runtimeRoot = identityService.userPath(userId, "satellite");
  return {
    runtimeRoot,
    stateFile: path.join(runtimeRoot, "state.json"),
    stagingDir: path.join(runtimeRoot, "proposal", "staging"),
    proposalRoot: path.join(runtimeRoot, "proposal"),
    proposalRecord: path.join(runtimeRoot, "proposal.json"),
    proposalRegistry: path.join(runtimeRoot, "proposal", "registry"),
    resultFile: path.join(runtimeRoot, "proposal", "result.json"),
    durableRegistry: path.join(runtimeRoot, "registry"),
    databasePath: path.join(runtimeRoot, "data", "satellite_memory.db"),
    selfCognitionDir,
    reportFile: path.join(selfCognitionDir, "Satellite-自动进化报告.md"),
    identityTarget: path.join(selfCognitionDir, "Satellite-identity.md"),
    skillsRoot: identityService.userPath(userId, "skills"),
    memoryRoot: historyArchive.memoryRoot(userId),
  };
}

function satelliteInstallDir() {
  return path.join(userSkillsRoot(), "Satellite");
}

function readWindowsEnvironmentValue(name) {
  if (process.platform !== "win32") {
    return "";
  }
  try {
    const script = `[Environment]::GetEnvironmentVariable('${name}', 'User'); [Environment]::GetEnvironmentVariable('${name}', 'Machine')`;
    const output = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5000,
      },
    );
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || "";
  } catch (err) {
    return "";
  }
}

function mergePersistedWindowsEnvironment(env) {
  if (process.platform !== "win32") {
    return env;
  }
  for (const name of WINDOWS_ENV_NAMES) {
    if (!env[name]) {
      const value = readWindowsEnvironmentValue(name);
      if (value) {
        env[name] = value;
      }
    }
  }
  return env;
}

function pythonEnv(extra = {}) {
  const env = Object.assign({}, process.env, extra, {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
  });
  mergePersistedWindowsEnvironment(env);
  if (!env.SATELLITE_LLM_PROVIDER && env.OPENCLAW_GATEWAY_TOKEN && !env.DEEPSEEK_API_KEY) {
    env.SATELLITE_LLM_PROVIDER = "openclaw";
  }
  return env;
}

function readState(userId = "") {
  const paths = userPaths(userId);
  try {
    return JSON.parse(fs.readFileSync(paths.stateFile, "utf8"));
  } catch (err) {
    return {
      status: "idle",
      last_run_at: null,
      last_success_at: null,
      last_message: "Satellite 尚未自动运行",
      report_path: paths.reportFile,
      installed: fs.existsSync(path.join(satelliteInstallDir(), "SKILL.md")),
      interval_ms: DEFAULT_INTERVAL_MS,
      retention_days: historyArchive.RETENTION_DAYS,
    };
  }
}

function writeState(patch, userId = "") {
  const paths = userPaths(userId);
  fs.mkdirSync(paths.runtimeRoot, { recursive: true });
  const next = Object.assign({}, readState(userId), patch, {
    installed: fs.existsSync(path.join(satelliteInstallDir(), "SKILL.md")),
    running: runningUsers.has(identityService.safeUserId(userId) || "__global__"),
    interval_ms: DEFAULT_INTERVAL_MS,
    retention_days: historyArchive.RETENTION_DAYS,
    updated_at: new Date().toISOString(),
  });
  fs.writeFileSync(paths.stateFile, JSON.stringify(next, null, 2), "utf8");
  return next;
}

function listSkillNames(userId = "") {
  const root = userPaths(userId).skillsRoot;
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root)
    .filter((name) => {
      const dir = path.join(root, name);
      return fs.existsSync(path.join(dir, "SKILL.md"));
    })
    .sort((a, b) => a.localeCompare(b));
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd || XHAUS_ROOT,
      env: pythonEnv(options.env || {}),
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let closed = false;
    const timer = setTimeout(() => {
      if (!closed) {
        child.kill();
        stderr += `\nCommand timed out after ${options.timeoutMs || 600000}ms`;
      }
    }, options.timeoutMs || 600000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      closed = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, stdout, stderr: stderr || err.message });
    });
    child.on("close", (code) => {
      closed = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr });
    });
    child.stdin.on("error", () => {
      // The child may exit before it needs stdin; this is harmless for auto-confirm.
    });

    if (options.input) {
      child.stdin.write(options.input, "utf8");
    }
    child.stdin.end();
  });
}

async function ensureSatelliteInstalled() {
  if (!fs.existsSync(path.join(SATELLITE_SOURCE, "SKILL.md"))) {
    const state = writeState({
      status: "install_failed",
      last_message: `未找到 Satellite 源目录: ${SATELLITE_SOURCE}`,
    });
    return { ok: false, skipped: false, state };
  }

  if (fs.existsSync(path.join(satelliteInstallDir(), "SKILL.md"))) {
    return { ok: true, skipped: true, state: writeState({ status: readState().status || "idle" }) };
  }

  const result = await runProcess(
    PYTHON_BIN,
    ["install_skill.py", SATELLITE_SOURCE, "--no-restart"],
    { cwd: XHAUS_ROOT, timeoutMs: 180000 },
  );

  const state = writeState({
    status: result.ok ? "installed" : "install_failed",
    last_message: result.ok ? "Satellite 已自动安装到可加载 Skill 目录" : "Satellite 自动安装失败",
    last_install_stdout: result.stdout.slice(-4000),
    last_install_stderr: result.stderr.slice(-4000),
  });
  return { ok: result.ok, skipped: false, result, state };
}

async function relinkAgentSkills(extraRoots = []) {
  const code = [
    "import json, os",
    "from xhaus.core.openclaw_agent import list_openclaw_agents",
    "from xhaus.skills.workspace_link import link_skills_into_workspace",
    "extra_roots = json.loads(os.environ.get('XHAUS_RELINK_EXTRA_ROOTS', '[]'))",
    "for agent in list_openclaw_agents():",
    "    result = link_skills_into_workspace(agent.workspace, extra_roots=extra_roots)",
    "    print(f'{agent.id}: linked={len(result.linked)} warnings={len(result.warnings)} errors={len(result.errors)}')",
    "    if result.errors:",
    "        raise SystemExit(1)",
  ].join("\n");
  return runProcess(PYTHON_BIN, ["-c", code], {
    cwd: XHAUS_ROOT,
    timeoutMs: 120000,
    env: { XHAUS_RELINK_EXTRA_ROOTS: JSON.stringify(extraRoots.filter(Boolean)) },
  });
}

let relinkAgentSkillsImpl = relinkAgentSkills;

function summarizeOutput(stdout, stderr) {
  const text = `${stdout || ""}\n${stderr || ""}`;
  if (/已挂载并生效/.test(text)) {
    return "Satellite 已运行并挂载生成结果";
  }
  if (/Both skill_generation and identity_update are 'ignore'|nothing actionable|ignored/i.test(text)) {
    return "Satellite 已运行，本轮没有需要沉淀的新模式";
  }
  if (/No valid logs|No log|empty window|no_logs/i.test(text)) {
    return "Satellite 已运行，但近两周暂无足够历史数据";
  }
  return "Satellite 已完成运行";
}

function appendReport({ result, beforeSkills, afterSkills, userId = "" }) {
  const paths = userPaths(userId);
  const newSkills = afterSkills.filter((name) => !beforeSkills.includes(name));
  const now = new Date().toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
  const lines = [
    `\n\n## ${now}`,
    "",
    `状态：${result.ok ? "完成" : "失败"}`,
    `说明：${summarizeOutput(result.stdout, result.stderr)}`,
    `历史窗口：最近 14 天`,
    `记忆目录：${paths.memoryRoot}`,
    `Skill 目录：${paths.skillsRoot}`,
    "",
  ];

  if (newSkills.length) {
    lines.push("### 新生成的 Skill", "");
    for (const name of newSkills) {
      lines.push(`- ${name}: ${path.join(paths.skillsRoot, name)}`);
    }
    lines.push("");
  } else {
    lines.push("### 新生成的 Skill", "", "- 本次没有新增 Skill；可能只是更新/忽略，或需要更多历史样本。", "");
  }

  lines.push(
    "### 你可以怎么处理",
    "",
    "- 如果满意：无需操作，下次激活 XHAUS 时会继续加载可用 Skill。",
    "- 如果不满意：直接修改上面的 Skill 目录，或修改本文件夹里的 Satellite 认知建议文档。",
    "",
    "### 运行输出摘要",
    "",
    "```text",
    `${(result.stdout || "").slice(-6000)}${result.stderr ? `\n[stderr]\n${result.stderr.slice(-3000)}` : ""}`.trim(),
    "```",
    "",
  );

  fs.mkdirSync(paths.selfCognitionDir, { recursive: true });
  if (!fs.existsSync(paths.reportFile)) {
    fs.writeFileSync(paths.reportFile, "# Satellite 自动进化报告\n", "utf8");
  }
  fs.appendFileSync(paths.reportFile, lines.join("\n"), "utf8");
  return { report_path: paths.reportFile, new_skills: newSkills };
}

function shouldSkipForInterval(force, userId = "") {
  if (force) {
    return false;
  }
  const state = readState(userId);
  if (!state.last_run_at) {
    return false;
  }
  return Date.now() - new Date(state.last_run_at).getTime() < DEFAULT_INTERVAL_MS;
}

async function runNow(options = {}) {
  const userId = options.userId || "";
  const lockId = identityService.safeUserId(userId) || "__global__";
  if (runningUsers.has(lockId)) {
    return writeState({ status: "running", last_message: "Satellite 正在运行中" }, userId);
  }
  runningUsers.add(lockId);
  let state;
  try {
    state = await runNowLocked(options);
  } finally {
    runningUsers.delete(lockId);
  }
  return writeState(state, userId);
}

async function runNowLocked({ force = false, reason = "manual", userId = "" } = {}) {
  const paths = userPaths(userId);
  if (readProposal(userId)) {
    return writeState({
      status: "proposal_ready",
      last_message: "已有一份建议等待确认，请先应用或拒绝",
      proposal_run_id: readProposal(userId).run_id,
    }, userId);
  }

  await ensureSatelliteInstalled();
  historyArchive.cleanupOldHistory(userId);

  const recentTurns = historyArchive.countRecentTurns(userId);
  if (!force && recentTurns < MIN_RECENT_TURNS) {
    return writeState({
      status: "waiting_for_history",
      last_message: `已保留近两周历史；当前样本 ${recentTurns} 条，达到 ${MIN_RECENT_TURNS} 条后自动运行 Satellite`,
      recent_turns: recentTurns,
    }, userId);
  }

  if (shouldSkipForInterval(force, userId)) {
    return writeState({
      status: "scheduled",
      last_message: "Satellite 未到下一次自动运行时间",
      recent_turns: recentTurns,
    }, userId);
  }

  let runtime;
  try {
    runtime = validateSatelliteRuntime(SATELLITE_RUNTIME);
  } catch (error) {
    return writeState({
      status: "error",
      last_message: error.message,
      recent_turns: recentTurns,
    }, userId);
  }

  writeState({
    status: "running",
    last_run_at: new Date().toISOString(),
    last_reason: reason,
    last_message: "Satellite 正在读取近两周历史并自动生成建议",
    recent_turns: recentTurns,
  }, userId);

  fs.rmSync(paths.proposalRoot, { recursive: true, force: true });
  fs.mkdirSync(paths.proposalRoot, { recursive: true });
  const runId = `mini-${Date.now()}`;
  const result = await runProcess(
    PYTHON_BIN,
    [
      runtime.script,
      ...runtime.prefixArgs,
      "--run-id",
      runId,
      "--hours",
      String(TWO_WEEKS_HOURS),
      "--memory",
      paths.memoryRoot,
      "--db",
      paths.databasePath,
      "--staging",
      paths.stagingDir,
      "--skills-dir",
      paths.skillsRoot,
      "--identity",
      paths.identityTarget,
      "--registry-dir",
      paths.proposalRegistry,
      "--result-file",
      paths.resultFile,
      "--proposal-only",
      "-v",
    ],
    {
      cwd: runtime.cwd,
      timeoutMs: Number(process.env.XHAUS_SATELLITE_TIMEOUT_MS || 10 * 60 * 1000),
      input: "",
    },
  );
  let lifecycle = null;
  try { lifecycle = JSON.parse(fs.readFileSync(paths.resultFile, "utf8")); } catch (err) { lifecycle = null; }
  const schemaMajor = Number(String(lifecycle?.schema_version || "").replace(/^v/i, "").split(".")[0]);
  const validResult = lifecycle && schemaMajor === 1 && lifecycle.run_id === runId && typeof lifecycle.terminal_state === "string";
  const terminal = validResult ? lifecycle.terminal_state : "failed";
  const status = terminal === "proposal_ready" ? "proposal_ready" : ["no_action", "user_rejected"].includes(terminal) ? "no_changes" : "error";
  if (status === "proposal_ready") {
    atomicWriteJson(paths.proposalRecord, { status, run_id: runId, lifecycle, proposal_root: paths.proposalRoot, registry_dir: paths.proposalRegistry });
  }
  return writeState({
    status,
    last_success_at: status !== "error" ? new Date().toISOString() : readState(userId).last_success_at,
    last_message: status === "proposal_ready" ? "建议已生成，等待确认" : status === "no_changes" ? "本轮没有变化" : "Satellite 运行失败",
    last_stdout: result.stdout.slice(-4000),
    last_stderr: String(result.stderr || "").slice(-4000),
    last_code: result.code,
    recent_turns: recentTurns,
    report_path: paths.reportFile,
    proposal_run_id: status === "proposal_ready" ? runId : null,
  }, userId);
}

function readProposal(userId = "") {
  const paths = userPaths(userId);
  try {
    const proposal = JSON.parse(fs.readFileSync(paths.proposalRecord, "utf8"));
    return proposal && proposal.status === "proposal_ready" ? proposal : null;
  } catch (err) {
    return null;
  }
}

function assertContained(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(String(target || ""));
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    const error = new Error("proposal_path_outside_root");
    error.code = "invalid_proposal";
    throw error;
  }
  return resolved;
}

function isContained(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(String(target || ""));
  return resolved === base || resolved.startsWith(`${base}${path.sep}`);
}

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const src = path.join(source, entry.name);
    const dst = path.join(target, entry.name);
    if (entry.isDirectory()) copyTree(src, dst);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function proposalEntry(proposal, paths) {
  const spec = proposal.lifecycle.skill_spec || {};
  const rawName = String(spec.name || proposal.lifecycle.forge_summary?.skill_name || "");
  const version = String(proposal.lifecycle.registry_version || spec.version || "");
  if (!rawName && !version) return null;
  const name = safeSkillName(rawName);
  if (!name) throw Object.assign(new Error("proposal_skill_name_invalid"), { code: "invalid_proposal" });
  if (!safeSkillVersion(version)) throw Object.assign(new Error("proposal_skill_version_invalid"), { code: "invalid_proposal" });
  const registryDir = assertContained(paths.proposalRoot, proposal.registry_dir);
  const registry = readJsonStrict(path.join(registryDir, "registry.json"), "proposal_registry");
  const entry = registry.skills?.[name]?.[version];
  if (!name || !version || !entry) throw Object.assign(new Error("proposal_registry_entry_not_found"), { code: "invalid_proposal" });
  return Object.assign(validateRegistryPackage({ registryRoot: registryDir, skillName: name, version, entry }), {
    registryRoot: registryDir,
  });
}

function publishSkill(source, name, paths) {
  if (!safeSkillName(name)) throw Object.assign(new Error("proposal_skill_name_invalid"), { code: "invalid_proposal" });
  const target = path.join(paths.skillsRoot, name);
  assertContained(paths.skillsRoot, target);
  const transactionId = crypto.randomUUID();
  const temp = path.join(paths.skillsRoot, `.${name}.satellite-${transactionId}`);
  const backup = path.join(paths.runtimeRoot, "backups", transactionId, "skills", name);
  fs.mkdirSync(paths.skillsRoot, { recursive: true });
  try {
    copyTree(source, temp);
    if (!fs.existsSync(path.join(temp, "SKILL.md"))) throw new Error("invalid_published_skill");
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  let backedUp = false;
  try {
    if (fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.renameSync(target, backup);
      backedUp = true;
    }
    fs.renameSync(temp, target);
  } catch (err) {
    fs.rmSync(temp, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
    if (backedUp && fs.existsSync(backup)) fs.renameSync(backup, target);
    throw err;
  }
  return { target, backup: backedUp ? backup : "", name };
}

function syncRegistry(item, paths) {
  if (!item) return null;
  const transactionId = crypto.randomUUID();
  const targetRoot = paths.durableRegistry;
  const registryFile = path.join(paths.durableRegistry, "registry.json");
  let durable = { schema_version: 1, skills: {}, events: [] };
  if (fs.existsSync(registryFile)) {
    durable = readJsonStrict(registryFile, "durable_registry");
    if (!durable.skills || typeof durable.skills !== "object" || Array.isArray(durable.skills) || !Array.isArray(durable.events)) {
      throw Object.assign(new Error("durable_registry_shape_invalid"), { code: "invalid_registry" });
    }
  }
  durable.skills ||= {};
  durable.events ||= [];
  const tempRoot = `${targetRoot}.tmp-${process.pid}-${transactionId}`;
  const previousRoot = `${targetRoot}.previous-${process.pid}-${transactionId}`;
  fs.rmSync(tempRoot, { recursive: true, force: true });
  if (fs.existsSync(targetRoot)) copyTree(targetRoot, tempRoot);

  // Carry the complete proposal Registry forward so imported runtime
  // baselines are not lost when the selected proposal is applied.
  const sourceRegistry = readJsonStrict(path.join(item.registryRoot, "registry.json"), "proposal_registry");
  if (!sourceRegistry.skills || typeof sourceRegistry.skills !== "object" || Array.isArray(sourceRegistry.skills)) {
    throw Object.assign(new Error("proposal_registry_shape_invalid"), { code: "invalid_proposal" });
  }
  for (const [skillName, versions] of Object.entries(sourceRegistry.skills)) {
    if (!safeSkillName(skillName) || !versions || typeof versions !== "object" || Array.isArray(versions)) {
      throw Object.assign(new Error("proposal_registry_entry_invalid"), { code: "invalid_proposal" });
    }
    durable.skills[skillName] ||= {};
    for (const [version, entry] of Object.entries(versions)) {
      if (!safeSkillVersion(version) || !entry || typeof entry !== "object") {
        throw Object.assign(new Error("proposal_registry_version_invalid"), { code: "invalid_proposal" });
      }
      const declaredPackagePath = path.resolve(String(entry.package_path || ""));
      const proposalRootResolved = path.resolve(item.registryRoot);
      const inProposalLex = declaredPackagePath === proposalRootResolved || declaredPackagePath.startsWith(`${proposalRootResolved}${path.sep}`);
      const allowedActivePath = path.resolve(paths.skillsRoot);
      const inActiveLex = declaredPackagePath === allowedActivePath || declaredPackagePath.startsWith(`${allowedActivePath}${path.sep}`);
      if (!inActiveLex && !inProposalLex) {
        throw Object.assign(new Error("proposal_package_path_invalid"), { code: "invalid_proposal" });
      }
      const packagePath = declaredPackagePath;
      const packageRealPath = fs.realpathSync(packagePath);
      const inProposal = isContained(item.registryRoot, packageRealPath);
      const inActive = isContained(allowedActivePath, packageRealPath);
      if ((!inProposal && !inActive) || !fs.statSync(packageRealPath).isDirectory()) {
        throw Object.assign(new Error("proposal_package_path_invalid"), { code: "invalid_proposal" });
      }
      if (inActive && entry.metadata?.imported && version === "0.0.0-imported") {
        durable.skills[skillName][version] = Object.assign({}, entry, { package_path: packageRealPath });
        continue;
      }
      const packageTarget = path.join(tempRoot, "packages", skillName, version);
      assertContained(tempRoot, packageTarget);
      fs.rmSync(packageTarget, { recursive: true, force: true });
      copyTree(packageRealPath, packageTarget);
      durable.skills[skillName][version] = Object.assign({}, entry, {
        package_path: path.join(targetRoot, "packages", skillName, version),
      });
    }
  }
  const versions = durable.skills[item.name] ||= {};
  for (const value of Object.values(versions)) if (value.status === "active") value.status = "disabled";
  const packageTarget = path.join(tempRoot, "packages", item.name, item.version);
  assertContained(tempRoot, packageTarget);
  fs.rmSync(packageTarget, { recursive: true, force: true });
  copyTree(item.packagePath, packageTarget);
  const durablePackageTarget = path.join(targetRoot, "packages", item.name, item.version);
  assertContained(targetRoot, durablePackageTarget);
  versions[item.version] = Object.assign({}, item.entry, { status: "active", package_path: packageTarget, activated_at: new Date().toISOString() });
  versions[item.version].package_path = durablePackageTarget;
  durable.events.push({ event_type: "apply_proposal", timestamp: new Date().toISOString(), skill_name: item.name, version: item.version });
  atomicWriteJson(path.join(tempRoot, "registry.json"), durable);
  let hadPrevious = false;
  try {
    if (fs.existsSync(targetRoot)) {
      fs.renameSync(targetRoot, previousRoot);
      hadPrevious = true;
    }
    fs.renameSync(tempRoot, targetRoot);
  } catch (error) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    if (hadPrevious && !fs.existsSync(targetRoot) && fs.existsSync(previousRoot)) {
      fs.renameSync(previousRoot, targetRoot);
    }
    throw error;
  }
  return { targetRoot, previousRoot, hadPrevious, packageTarget: durablePackageTarget };
}

function rollbackRegistry(transaction) {
  if (!transaction) return;
  fs.rmSync(transaction.targetRoot, { recursive: true, force: true });
  if (transaction.hadPrevious && fs.existsSync(transaction.previousRoot)) {
    fs.renameSync(transaction.previousRoot, transaction.targetRoot);
  }
}

function finalizeRegistry(transaction) {
  if (transaction?.previousRoot) fs.rmSync(transaction.previousRoot, { recursive: true, force: true });
}

function applyCognition(proposal, paths) {
  const cognition = proposal.lifecycle.cognition_proposal;
  const items = Array.isArray(cognition) ? cognition : Array.isArray(cognition?.proposals) ? cognition.proposals : [];
  const map = { identity: "IDENTITY.md", soul: "SOUL.md", agents: "AGENTS.md", user: "USER.md" };
  const applied = [];
  const backupRoot = path.join(paths.runtimeRoot, "backups", crypto.randomUUID(), "cognition");
  try {
    for (const item of items) {
      const fileName = map[String(item.target_document || "").toLowerCase()];
      const text = String(item.proposed_text || "").trim().replace(/^\s*-\s+/, "");
      if (!fileName || !text) continue;
      const file = path.join(paths.selfCognitionDir, fileName);
      fs.mkdirSync(paths.selfCognitionDir, { recursive: true });
      const existed = fs.existsSync(file);
      const previous = existed ? fs.readFileSync(file, "utf8") : "";
      if (previous.toLocaleLowerCase().includes(text.toLocaleLowerCase())) continue;
      const existingTransaction = applied.find((entry) => entry.path === file);
      let backup = existingTransaction?.backup || "";
      if (!existingTransaction && existed) {
        backup = path.join(backupRoot, fileName);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.copyFileSync(file, backup);
      }
      const separator = previous ? (previous.endsWith("\n") ? "\n" : "\n\n") : "";
      atomicWriteText(file, `${previous}${separator}- ${text}\n`);
      if (!existingTransaction) applied.push({ name: fileName, path: file, backup, existed });
    }
  } catch (error) {
    rollbackCognition(applied);
    throw error;
  }
  return applied;
}

function atomicWriteText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fs.writeFileSync(temp, content, "utf8");
  fs.renameSync(temp, file);
}

function rollbackCognition(applied) {
  for (const item of [...(applied || [])].reverse()) {
    if (item.backup && fs.existsSync(item.backup)) fs.copyFileSync(item.backup, item.path);
    else if (!item.existed) fs.rmSync(item.path, { force: true });
  }
}

function rollbackPublication(publication) {
  if (!publication) return;
  fs.rmSync(publication.target, { recursive: true, force: true });
  if (publication.backup && fs.existsSync(publication.backup)) {
    fs.renameSync(publication.backup, publication.target);
  }
}

async function applyProposal(userId, runId = "") {
  const lockId = identityService.safeUserId(userId) || "__global__";
  const paths = userPaths(userId);
  const proposal = readProposal(userId);
  if (!proposal || (runId && proposal.run_id !== runId)) throw Object.assign(new Error("proposal_not_found"), { code: "proposal_not_found" });
  if (runningUsers.has(lockId)) throw Object.assign(new Error("satellite_busy"), { code: "satellite_busy" });
  runningUsers.add(lockId);
  let registryTransaction = null;
  let publication = null;
  let cognition = [];
  const originalProposal = JSON.parse(JSON.stringify(proposal));
  let proposalWritten = false;
  let relinkAttempted = false;
  try {
    const item = proposalEntry(proposal, paths);
    registryTransaction = syncRegistry(item, paths);
    if (item) publication = publishSkill(registryTransaction.packageTarget, item.name, paths);
    cognition = applyCognition(proposal, paths);
    if (!item && !cognition.length) throw Object.assign(new Error("proposal_has_no_applicable_changes"), { code: "invalid_proposal" });
    let relink;
    relinkAttempted = true;
    try { relink = await relinkAgentSkillsImpl([paths.skillsRoot]); } catch (error) { relink = { ok: false, stderr: error.message }; }
    if (!relink.ok) throw Object.assign(new Error(`skill_relink_failed: ${relink.stderr || "unknown error"}`), { code: "relink_failed" });
    proposal.status = "applied";
    proposal.applied_at = new Date().toISOString();
    atomicWriteJson(paths.proposalRecord, proposal);
    proposalWritten = true;
    const state = writeState({
      status: "applied",
      last_message: "建议已应用并加入正式列表",
      applied_skill: item?.name || null,
      applied_version: item?.version || null,
      publication,
      cognition: cognition.map((entry) => entry.name),
      relink_ok: relink.ok,
    }, userId);
    finalizeRegistry(registryTransaction);
    return state;
  } catch (error) {
    const rollbackErrors = [];
    for (const [label, action] of [
      ["cognition", () => rollbackCognition(cognition)],
      ["publication", () => rollbackPublication(publication)],
      ["registry", () => rollbackRegistry(registryTransaction)],
      ["proposal", () => proposalWritten && atomicWriteJson(paths.proposalRecord, originalProposal)],
    ]) {
      try { action(); } catch (restoreError) { rollbackErrors.push(`${label}:${restoreError.message}`); }
    }
    if (relinkAttempted) {
      try {
        const relinkRestore = await relinkAgentSkillsImpl([paths.skillsRoot]);
        if (!relinkRestore.ok) rollbackErrors.push(`relink_restore:${relinkRestore.stderr || "unknown error"}`);
      } catch (restoreError) {
        rollbackErrors.push(`relink_restore:${restoreError.message}`);
      }
    }
    if (rollbackErrors.length) error.rollback_errors = rollbackErrors;
    throw error;
  } finally {
    runningUsers.delete(lockId);
  }
}

function rejectProposal(userId, runId = "") {
  const lockId = identityService.safeUserId(userId) || "__global__";
  const paths = userPaths(userId);
  const proposal = readProposal(userId);
  if (!proposal || (runId && proposal.run_id !== runId)) throw Object.assign(new Error("proposal_not_found"), { code: "proposal_not_found" });
  if (runningUsers.has(lockId)) throw Object.assign(new Error("satellite_busy"), { code: "satellite_busy" });
  runningUsers.add(lockId);
  try {
    proposal.status = "rejected";
    proposal.rejected_at = new Date().toISOString();
    atomicWriteJson(paths.proposalRecord, proposal);
    return writeState({ status: "rejected", last_message: "建议已拒绝，未修改当前 Skill 或认知文档", proposal_run_id: null }, userId);
  } finally {
    runningUsers.delete(lockId);
  }
}

function maybeRun(reason, userId = "") {
  setTimeout(() => {
    runNow({ force: false, reason, userId }).catch((err) => {
      runningUsers.delete(identityService.safeUserId(userId) || "__global__");
      writeState({
        status: "error",
        last_message: err && err.message ? err.message : "Satellite 自动运行失败",
      }, userId);
    });
  }, 0);
}

function startScheduler() {
  if (schedulerStarted) {
    return;
  }
  schedulerStarted = true;
  ensureSatelliteInstalled().catch(() => {});
}

function getStatus(userId = "") {
  const paths = userPaths(userId);
  const state = readState(userId);
  return Object.assign({}, state, {
    running: runningUsers.has(identityService.safeUserId(userId) || "__global__"),
    installed: fs.existsSync(path.join(satelliteInstallDir(), "SKILL.md")),
    source: SATELLITE_SOURCE,
    memory_root: paths.memoryRoot,
    skills_root: paths.skillsRoot,
    report_path: paths.reportFile,
    recent_turns: historyArchive.countRecentTurns(userId),
    proposal: readProposal(userId),
  });
}

module.exports = {
  ensureSatelliteInstalled,
  maybeRun,
  runNow,
  startScheduler,
  getStatus,
  getProposal: readProposal,
  applyProposal,
  rejectProposal,
  _test: {
    userPaths,
    assertContained,
    proposalEntry,
    publishSkill,
    syncRegistry,
    rollbackRegistry,
    applyCognition,
    rollbackCognition,
    runningUsers,
    resetRelinkAgentSkills() {
      relinkAgentSkillsImpl = relinkAgentSkills;
    },
    setRelinkAgentSkills(handler) {
      relinkAgentSkillsImpl = handler;
    },
  },
};
