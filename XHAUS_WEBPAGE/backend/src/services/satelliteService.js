const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");
const historyArchive = require("./historyArchiveService");
const identityService = require("./identityService");
const managedActivationService = require("./managedActivationService");
const {
  readJsonStrict,
  safeSkillName,
  safeSkillVersion,
  validateRegistryPackage,
} = require("./satellitePackage");
const { SATELLITE_ROOT, XHAUS_ROOT } = require("./projectPaths");
const {
  resolveSatelliteRuntime,
  validateSatelliteRuntime,
} = require("./satelliteRuntime");

const SATELLITE_SOURCE = SATELLITE_ROOT;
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
const PROPOSAL_FILE_NAME = "proposal.json";
const PROPOSAL_STATUS_PENDING = "pending_review";
const DEFAULT_APPLY_MODE = "proposal";
const WINDOWS_ENV_NAMES = [
  "DEEPSEEK_API_KEY",
  "SATELLITE_LLM_API_KEY",
  "SATELLITE_LLM_PROVIDER",
  "SATELLITE_LLM_MODEL",
  "SATELLITE_LLM_BASE_URL",
  "OPENAI_API_KEY",
  "OPENCLAW_GATEWAY_TOKEN",
];

let schedulerStarted = false;
const runningUsers = new Set();
const proposalDecisionUsers = new Set();

function satelliteUserKey(userId = "") {
  return identityService.safeUserId(userId) || "__default__";
}

function isSatelliteRunning(userId = "") {
  return runningUsers.has(satelliteUserKey(userId));
}

function setSatelliteRunning(userId = "", value) {
  const key = satelliteUserKey(userId);
  if (value) {
    runningUsers.add(key);
  } else {
    runningUsers.delete(key);
  }
}

async function withProposalDecision(userId, decide) {
  const key = satelliteUserKey(userId);
  if (proposalDecisionUsers.has(key)) {
    return Object.assign({}, getStatus(userId), {
      status: "proposal_deciding",
      last_message: "这份 Satellite 修改正在处理中，请勿重复操作",
    });
  }
  proposalDecisionUsers.add(key);
  try {
    return await decide();
  } finally {
    proposalDecisionUsers.delete(key);
  }
}

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir();
}

function userSkillsRoot() {
  return process.env.XHAUS_SKILLS_DIR || path.join(homeDir(), ".xhaus", "skills");
}

function userPaths(userId) {
  if (!identityService.safeUserId(userId)) {
    return {
      runtimeRoot: RUNTIME_ROOT,
      stateFile: STATE_FILE,
      stagingDir: STAGING_DIR,
      selfCognitionDir: SELF_COGNITION_DIR,
      reportFile: REPORT_FILE,
      identityTarget: IDENTITY_TARGET,
      skillsRoot: userSkillsRoot(),
      memoryRoot: historyArchive.MEMORY_ROOT,
    registryDir: path.join(RUNTIME_ROOT, "registry"),
    resultFile: path.join(STAGING_DIR, "lifecycle-result.json"),
    databasePath: path.join(RUNTIME_ROOT, "data", "satellite_memory.db"),
    };
  }
  const selfCognitionDir = identityService.userPath(userId, "self_cognition");
  const runtimeRoot = identityService.userPath(userId, "satellite");
  return {
    runtimeRoot,
    stateFile: path.join(runtimeRoot, "state.json"),
    stagingDir: path.join(runtimeRoot, "staging"),
    selfCognitionDir,
    reportFile: path.join(selfCognitionDir, "Satellite-自动进化报告.md"),
    identityTarget: path.join(selfCognitionDir, "Satellite-identity.md"),
    skillsRoot: identityService.userPath(userId, "skills"),
    memoryRoot: historyArchive.memoryRoot(userId),
    registryDir: path.join(runtimeRoot, "registry"),
    resultFile: path.join(runtimeRoot, "staging", "lifecycle-result.json"),
    databasePath: path.join(runtimeRoot, "data", "satellite_memory.db"),
  };
}

function normalizeApplyMode(mode) {
  const raw = String(mode || "").trim().toLowerCase();
  if (raw === "apply" || raw === "auto" || raw === "active") {
    return "apply";
  }
  return DEFAULT_APPLY_MODE;
}

function resolveApplyMode({ apply, mode } = {}) {
  if (apply === true) {
    return "apply";
  }
  if (apply === false) {
    return DEFAULT_APPLY_MODE;
  }
  return normalizeApplyMode(mode || process.env.XHAUS_SATELLITE_APPLY_MODE);
}

function satelliteAutoInstallEnabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.XHAUS_SATELLITE_AUTO_INSTALL || ""));
}

function proposalPaths(paths) {
  const proposalRoot = path.join(paths.stagingDir, "proposal");
  const identityDir = path.join(proposalRoot, "identity");
  return {
    root: proposalRoot,
    rawStagingDir: path.join(paths.stagingDir, "raw"),
    skillsRoot: path.join(proposalRoot, "skills"),
    identityDir,
    identityTarget: path.join(identityDir, "IDENTITY.md"),
    proposalFile: path.join(paths.stagingDir, PROPOSAL_FILE_NAME),
  };
}

function runTargets(paths, applyMode) {
  const proposal = proposalPaths(paths);
  if (applyMode === "apply") {
    return {
      mode: "apply",
      rawStagingDir: proposal.rawStagingDir,
      skillsRoot: paths.skillsRoot,
      lifecycleSkillsRoot: paths.skillsRoot,
      identityTarget: paths.identityTarget,
      proposalFile: proposal.proposalFile,
      registryDir: paths.registryDir,
      resultFile: paths.resultFile,
    };
  }
  return {
    mode: DEFAULT_APPLY_MODE,
    rawStagingDir: proposal.rawStagingDir,
    skillsRoot: proposal.skillsRoot,
    lifecycleSkillsRoot: paths.skillsRoot,
    identityTarget: proposal.identityTarget,
    proposalFile: proposal.proposalFile,
    registryDir: path.join(proposal.root, "registry"),
    resultFile: paths.resultFile,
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
  if (!env.SATELLITE_LLM_API_KEY && env.DEEPSEEK_API_KEY) {
    env.SATELLITE_LLM_API_KEY = env.DEEPSEEK_API_KEY;
  }
  if (!env.SATELLITE_LLM_PROVIDER && (env.SATELLITE_LLM_API_KEY || env.DEEPSEEK_API_KEY)) {
    env.SATELLITE_LLM_PROVIDER = "deepseek";
  }
  if (env.SATELLITE_LLM_PROVIDER === "deepseek") {
    env.SATELLITE_LLM_MODEL = env.SATELLITE_LLM_MODEL || "deepseek-chat";
    env.SATELLITE_LLM_BASE_URL = env.SATELLITE_LLM_BASE_URL || "https://api.deepseek.com/v1";
  }
  if (!env.SATELLITE_LLM_PROVIDER && env.OPENCLAW_GATEWAY_TOKEN) {
    env.SATELLITE_LLM_PROVIDER = "openclaw";
  }
  if (env.SATELLITE_LLM_PROVIDER === "openclaw") {
    const rawGateway = env.OPENCLAW_GATEWAY_URL || env.XHAUS_DEFAULT_WEBSOCKET || "http://127.0.0.1:21658";
    const httpGateway = rawGateway
      .replace(/^ws:\/\//i, "http://")
      .replace(/^wss:\/\//i, "https://")
      .replace(/\/+$/, "");
    env.SATELLITE_LLM_BASE_URL = env.SATELLITE_LLM_BASE_URL || `${httpGateway}/v1`;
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
    running: isSatelliteRunning(userId),
    interval_ms: DEFAULT_INTERVAL_MS,
    retention_days: historyArchive.RETENTION_DAYS,
    updated_at: new Date().toISOString(),
  });
  fs.writeFileSync(paths.stateFile, JSON.stringify(next, null, 2), "utf8");
  return next;
}

function listSkillNamesInRoot(root) {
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

function listSkillNames(userId = "") {
  return listSkillNamesInRoot(userPaths(userId).skillsRoot);
}

function pathInside(root, candidate) {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

function safeRemoveInside(root, target) {
  if (!pathInside(root, target)) {
    throw new Error(`refusing_to_remove_outside_root: ${target}`);
  }
  fs.rmSync(target, { recursive: true, force: true });
}

function copyDirRecursive(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const targetPath = path.join(target, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(sourcePath, targetPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

function readJsonFile(file) {
  try {
    if (!fs.existsSync(file)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (err) {
    return null;
  }
}

function lifecycleResultError(message) {
  const error = new Error(`invalid_satellite_lifecycle_result: ${message}`);
  error.code = "invalid_satellite_lifecycle_result";
  return error;
}

function validateLifecycleResult(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw lifecycleResultError("root must be an object");
  }
  const schemaVersion = raw.schema_version ?? raw.version;
  const versionText = String(schemaVersion ?? "").trim();
  if (!versionText || (!/^\d+(?:\.\d+)*$/.test(versionText) && !/^v\d+(?:\.\d+)*$/i.test(versionText))) {
    throw lifecycleResultError("schema_version is missing or invalid");
  }
  const major = Number(versionText.replace(/^v/i, "").split(".")[0]);
  if (!Number.isInteger(major) || major !== 1) {
    throw lifecycleResultError(`unsupported schema major version ${versionText}`);
  }
  const runId = String(raw.run_id || raw.runId || "").trim();
  const terminalStatus = String(
    raw.terminal_status || raw.terminal_state || raw.outcome || raw.status || "",
  ).trim().toLowerCase();
  if (!runId) {
    throw lifecycleResultError("run_id is required");
  }
  if (!terminalStatus) {
    throw lifecycleResultError("terminal status is required");
  }
  if (raw.stages !== undefined && !Array.isArray(raw.stages) && typeof raw.stages !== "object") {
    throw lifecycleResultError("stages must be an array or object");
  }
  if (raw.artifacts !== undefined && !Array.isArray(raw.artifacts) && typeof raw.artifacts !== "object") {
    throw lifecycleResultError("artifacts must be an array or object");
  }
  return Object.assign({}, raw, {
    schema_version: schemaVersion,
    run_id: runId,
    terminal_status: terminalStatus,
  });
}

function readLifecycleResult(file) {
  if (!fs.existsSync(file)) {
    throw lifecycleResultError(`result file was not created: ${file}`);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw lifecycleResultError(`result file is not valid JSON: ${error.message}`);
  }
  return validateLifecycleResult(raw);
}

function firstObject(...values) {
  return values.find((value) => value && typeof value === "object" && !Array.isArray(value)) || {};
}

function artifactEntries(result) {
  const artifacts = result && result.artifacts;
  if (Array.isArray(artifacts)) return artifacts.filter((item) => item && typeof item === "object");
  if (artifacts && typeof artifacts === "object") {
    return Object.entries(artifacts).map(([name, value]) =>
      value && typeof value === "object" ? Object.assign({ name }, value) : { name, path: value },
    );
  }
  return [];
}

function lifecycleEvaluation(result) {
  return firstObject(
    result.evaluation,
    result.evaluation_summary,
    result.evaluation_report,
    result.summaries && result.summaries.evaluation,
  );
}

function lifecycleShadow(result) {
  return firstObject(
    result.shadow,
    result.shadow_summary,
    result.shadow_result,
    result.summaries && result.summaries.shadow,
  );
}

function scoreFromEvaluation(evaluation) {
  const scoreDetails = firstObject(evaluation.score, evaluation.score_report);
  const score = evaluation.final_score ?? scoreDetails.final_score;
  return Number.isFinite(Number(score)) ? Number(score) : null;
}

function buildStructuredProposalChanges(result, stagedSkillsDir, stagedIdentityDir) {
  const changes = [];
  const evaluation = lifecycleEvaluation(result);
  const evaluationScoreDetails = firstObject(evaluation.score, evaluation.score_report);
  const shadow = lifecycleShadow(result);
  const evaluationScore = scoreFromEvaluation(evaluation);
  const evaluationPassed = evaluation.allowed_for_shadow ?? evaluation.passed ??
    evaluationScoreDetails.allowed_for_shadow;
  const shadowPassed = shadow.success ?? shadow.passed ?? shadow.allowed;
  const candidate = firstObject(result.candidate, result.selected_candidate);
  const decision = firstObject(result.capability_decision, result.decision);
  const spec = firstObject(result.skill_spec, result.spec);
  const forge = firstObject(result.forge, result.forge_result, result.forge_summary);
  const registry = firstObject(result.registry, result.registry_version, result.registry_entry);

  const artifactSkills = artifactEntries(result).filter((item) => {
    const kind = String(item.kind || item.type || item.name || "").toLowerCase();
    return kind.includes("skill") || kind.includes("package") || item.skill_name;
  });
  const skillNames = new Set();
  for (const value of [
    spec.name, spec.skill_name, forge.skill_name, registry.skill_name,
    candidate.skill_name, decision.skill_name, decision.target_name,
  ]) {
    if (String(value || "").trim()) skillNames.add(String(value).trim());
  }
  for (const item of artifactSkills) {
    const name = String(item.skill_name || item.name || path.basename(String(item.path || ""))).trim();
    if (name && !/^(skill|package|artifact)$/i.test(name)) skillNames.add(name);
  }
  for (const name of listSkillNamesInRoot(stagedSkillsDir)) skillNames.add(name);

  for (const name of skillNames) {
    const skillDir = path.join(stagedSkillsDir, name);
    const actionText = String(
      decision.decision || decision.type || decision.decision_type || decision.action || "",
    ).toLowerCase();
    const change = {
      kind: "skill",
      name,
      action: actionText.includes("upgrade") || actionText.includes("update") ? "update" : "create",
      description: spec.description || spec.problem || candidate.description || decision.reason ||
        (fs.existsSync(skillDir) ? skillDescription(skillDir) : "Satellite 建议装载这个 Skill。"),
      evaluation: {
        passed: evaluationPassed === undefined ? null : Boolean(evaluationPassed),
        score: evaluationScore,
        failure_reasons: evaluation.failure_reasons || evaluationScoreDetails.failure_reasons || [],
      },
      shadow: {
        passed: shadowPassed === undefined ? null : Boolean(shadowPassed),
        success_rate: shadow.success_rate ?? shadow.pass_rate ?? null,
        errors: shadow.errors || [],
      },
    };
    change.validation = [
      evaluationScore === null ? "" : `Evaluation ${evaluationScore}`,
      evaluationPassed === undefined ? "" : `Evaluation ${evaluationPassed ? "通过" : "未通过"}`,
      shadowPassed === undefined ? "" : `Shadow ${shadowPassed ? "通过" : "未通过"}`,
    ].filter(Boolean).join(" ｜ ");
    changes.push(change);
  }

  const cognitionSource = result.cognition_proposal || result.cognition || result.cognition_proposals || [];
  const cognitionItems = Array.isArray(cognitionSource)
    ? cognitionSource
    : Array.isArray(cognitionSource.proposals)
      ? cognitionSource.proposals
      : cognitionSource.changes || [];
  for (const item of cognitionItems) {
    if (!item || typeof item !== "object") continue;
    const target = String(item.target_document || item.target || item.document || "").trim();
    const content = String(item.proposed_text || item.content || item.text || "").trim();
    if (target && content) {
      changes.push({
        kind: "cognition",
        target: target.endsWith(".md") ? target : `${target}.md`,
        content,
        action: item.change_type || item.action || "modify",
        reason: item.reason || "",
        confidence: item.confidence ?? null,
        evidence_ids: item.evidence_ids || [],
      });
    }
  }
  if (!cognitionItems.length) {
    for (const doc of listIdentityDocs(stagedIdentityDir)) {
      for (const content of markdownListItems(doc.path)) {
        changes.push({ kind: "cognition", target: doc.name, content });
      }
    }
  }
  return changes;
}

function lifecycleCognitionItems(result) {
  const source = result.cognition_proposal || result.cognition || result.cognition_proposals || [];
  if (Array.isArray(source)) return source;
  if (Array.isArray(source.proposals)) return source.proposals;
  return Array.isArray(source.changes) ? source.changes : [];
}

function materializeProposalArtifacts(result, targets) {
  const materialized = { skills: [], cognition: [] };
  const registryFile = path.join(targets.registryDir, "registry.json");
  const registry = fs.existsSync(registryFile)
    ? readJsonStrict(registryFile, "proposal_registry")
    : null;
  const spec = firstObject(result.skill_spec, result.spec);
  const skillName = String(spec.name || spec.skill_name || "").trim();
  const requestedVersion = String(result.registry_version || "").trim();
  if (skillName) {
    if (!registry || !registry.skills || !registry.skills[skillName]) {
      throw lifecycleResultError(`proposal Registry is missing ${skillName}`);
    }
    const versions = registry.skills[skillName];
    const selectedVersion = requestedVersion && versions[requestedVersion]
      ? requestedVersion
      : Object.keys(versions).find((version) => versions[version] && versions[version].status === "shadow");
    const entry = selectedVersion ? versions[selectedVersion] : null;
    const sourceDir = entry && String(entry.package_path || "");
    if (!entry || !sourceDir || !pathInside(targets.registryDir, sourceDir)) {
      throw lifecycleResultError(`proposal Registry package path is invalid for ${skillName}`);
    }
    const validated = validateRegistryPackage({
      registryRoot: targets.registryDir,
      skillName,
      version: selectedVersion,
      entry,
    });
    const targetDir = path.join(targets.skillsRoot, skillName);
    if (!pathInside(targets.skillsRoot, targetDir)) {
      throw lifecycleResultError(`proposal Skill path escapes staging for ${skillName}`);
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    copyDirRecursive(validated.packagePath, targetDir);
    materialized.skills.push({ name: skillName, version: selectedVersion, path: targetDir });
  }

  const identityDir = path.dirname(targets.identityTarget);
  const allowedDocs = new Set(["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"]);
  const grouped = new Map();
  for (const item of lifecycleCognitionItems(result)) {
    if (!item || typeof item !== "object") continue;
    const rawTarget = String(item.target_document || item.target || item.document || "").trim();
    const filename = rawTarget.endsWith(".md") ? rawTarget : `${rawTarget}.md`;
    const rawContent = String(item.proposed_text || item.content || item.text || "").trim();
    const content = rawContent.replace(/^\s*-\s+/, "").trim();
    if (!allowedDocs.has(filename) || !content) continue;
    if (!grouped.has(filename)) grouped.set(filename, []);
    if (!grouped.get(filename).includes(content)) grouped.get(filename).push(content);
  }
  for (const [filename, items] of grouped.entries()) {
    const targetFile = path.join(identityDir, filename);
    if (!pathInside(identityDir, targetFile)) {
      throw lifecycleResultError(`proposal cognition path escapes staging for ${filename}`);
    }
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(
      targetFile,
      `# ${filename.replace(/\.md$/i, "")}\n\n${items.map((item) => `- ${item}`).join("\n")}\n`,
      "utf8",
    );
    materialized.cognition.push({ name: filename, path: targetFile });
  }
  return materialized;
}

function readProposal(userId = "") {
  const paths = userPaths(userId);
  return readJsonFile(proposalPaths(paths).proposalFile);
}

function writeProposal(userId, proposal) {
  const paths = userPaths(userId);
  const file = proposalPaths(paths).proposalFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(temp, JSON.stringify(proposal, null, 2), "utf8");
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return proposal;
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

function summarizeOutput(stdout, stderr, applyMode = "apply") {
  const text = `${stdout || ""}\n${stderr || ""}`;
  if (applyMode === DEFAULT_APPLY_MODE) {
    if (/Both skill_generation and identity_update are 'ignore'|nothing actionable|ignored/i.test(text)) {
      return "Satellite 已运行，本轮没有需要沉淀的新模式";
    }
    if (/No valid logs|No log|empty window|no_logs/i.test(text)) {
      return "Satellite 已运行，但近两周暂无足够历史数据";
    }
    return "Satellite 已生成待审核提案，尚未自动生效";
  }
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

function summarizeFailure(stdout, stderr) {
  const text = `${stderr || ""}\n${stdout || ""}`.trim();
  if (/openai SDK is not installed|No module named ['"]openai['"]/i.test(text)) {
    return "Satellite 运行失败：服务器 Python 缺少 openai SDK，请执行 pip install openai";
  }
  if (/api key is not set|未找到 .*API key|无法初始化 LLM 客户端/i.test(text)) {
    return "Satellite 运行失败：Node 后端进程没有读取到 DeepSeek/OpenAI Key，请确认 .env 后重启 npm start";
  }
  if (/404|not found|model/i.test(text)) {
    return "Satellite 运行失败：LLM 模型或 Base URL 不兼容，请确认使用 deepseek-chat 与 https://api.deepseek.com/v1";
  }
  if (/401|403|unauthorized|forbidden|invalid api key/i.test(text)) {
    return "Satellite 运行失败：LLM Key 无效或无权限";
  }
  if (/timeout|timed out|ECONN|Connection/i.test(text)) {
    return "Satellite 运行失败：服务器无法连接 LLM 接口或 OpenClaw Gateway";
  }
  return "Satellite 观测未完成，请稍后重试；若持续失败，请联系管理员查看运行记录";
}

function yamlScalar(value) {
  const text = String(value || "").trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
  ) {
    return text.slice(1, -1).trim();
  }
  return text;
}

function skillDescription(skillDir) {
  const skillFile = path.join(skillDir, "SKILL.md");
  try {
    const content = fs.readFileSync(skillFile, "utf8");
    const frontmatter = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (frontmatter) {
      const description = frontmatter[1].match(/^description:\s*(.+)$/m);
      if (description) {
        const value = yamlScalar(description[1]);
        if (value && !/^[>|]-?$/.test(value)) {
          return value;
        }
      }
    }
    const firstParagraph = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#") && line !== "---" && !/^\w[\w-]*:/.test(line));
    return firstParagraph || "Satellite 建议装载这个 Skill。";
  } catch (err) {
    return "Satellite 建议装载这个 Skill。";
  }
}

function markdownListItems(file) {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*-\s+(.+?)\s*$/))
      .filter(Boolean)
      .map((match) => match[1].trim())
      .filter(Boolean);
  } catch (err) {
    return [];
  }
}

function cliReportDetails(stdout) {
  const text = String(stdout || "");
  const start = text.lastIndexOf("🛰️ Satellite 轨道观测报告");
  const report = start >= 0 ? text.slice(start) : text;
  const purpose = report.match(/^作用：(.+)$/m);
  const validation = report.match(/^质量关卡：(.+)$/m);
  const cognition = [];
  const cognitionPattern = /-\s+\[([^\]]+\.md)\]\s+(.+?)(?=\r?\n\s*-\s+\[[^\]]+\.md\]|\r?\n={5,}|$)/gs;
  let match = cognitionPattern.exec(report);
  while (match) {
    cognition.push({
      kind: "cognition",
      target: match[1].trim(),
      content: match[2].replace(/\s+/g, " ").trim(),
    });
    match = cognitionPattern.exec(report);
  }
  return {
    purpose: purpose ? purpose[1].trim() : "",
    validation: validation ? validation[1].replace(/[✅⚠️]/g, "").replace(/\s+/g, " ").trim() : "",
    cognition,
  };
}

function buildProposalChanges(proposal) {
  if (!proposal || typeof proposal !== "object") {
    return [];
  }
  if (Array.isArray(proposal.changes)) {
    return proposal.changes
      .filter((change) => change && typeof change === "object")
      .map((change) => Object.assign({}, change));
  }

  const cli = cliReportDetails(proposal.stdout_tail);
  const changes = [];
  for (const staged of proposal.staged_skills || []) {
    const name = String(staged.name || "").trim();
    if (!name) {
      continue;
    }
    const dir = String(staged.path || path.join(proposal.staged_skills_dir || "", name));
    const change = {
      kind: "skill",
      name,
      action: staged.status === "updated_or_existing" || staged.action === "update" ? "update" : "create",
      description: staged.description || cli.purpose || skillDescription(dir),
    };
    const validation = staged.validation || cli.validation;
    if (validation) {
      change.validation = validation;
    }
    changes.push(change);
  }

  const cognition = [];
  for (const doc of proposal.staged_identity_docs || []) {
    const target = String(doc.name || "").trim();
    for (const content of markdownListItems(String(doc.path || ""))) {
      cognition.push({ kind: "cognition", target, content });
    }
  }
  const cognitionChanges = cognition.length ? cognition : cli.cognition;
  for (const change of cognitionChanges) {
    if (!changes.some((item) => item.kind === "cognition" && item.target === change.target && item.content === change.content)) {
      changes.push(change);
    }
  }
  return changes;
}

function writeConciseReport({ userId = "", proposal = null, result = null, stagedSkills = [] }) {
  const paths = userPaths(userId);
  const reportProposal = proposal || {
    staged_skills: stagedSkills,
    staged_identity_docs: [],
    stdout_tail: result ? result.stdout : "",
  };
  const changes = buildProposalChanges(reportProposal);
  const skills = changes.filter((change) => change.kind === "skill");
  const cognition = changes.filter((change) => change.kind === "cognition");
  const lines = ["# Satellite 总结报告", ""];

  if (!changes.length) {
    lines.push("本轮没有发现需要修改的内容。", "");
  }
  if (skills.length) {
    lines.push("## Skill 修改", "");
    for (const change of skills) {
      const verb = change.action === "update" ? "更新" : "装载";
      lines.push(`- **${verb} ${change.name}**：${change.description}`);
      if (change.validation) {
        lines.push(`  - 检查结果：${change.validation}`);
      }
    }
    lines.push("");
  }
  if (cognition.length) {
    lines.push("## 认知修改", "");
    for (const change of cognition) {
      lines.push(`- **[${change.target}]** ${change.content}`);
    }
    lines.push("");
  }

  fs.mkdirSync(paths.selfCognitionDir, { recursive: true });
  fs.writeFileSync(paths.reportFile, `${lines.join("\n").trim()}\n`, "utf8");
  return {
    report_path: paths.reportFile,
    new_skills: skills.filter((change) => change.action === "create").map((change) => change.name),
    changes,
  };
}

function readSatelliteReport(userId = "") {
  const paths = userPaths(userId);
  if (!fs.existsSync(paths.reportFile)) {
    return null;
  }
  try {
    const stat = fs.statSync(paths.reportFile);
    return {
      name: path.basename(paths.reportFile),
      content: fs.readFileSync(paths.reportFile, "utf8").slice(0, 12000),
      updated_at: stat.mtime.toISOString(),
    };
  } catch (error) {
    return null;
  }
}

function listIdentityDocs(identityDir) {
  if (!fs.existsSync(identityDir)) {
    return [];
  }
  return fs
    .readdirSync(identityDir)
    .filter((name) => name.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      path: path.join(identityDir, name),
    }));
}

function createProposalRecord({ userId = "", reason, result, lifecycleResult, beforeSkills, afterSkills, targets, recentTurns }) {
  const paths = userPaths(userId);
  const proposal = proposalPaths(paths);
  const now = new Date().toISOString();
  const activeSkills = new Set(listSkillNamesInRoot(paths.skillsRoot));
  const stagedSkills = afterSkills.map((name) => ({
    name,
    path: path.join(targets.skillsRoot, name),
    status: activeSkills.has(name) || beforeSkills.includes(name) ? "updated_or_existing" : "new",
  }));
  const structured = lifecycleResult || {};
  const record = {
    schema_version: 3,
    lifecycle_schema_version: structured.schema_version || null,
    lifecycle_run_id: structured.run_id || null,
    lifecycle_terminal_status: structured.terminal_status || "invalid_result",
    lifecycle_result_file: targets.resultFile,
    proposal_registry_dir: targets.registryDir,
    status: result.ok ? PROPOSAL_STATUS_PENDING : "failed",
    created_at: now,
    updated_at: now,
    user_id: identityService.safeUserId(userId) || "",
    reason,
    mode: DEFAULT_APPLY_MODE,
    history_window_hours: TWO_WEEKS_HOURS,
    recent_turns: recentTurns,
    memory_root: paths.memoryRoot,
    proposal_path: proposal.proposalFile,
    proposal_root: proposal.root,
    staged_skills_dir: targets.skillsRoot,
    staged_identity_dir: path.dirname(targets.identityTarget),
    active_skills_dir: paths.skillsRoot,
    active_identity_dir: paths.selfCognitionDir,
    new_skills: stagedSkills.filter((item) => item.status === "new").map((item) => item.name),
    staged_skills: stagedSkills,
    staged_identity_docs: listIdentityDocs(path.dirname(targets.identityTarget)),
    stdout_tail: (result.stdout || "").slice(-4000),
    stderr_tail: (result.stderr || "").slice(-3000),
  };
  record.evaluation = lifecycleEvaluation(structured);
  record.shadow = lifecycleShadow(structured);
  record.registry = firstObject(
    structured.registry,
    structured.registry_entry,
  );
  if (!Object.keys(record.registry).length && structured.registry_version) {
    const spec = firstObject(structured.skill_spec, structured.spec);
    record.registry = {
      skill_name: spec.name || spec.skill_name || "",
      version: structured.registry_version,
    };
  }
  record.artifacts = artifactEntries(structured);
  record.warnings = Array.isArray(structured.warnings) ? structured.warnings : [];
  record.errors = Array.isArray(structured.errors) ? structured.errors : [];
  record.changes = buildStructuredProposalChanges(
    structured,
    targets.skillsRoot,
    path.dirname(targets.identityTarget),
  );
  record.has_changes = record.changes.length > 0;
  if (result.ok && !record.has_changes) {
    record.status = "no_changes";
  }
  return record;
}

function proposalSummary(userId = "") {
  const proposal = readProposal(userId);
  if (!proposal) {
    return null;
  }
  const changes = buildProposalChanges(proposal);
  const status = proposal.status === PROPOSAL_STATUS_PENDING && changes.length === 0
    ? "no_changes"
    : proposal.status;
  return {
    schema_version: proposal.schema_version,
    status,
    created_at: proposal.created_at,
    updated_at: proposal.updated_at,
    proposal_path: proposal.proposal_path,
    proposal_root: proposal.proposal_root,
    staged_skills_dir: proposal.staged_skills_dir,
    staged_identity_dir: proposal.staged_identity_dir,
    active_skills_dir: proposal.active_skills_dir,
    active_identity_dir: proposal.active_identity_dir,
    lifecycle_schema_version: proposal.lifecycle_schema_version,
    lifecycle_run_id: proposal.lifecycle_run_id,
    lifecycle_terminal_status: proposal.lifecycle_terminal_status,
    evaluation: proposal.evaluation || null,
    shadow: proposal.shadow || null,
    registry: proposal.registry || null,
    warnings: proposal.warnings || [],
    errors: proposal.errors || [],
    new_skills: proposal.new_skills || [],
    staged_skills: proposal.staged_skills || [],
    staged_identity_docs: proposal.staged_identity_docs || [],
    has_changes: changes.length > 0,
    changes,
    last_applied_at: proposal.last_applied_at || null,
    last_apply: proposal.last_apply || null,
    rejected_at: proposal.rejected_at || null,
  };
}

function timestampForPath() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function backupAndCopyDir(sourceDir, targetDir, backupRoot) {
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  const tempDir = path.join(path.dirname(targetDir), `.${path.basename(targetDir)}.satellite-${crypto.randomUUID()}`);
  let backupPath = "";
  let movedPrevious = false;
  try {
    copyDirRecursive(sourceDir, tempDir);
    if (fs.existsSync(targetDir)) {
      backupPath = path.join(backupRoot, "skills", path.basename(targetDir));
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.renameSync(targetDir, backupPath);
      movedPrevious = true;
    }
    fs.renameSync(tempDir, targetDir);
    return backupPath;
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (movedPrevious && !fs.existsSync(targetDir) && fs.existsSync(backupPath)) {
      fs.renameSync(backupPath, targetDir);
    }
    throw error;
  }
}

function backupAndCopyFile(sourceFile, targetFile, backupRoot) {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  let backupPath = "";
  const temp = `${targetFile}.satellite-${crypto.randomUUID()}.tmp`;
  if (fs.existsSync(targetFile)) {
    backupPath = path.join(backupRoot, "identity", path.basename(targetFile));
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(targetFile, backupPath);
  }
  try {
    fs.copyFileSync(sourceFile, temp);
    fs.renameSync(temp, targetFile);
    return backupPath;
  } catch (error) {
    fs.rmSync(temp, { force: true });
    if (backupPath && fs.existsSync(backupPath)) fs.copyFileSync(backupPath, targetFile);
    throw error;
  }
}

function selectedRegistryVersion(versions, skillName, registrySummary = {}) {
  const requestedSkill = String(registrySummary.skill_name || "").trim();
  const requestedVersion = String(registrySummary.version || registrySummary.registry_version || "").trim();
  if (requestedSkill === skillName && requestedVersion && versions[requestedVersion]) return requestedVersion;
  return Object.keys(versions).find((version) => versions[version] && versions[version].status === "shadow") ||
    Object.keys(versions).sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).at(-1);
}

function validatedProposalPackages(sourceRoot, skillNames, registrySummary = {}) {
  if (!skillNames.length) return [];
  if (!sourceRoot || !fs.existsSync(path.join(sourceRoot, "registry.json"))) {
    throw new Error("proposal_registry_missing");
  }
  const registry = readJsonStrict(path.join(sourceRoot, "registry.json"), "proposal_registry");
  if (!registry.skills || typeof registry.skills !== "object" || Array.isArray(registry.skills)) {
    throw new Error("proposal_registry_shape_invalid");
  }
  return skillNames.map((rawName) => {
    const name = safeSkillName(rawName);
    if (!name) throw new Error(`proposal_skill_name_invalid: ${rawName}`);
    const versions = registry.skills[name];
    if (!versions || typeof versions !== "object" || Array.isArray(versions)) {
      throw new Error(`proposal_registry_skill_missing: ${name}`);
    }
    const version = selectedRegistryVersion(versions, name, registrySummary);
    if (!version || !versions[version]) throw new Error(`proposal_registry_version_missing: ${name}`);
    return validateRegistryPackage({ registryRoot: sourceRoot, skillName: name, version, entry: versions[version] });
  });
}

function rewriteRegistryPaths(value, sourceRoot, targetRoot) {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteRegistryPaths(item, sourceRoot, targetRoot));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewriteRegistryPaths(item, sourceRoot, targetRoot)]),
    );
  }
  if (typeof value === "string" && pathInside(sourceRoot, value)) {
    return path.join(targetRoot, path.relative(sourceRoot, value));
  }
  return value;
}

function activateRegistrySkills(registry, skillNames, registrySummary = {}) {
  if (!registry || typeof registry !== "object" || !registry.skills || typeof registry.skills !== "object") {
    throw new Error("proposal_registry_shape_invalid");
  }
  const now = new Date().toISOString();
  const requestedSkill = String(registrySummary.skill_name || "").trim();
  const requestedVersion = String(registrySummary.version || registrySummary.registry_version || "").trim();
  registry.events = Array.isArray(registry.events) ? registry.events : [];
  for (const skillName of skillNames) {
    const versions = registry.skills[skillName];
    if (!versions || typeof versions !== "object") {
      throw new Error(`proposal_registry_skill_missing: ${skillName}`);
    }
    const versionNames = Object.keys(versions);
    const selectedVersion = requestedSkill === skillName && requestedVersion && versions[requestedVersion]
      ? requestedVersion
      : versionNames.find((version) => versions[version] && versions[version].status === "shadow") ||
        versionNames.sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).at(-1);
    if (!selectedVersion || !versions[selectedVersion]) {
      throw new Error(`proposal_registry_version_missing: ${skillName}`);
    }
    const previousActive = versionNames.find(
      (version) => version !== selectedVersion && versions[version] && versions[version].status === "active",
    ) || "";
    for (const version of versionNames) {
      if (version !== selectedVersion && versions[version] && versions[version].status === "active") {
        versions[version].status = "disabled";
      }
    }
    versions[selectedVersion].status = "active";
    versions[selectedVersion].activated_at = now;
    versions[selectedVersion].previous_version = previousActive || versions[selectedVersion].previous_version || null;
    registry.events.push({
      event_type: "activate",
      timestamp: now,
      skill_name: skillName,
      version: selectedVersion,
      previous_version: previousActive || null,
      metadata: { source: "xhuas_web_proposal_apply" },
    });
  }
  registry.updated_at = now;
  return registry;
}

function syncProposalRegistry(sourceRoot, targetRoot, backupRoot, appliedSkillNames = [], registrySummary = {}) {
  if (!sourceRoot || !fs.existsSync(sourceRoot)) {
    throw new Error("proposal_registry_missing");
  }
  const sourceRegistry = readJsonStrict(path.join(sourceRoot, "registry.json"), "proposal_registry");
  const targetRegistryFile = path.join(targetRoot, "registry.json");
  const existingRegistry = fs.existsSync(targetRegistryFile)
    ? readJsonStrict(targetRegistryFile, "durable_registry")
    : { schema_version: sourceRegistry.schema_version || 1, skills: {}, events: [] };
  if (!existingRegistry.skills || typeof existingRegistry.skills !== "object" || Array.isArray(existingRegistry.skills) || !Array.isArray(existingRegistry.events)) {
    throw new Error("durable_registry_shape_invalid");
  }
  const rewrittenProposal = rewriteRegistryPaths(sourceRegistry, sourceRoot, targetRoot);
  const durableRegistry = Object.assign({}, existingRegistry, {
    schema_version: existingRegistry.schema_version || rewrittenProposal.schema_version || 1,
    skills: Object.assign({}, existingRegistry.skills || {}),
    events: [
      ...(Array.isArray(existingRegistry.events) ? existingRegistry.events : []),
      ...(Array.isArray(rewrittenProposal.events) ? rewrittenProposal.events : []),
    ],
  });
  for (const [skillName, versions] of Object.entries(rewrittenProposal.skills || {})) {
    durableRegistry.skills[skillName] = Object.assign(
      {},
      durableRegistry.skills[skillName] || {},
      versions && typeof versions === "object" ? versions : {},
    );
  }
  activateRegistrySkills(durableRegistry, appliedSkillNames, registrySummary);

  const backupPath = fs.existsSync(targetRoot) ? path.join(backupRoot, "registry") : "";
  if (backupPath) copyDirRecursive(targetRoot, backupPath);
  const tempRoot = `${targetRoot}.tmp-${process.pid}-${Date.now()}`;
  fs.rmSync(tempRoot, { recursive: true, force: true });
  if (fs.existsSync(targetRoot)) copyDirRecursive(targetRoot, tempRoot);
  copyDirRecursive(sourceRoot, tempRoot);
  const registryFile = path.join(tempRoot, "registry.json");
  fs.writeFileSync(registryFile, JSON.stringify(durableRegistry, null, 2), "utf8");
  const previousRoot = `${targetRoot}.previous-${process.pid}-${Date.now()}`;
  let movedPrevious = false;
  try {
    if (fs.existsSync(targetRoot)) {
    fs.renameSync(targetRoot, previousRoot);
      movedPrevious = true;
    }
    fs.renameSync(tempRoot, targetRoot);
  } catch (error) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    if (movedPrevious && !fs.existsSync(targetRoot) && fs.existsSync(previousRoot)) {
      fs.renameSync(previousRoot, targetRoot);
    }
    throw error;
  }
  return {
    synced: true,
    path: targetRoot,
    backup_path: backupPath,
    target_root: targetRoot,
    previous_root: previousRoot,
    had_previous: movedPrevious,
  };
}

function rollbackRegistrySync(transaction) {
  if (!transaction || !transaction.synced) return;
  fs.rmSync(transaction.target_root, { recursive: true, force: true });
  if (transaction.had_previous && fs.existsSync(transaction.previous_root)) {
    fs.renameSync(transaction.previous_root, transaction.target_root);
  }
}

function finalizeRegistrySync(transaction) {
  if (transaction && transaction.previous_root) {
    fs.rmSync(transaction.previous_root, { recursive: true, force: true });
  }
}

function restoreAppliedProposalFiles(appliedSkills, appliedIdentityDocs) {
  const errors = [];
  for (const skill of [...appliedSkills].reverse()) {
    try {
      fs.rmSync(skill.path, { recursive: true, force: true });
      if (skill.backup_path && fs.existsSync(skill.backup_path)) fs.renameSync(skill.backup_path, skill.path);
    } catch (error) {
      errors.push(`skill:${skill.name}:${error.message}`);
    }
  }
  for (const doc of [...appliedIdentityDocs].reverse()) {
    try {
      if (doc.backup_path) {
        fs.copyFileSync(doc.backup_path, doc.path);
      } else {
        fs.rmSync(doc.path, { force: true });
      }
    } catch (error) {
      errors.push(`cognition:${doc.name}:${error.message}`);
    }
  }
  return errors;
}

function mergeIdentityProposal(sourceFile, targetFile, backupRoot) {
  const proposedItems = markdownListItems(sourceFile);
  if (!fs.existsSync(targetFile)) {
    return {
      backupPath: backupAndCopyFile(sourceFile, targetFile, backupRoot),
      changed: true,
      appliedItems: proposedItems,
    };
  }

  const existing = fs.readFileSync(targetFile, "utf8");
  const existingNormalized = existing.toLocaleLowerCase();
  const freshItems = proposedItems.filter(
    (item) => !existingNormalized.includes(item.toLocaleLowerCase()),
  );
  if (!freshItems.length) {
    return { backupPath: "", changed: false, appliedItems: [] };
  }

  const backupPath = path.join(backupRoot, "identity", path.basename(targetFile));
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.copyFileSync(targetFile, backupPath);
  const separator = existing.endsWith("\n") ? "\n" : "\n\n";
  const addition = ["## Satellite 更新", "", ...freshItems.map((item) => `- ${item}`), ""].join("\n");
  const temp = `${targetFile}.satellite-${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, `${existing}${separator}${addition}`, "utf8");
    fs.renameSync(temp, targetFile);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { backupPath, changed: true, appliedItems: freshItems };
}

async function applyLatestProposal({ userId = "" } = {}) {
  return withProposalDecision(userId, () => applyLatestProposalLocked(userId));
}

async function applyLatestProposalLocked(userId) {
  const paths = userPaths(userId);
  if (isSatelliteRunning(userId)) {
    return writeState({ status: "running", last_message: "Satellite 正在运行中，暂不能应用提案" }, userId);
  }

  const proposal = readProposal(userId);
  if (!proposal || proposal.status !== PROPOSAL_STATUS_PENDING) {
    return writeState({
      status: "proposal_missing",
      last_message: "没有待审核的 Satellite proposal 可应用",
      proposal: proposalSummary(userId),
    }, userId);
  }

  const proposalRoot = proposalPaths(paths).root;
  const stagedSkillsDir = proposal.staged_skills_dir || path.join(proposalRoot, "skills");
  const stagedIdentityDir = proposal.staged_identity_dir || path.join(proposalRoot, "identity");
  if (!pathInside(proposalRoot, stagedSkillsDir) || !pathInside(proposalRoot, stagedIdentityDir)) {
    return writeState({
      status: "proposal_invalid",
      last_message: "Satellite proposal 指向了 staging 根目录之外的路径，拒绝应用",
      proposal: proposalSummary(userId),
    }, userId);
  }

  const backupRoot = path.join(paths.stagingDir, "applied-backups", timestampForPath());
  const appliedSkills = [];
  const appliedIdentityDocs = [];
  const backups = [];
  const changes = buildProposalChanges(proposal);
  const sourceRegistryRoot = proposal.proposal_registry_dir || path.join(proposalRoot, "registry");
  if (!pathInside(proposalRoot, sourceRegistryRoot)) {
    return writeState({
      status: "proposal_invalid",
      last_message: "Satellite proposal Registry 必须位于 proposal staging 根目录内",
      proposal: proposalSummary(userId),
    }, userId);
  }
  try {
    const realRoot = fs.realpathSync(proposalRoot);
    const realRegistry = fs.realpathSync(sourceRegistryRoot);
    if (!pathInside(realRoot, realRegistry)) throw new Error("proposal_registry_realpath_outside_root");
  } catch (error) {
    return writeState({
      status: "proposal_invalid",
      last_message: "Satellite proposal Registry 路径无效或逃逸 staging 根目录",
      proposal: proposalSummary(userId),
    }, userId);
  }
  const stagedSkillNames = listSkillNamesInRoot(stagedSkillsDir);
  let registrySync = null;
  let proposalWritten = false;
  let relinkAttempted = false;
  try {
    const packages = validatedProposalPackages(sourceRegistryRoot, stagedSkillNames, proposal.registry || {});
    if (packages.length) {
      registrySync = syncProposalRegistry(
        sourceRegistryRoot,
        paths.registryDir,
        backupRoot,
        packages.map((item) => item.name),
        proposal.registry || {},
      );
    }

    for (const item of packages) {
      const targetDir = path.join(paths.skillsRoot, item.name);
      if (!pathInside(paths.skillsRoot, targetDir)) throw new Error(`proposal_skill_path_invalid: ${item.name}`);
      const backupPath = backupAndCopyDir(item.packagePath, targetDir, backupRoot);
      appliedSkills.push({
        name: item.name,
        version: item.version,
        digest: item.digest,
        path: targetDir,
        backup_path: backupPath,
      });
      if (backupPath) backups.push({ type: "skill", name: item.name, path: backupPath });
    }

    for (const doc of listIdentityDocs(stagedIdentityDir)) {
      const targetFile = path.join(paths.selfCognitionDir, doc.name);
      const merged = mergeIdentityProposal(doc.path, targetFile, backupRoot);
      if (merged.changed) {
        appliedIdentityDocs.push({
          name: doc.name,
          path: targetFile,
          items: merged.appliedItems,
          backup_path: merged.backupPath,
        });
      }
      if (merged.backupPath) backups.push({ type: "identity", name: doc.name, path: merged.backupPath });
    }
    if (!appliedSkills.length && !appliedIdentityDocs.length) {
      const now = new Date().toISOString();
      const nextProposal = Object.assign({}, proposal, {
        status: "no_changes",
        updated_at: now,
        last_applied_at: now,
        has_changes: false,
        changes: [],
        last_apply: {
          applied_skills: [],
          applied_identity_docs: [],
          backups: [],
          registry_sync: null,
          relink_ok: true,
          skipped_reason: "proposal_has_no_applicable_changes",
        },
      });
      writeProposal(userId, nextProposal);
      const state = writeState({
        status: "no_changes",
        last_success_at: now,
        last_message: "\u672c\u8f6e\u63d0\u6848\u5185\u5bb9\u5df2\u5b58\u5728\u4e8e\u5f53\u524d\u8ba4\u77e5\u4e0e Skill\uff0c\u672a\u91cd\u590d\u5199\u5165",
        last_stderr: "",
        applied_skills: [],
        applied_identity_docs: [],
        proposal: proposalSummary(userId),
      }, userId);
      try {
        safeRemoveInside(paths.stagingDir, proposalRoot);
        safeRemoveInside(paths.stagingDir, proposalPaths(paths).rawStagingDir);
        writeConciseReport({ userId, proposal: nextProposal });
      } catch (error) {}
      return state;
    }

    relinkAttempted = true;
    const relink = await relinkAgentSkillsImpl([paths.skillsRoot]);
    if (!relink.ok) throw new Error(`skill_relink_failed: ${relink.stderr || "unknown error"}`);
    const activationWarnings = managedActivationService.pruneDisabledSkills(userId);
    const appliedStatus = activationWarnings.length
      ? "applied_with_relink_warning"
      : "applied";
    const now = new Date().toISOString();
    const nextProposal = Object.assign({}, proposal, {
      status: "applied",
      updated_at: now,
      last_applied_at: now,
      has_changes: changes.length > 0,
      changes,
      last_apply: {
        applied_skills: appliedSkills,
        applied_identity_docs: appliedIdentityDocs,
        backups,
        registry_sync: registrySync,
        relink_ok: true,
        relink_stdout_tail: (relink.stdout || "").slice(-2000),
        relink_stderr_tail: activationWarnings.join("\n"),
      },
    });
    writeProposal(userId, nextProposal);
    proposalWritten = true;
    const state = writeState({
      status: appliedStatus,
      last_success_at: now,
      last_message: activationWarnings.length
        ? "Satellite proposal 已应用，但有停用 Skill 未能从 workspace 清理"
        : "Satellite proposal 已显式应用",
      last_relink_stdout: (relink.stdout || "").slice(-2000),
      last_stderr: activationWarnings.join("\n"),
      applied_skills: appliedSkills,
      applied_identity_docs: appliedIdentityDocs,
      proposal: proposalSummary(userId),
    }, userId);
    finalizeRegistrySync(registrySync);
    try {
      safeRemoveInside(paths.stagingDir, proposalRoot);
      safeRemoveInside(paths.stagingDir, proposalPaths(paths).rawStagingDir);
      writeConciseReport({ userId, proposal: nextProposal });
    } catch (error) {}
    return state;
  } catch (error) {
    const restoreErrors = restoreAppliedProposalFiles(appliedSkills, appliedIdentityDocs);
    try { rollbackRegistrySync(registrySync); } catch (restoreError) {
      restoreErrors.push(`registry:${restoreError.message}`);
    }
    if (relinkAttempted) {
      try {
        const relinkRestore = await relinkAgentSkillsImpl([paths.skillsRoot]);
        if (!relinkRestore.ok) restoreErrors.push(`relink_restore:${relinkRestore.stderr || "unknown error"}`);
        restoreErrors.push(...managedActivationService.pruneDisabledSkills(userId));
      } catch (restoreError) {
        restoreErrors.push(`relink_restore:${restoreError.message}`);
      }
    }
    if (proposalWritten) {
      try { writeProposal(userId, proposal); } catch (restoreError) {
        restoreErrors.push(`proposal:${restoreError.message}`);
      }
    }
    return writeState({
      status: "proposal_apply_failed",
      last_message: "Satellite proposal 应用失败，正式数据已恢复且提案仍待审核",
      last_stderr: [error.message, ...restoreErrors].join("\n"),
      proposal: proposalSummary(userId),
    }, userId);
  }
}

async function rejectLatestProposal({ userId = "" } = {}) {
  return withProposalDecision(userId, () => rejectLatestProposalLocked(userId));
}

async function rejectLatestProposalLocked(userId) {
  const paths = userPaths(userId);
  if (isSatelliteRunning(userId)) {
    return writeState({ status: "running", last_message: "Satellite 正在运行中，暂不能处理提案" }, userId);
  }

  const proposal = readProposal(userId);
  if (!proposal || proposal.status !== PROPOSAL_STATUS_PENDING) {
    return writeState({
      status: "proposal_missing",
      last_message: "没有待确认的 Satellite 修改",
      proposal: proposalSummary(userId),
    }, userId);
  }

  const now = new Date().toISOString();
  const changes = buildProposalChanges(proposal);
  const nextProposal = Object.assign({}, proposal, {
    status: "rejected",
    updated_at: now,
    rejected_at: now,
    has_changes: changes.length > 0,
    changes,
  });
  writeProposal(userId, nextProposal);
  safeRemoveInside(paths.stagingDir, proposalPaths(paths).root);
  safeRemoveInside(paths.stagingDir, proposalPaths(paths).rawStagingDir);
  writeConciseReport({ userId, proposal: nextProposal });

  return writeState({
    status: "rejected",
    last_message: "已选择不同意，本轮不会修改认知文档或装载 Skill",
    proposal: proposalSummary(userId),
  }, userId);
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

async function runNow({ force = false, reason = "manual", userId = "", apply = undefined, mode = undefined } = {}) {
  const paths = userPaths(userId);
  const applyMode = DEFAULT_APPLY_MODE;
  const targets = runTargets(paths, applyMode);
  if (isSatelliteRunning(userId)) {
    return writeState({ status: "running", last_message: "Satellite 正在运行中" }, userId);
  }

  if (applyMode === "apply" || satelliteAutoInstallEnabled()) {
    await ensureSatelliteInstalled();
  }
  historyArchive.cleanupOldHistory(userId);

  const recentTurns = historyArchive.countRecentTurns(userId);
  if (!force && recentTurns < MIN_RECENT_TURNS) {
    return writeState({
      status: "waiting_for_history",
      last_message: `已保留近两周历史；当前样本 ${recentTurns} 条，达到 ${MIN_RECENT_TURNS} 条后自动运行 Satellite`,
      recent_turns: recentTurns,
    }, userId);
  }

  const existingProposal = readProposal(userId);
  if (
    applyMode === DEFAULT_APPLY_MODE &&
    existingProposal &&
    existingProposal.status === PROPOSAL_STATUS_PENDING &&
    buildProposalChanges(existingProposal).length > 0
  ) {
    return writeState({
      status: "proposal_pending",
      apply_mode: applyMode,
      last_message: "已有一份修改等待确认，请先选择同意或不同意",
      recent_turns: recentTurns,
      proposal: proposalSummary(userId),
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

  fs.mkdirSync(paths.stagingDir, { recursive: true });
  safeRemoveInside(paths.stagingDir, targets.rawStagingDir);
  safeRemoveInside(paths.stagingDir, targets.resultFile);
  if (applyMode === DEFAULT_APPLY_MODE) {
    safeRemoveInside(paths.stagingDir, proposalPaths(paths).root);
  }

  setSatelliteRunning(userId, true);
  writeState({
    status: "running",
    apply_mode: applyMode,
    last_run_at: new Date().toISOString(),
    last_reason: reason,
    last_message: applyMode === DEFAULT_APPLY_MODE
      ? "Satellite 正在读取近两周历史并生成待审核 proposal"
      : "Satellite 正在读取近两周历史并显式应用生成结果",
    recent_turns: recentTurns,
    proposal: proposalSummary(userId),
  }, userId);

  const beforeSkills = listSkillNamesInRoot(paths.skillsRoot);
  const result = await runProcess(
    PYTHON_BIN,
    [
      runtime.script,
      ...runtime.prefixArgs,
      "--hours",
      String(TWO_WEEKS_HOURS),
      "--memory",
      paths.memoryRoot,
      "--db",
      paths.databasePath,
      "--staging",
      targets.rawStagingDir,
      "--registry-dir",
      targets.registryDir,
      "--result-file",
      targets.resultFile,
      "--skills-dir",
      targets.lifecycleSkillsRoot,
      "--identity",
      targets.identityTarget,
      "--proposal-only",
      "-v",
    ],
    {
      cwd: runtime.cwd,
      timeoutMs: Number(process.env.XHAUS_SATELLITE_TIMEOUT_MS || 10 * 60 * 1000),
      input: "",
    },
  );
  let afterSkills = listSkillNamesInRoot(targets.skillsRoot);
  let lifecycleResult = null;
  let lifecycleError = null;
  try {
    lifecycleResult = readLifecycleResult(targets.resultFile);
    if (lifecycleResult.terminal_status === "proposal_ready") {
      materializeProposalArtifacts(lifecycleResult, targets);
      afterSkills = listSkillNamesInRoot(targets.skillsRoot);
    }
  } catch (error) {
    lifecycleError = error;
  }
  setSatelliteRunning(userId, false);
  const lifecycleSucceeded = !lifecycleError && lifecycleResult &&
    ["proposal_ready", "no_action"].includes(lifecycleResult.terminal_status);
  const authoritativeOk = result.ok && lifecycleSucceeded;
  const relink = authoritativeOk && applyMode === "apply" ? await relinkAgentSkillsImpl([paths.skillsRoot]) : null;
  const proposal = applyMode === DEFAULT_APPLY_MODE
    ? writeProposal(userId, createProposalRecord({
        userId,
        reason,
        result: Object.assign({}, result, { ok: authoritativeOk }),
        lifecycleResult,
        beforeSkills,
        afterSkills,
        targets,
        recentTurns,
      }))
    : null;
  const report = authoritativeOk && lifecycleResult && lifecycleResult.terminal_status === "proposal_ready" ? writeConciseReport({
    userId,
    proposal,
    result,
    stagedSkills: afterSkills
      .filter((name) => !beforeSkills.includes(name))
      .map((name) => ({ name, path: path.join(targets.skillsRoot, name), status: "new" })),
  }) : null;
  const finalStatus = !authoritativeOk
    ? "error"
    : applyMode !== DEFAULT_APPLY_MODE
      ? "completed"
      : proposal && proposal.status === PROPOSAL_STATUS_PENDING
        ? "proposal_ready"
        : "no_changes";

  return writeState({
    status: finalStatus,
    apply_mode: applyMode,
    last_success_at: authoritativeOk ? new Date().toISOString() : readState(userId).last_success_at,
    last_proposal_at: authoritativeOk && applyMode === DEFAULT_APPLY_MODE ? new Date().toISOString() : readState(userId).last_proposal_at,
    last_message: authoritativeOk
      ? (finalStatus === "proposal_ready"
        ? "Satellite 已生成待审核提案，尚未自动生效"
        : finalStatus === "no_changes"
          ? "Satellite 已运行，本轮没有需要沉淀的新模式"
          : "Satellite 已完成运行")
      : (lifecycleError
        ? "Satellite 未生成有效的结构化生命周期结果，请稍后重试"
        : "Satellite 生命周期执行失败，请稍后重试"),
    last_stdout: result.stdout.slice(-4000),
    last_stderr: `${result.stderr || ""}${lifecycleError ? `\n[lifecycle-result]\n${lifecycleError.message}` : ""}${relink && !relink.ok ? `\n[relink]\n${relink.stderr}` : ""}`.slice(-4000),
    last_relink_stdout: relink ? relink.stdout.slice(-2000) : "",
    last_code: result.code,
    lifecycle_run_id: lifecycleResult ? lifecycleResult.run_id : null,
    lifecycle_terminal_status: lifecycleResult ? lifecycleResult.terminal_status : null,
    lifecycle_result_file: targets.resultFile,
    recent_turns: recentTurns,
    report_path: report ? report.report_path : paths.reportFile,
    new_skills: report ? report.new_skills : [],
    proposal: proposalSummary(userId),
  }, userId);
}

function maybeRun(reason, userId = "") {
  setTimeout(() => {
    runNow({ force: false, reason, userId, mode: DEFAULT_APPLY_MODE }).catch((err) => {
      setSatelliteRunning(userId, false);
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
  if (satelliteAutoInstallEnabled()) {
    ensureSatelliteInstalled().catch((err) => {
      writeState({
        status: "install_failed",
        last_message: err && err.message ? err.message : "Satellite 自动安装失败",
      });
    });
  }
  const first = setTimeout(() => maybeRun("startup"), 30 * 1000);
  if (typeof first.unref === "function") {
    first.unref();
  }
  const timer = setInterval(() => maybeRun("timer"), DEFAULT_INTERVAL_MS);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

function getStatus(userId = "") {
  const paths = userPaths(userId);
  const state = readState(userId);
  return Object.assign({}, state, {
    running: isSatelliteRunning(userId),
    installed: fs.existsSync(path.join(satelliteInstallDir(), "SKILL.md")),
    default_apply_mode: DEFAULT_APPLY_MODE,
    auto_install_enabled: satelliteAutoInstallEnabled(),
    source: SATELLITE_SOURCE,
    memory_root: paths.memoryRoot,
    skills_root: paths.skillsRoot,
    registry_dir: paths.registryDir,
    result_file: paths.resultFile,
    report_path: paths.reportFile,
    report: readSatelliteReport(userId),
    recent_turns: historyArchive.countRecentTurns(userId),
    proposal: proposalSummary(userId),
  });
}

module.exports = {
  applyLatestProposal,
  ensureSatelliteInstalled,
  getProposal: proposalSummary,
  getReport: readSatelliteReport,
  maybeRun,
  rejectLatestProposal,
  runNow,
  startScheduler,
  getStatus,
  _test: {
    resetRelinkAgentSkills() {
      relinkAgentSkillsImpl = relinkAgentSkills;
    },
    setRelinkAgentSkills(handler) {
      relinkAgentSkillsImpl = handler;
    },
  },
};
