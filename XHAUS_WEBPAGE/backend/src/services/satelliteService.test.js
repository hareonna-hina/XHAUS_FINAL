const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { packageDigest } = require("./satellitePackage");

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "xhuas-satellite-service-"));
const WEB_ROOT = path.resolve(__dirname, "../../..");
const SERVER_RUNTIME_ROOT = path.join(TEST_ROOT, "server-runtime");
const XHAUS_ROOT = path.join(TEST_ROOT, "XHAUS");
const SATELLITE_ROOT = path.join(TEST_ROOT, "Satellite");
const SANDBOX_ROOT = path.join(TEST_ROOT, "Sand_box");
const FAKE_PYTHON = path.join(TEST_ROOT, "fake-python");

const TEST_ENV = {
  HOME: path.join(TEST_ROOT, "home"),
  USERPROFILE: path.join(TEST_ROOT, "home"),
  XHUAS_PROJECT_ROOT: WEB_ROOT,
  XHUAS_SERVER_RUNTIME_ROOT: SERVER_RUNTIME_ROOT,
  XHAUS_ROOT,
  SATELLITE_ROOT,
  SANDBOX_ROOT,
  XHAUS_SKILLS_DIR: path.join(TEST_ROOT, "installed-skills"),
  XHAUS_PYTHON: FAKE_PYTHON,
  XHAUS_SATELLITE_AUTO_INSTALL: "",
  XHAUS_SATELLITE_APPLY_MODE: "proposal",
};
const previousEnv = new Map(
  Object.keys(TEST_ENV).map((name) => [
    name,
    Object.prototype.hasOwnProperty.call(process.env, name) ? process.env[name] : undefined,
  ]),
);

for (const directory of [XHAUS_ROOT, SATELLITE_ROOT, path.join(SANDBOX_ROOT, "skills")]) {
  fs.mkdirSync(directory, { recursive: true });
}
function installNoChangesFake() {
  fs.writeFileSync(FAKE_PYTHON, `#!/usr/bin/env node
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
const resultFile = value("--result-file");
const registryDir = value("--registry-dir");
if (!resultFile || !registryDir || !args.includes("--proposal-only")) process.exit(2);
fs.mkdirSync(path.dirname(resultFile), { recursive: true });
fs.mkdirSync(registryDir, { recursive: true });
fs.writeFileSync(resultFile, JSON.stringify({
  schema_version: "1.0",
  run_id: "test-" + path.basename(path.dirname(path.dirname(resultFile))),
  terminal_state: "no_action",
  stages: {},
  artifacts: {},
  warnings: [],
  errors: [],
}));
process.exit(0);
`, "utf8");
  fs.chmodSync(FAKE_PYTHON, 0o755);
}
installNoChangesFake();
fs.mkdirSync(path.join(SATELLITE_ROOT, "scripts"), { recursive: true });
fs.writeFileSync(path.join(SATELLITE_ROOT, "scripts", "run_satellite.py"), "# test entry\n", "utf8");
Object.assign(process.env, TEST_ENV);

const satelliteService = require("./satelliteService");
satelliteService._test.setRelinkAgentSkills(async () => ({ ok: true, stdout: "linked", stderr: "" }));

test.after(() => {
  satelliteService._test.resetRelinkAgentSkills();
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  for (const [name, value] of previousEnv) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

function userFixturePaths(userId) {
  const userRoot = path.join(SERVER_RUNTIME_ROOT, "users", userId);
  const satelliteRoot = path.join(userRoot, "satellite");
  const stagingRoot = path.join(satelliteRoot, "staging");
  const proposalRoot = path.join(stagingRoot, "proposal");
  return {
    userRoot,
    satelliteRoot,
    stagingRoot,
    proposalRoot,
    proposalFile: path.join(stagingRoot, "proposal.json"),
    stagedSkillsDir: path.join(proposalRoot, "skills"),
    stagedIdentityDir: path.join(proposalRoot, "identity"),
    activeSkillsDir: path.join(userRoot, "skills"),
    activeIdentityDir: path.join(userRoot, "self_cognition"),
    proposalRegistryDir: path.join(proposalRoot, "registry"),
    durableRegistryDir: path.join(satelliteRoot, "registry"),
    resultFile: path.join(stagingRoot, "lifecycle-result.json"),
  };
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function writeValidPackage(dir, name, version, description = "Structured Satellite Skill") {
  writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  writeFile(path.join(dir, "executor.py"), "def run(**kwargs):\n    return {'success': True}\n");
  writeFile(path.join(dir, "tests", "eval_cases.json"), "[]\n");
  writeFile(path.join(dir, "tests", "test_executor.py"), "def test_executor():\n    assert True\n");
  writeFile(path.join(dir, "CHANGELOG.md"), "# Changelog\n");
  writeFile(path.join(dir, "manifest.json"), JSON.stringify({
    name,
    version,
    entrypoint: "executor.py",
    description,
    triggers: [],
    permissions: [],
    dependencies: [],
    inputs: {},
    outputs: {},
    generated_from_spec: { name, version },
    generated_at: "2026-07-13T00:00:00Z",
    forge_adapter: "native",
  }, null, 2));
  return packageDigest(dir);
}

function stageProposal(userId, {
  skillName = "daily-planner",
  skillDescription = "把每日待办整理成清晰计划",
  cognitionTarget = "USER.md",
  cognitionContent = "用户偏好先看到当天最重要的三件事。",
} = {}) {
  const paths = userFixturePaths(userId);
  const stagedSkillDir = path.join(paths.stagedSkillsDir, skillName);
  const stagedIdentityFile = path.join(paths.stagedIdentityDir, cognitionTarget);
  const changes = [
    {
      kind: "skill",
      name: skillName,
      action: "create",
      description: skillDescription,
    },
    {
      kind: "cognition",
      target: cognitionTarget,
      content: cognitionContent,
    },
  ];

  writeValidPackage(stagedSkillDir, skillName, "1.0.0", skillDescription);
  writeFile(stagedIdentityFile, `# ${cognitionTarget.replace(/\.md$/i, "")}\n\n- ${cognitionContent}\n`);
  const proposalPackage = path.join(paths.proposalRegistryDir, "packages", skillName, "1.0.0");
  const digest = writeValidPackage(proposalPackage, skillName, "1.0.0", skillDescription);
  writeFile(path.join(paths.proposalRegistryDir, "registry.json"), JSON.stringify({
    schema_version: 1,
    skills: {
      [skillName]: {
        "1.0.0": {
          skill_name: skillName,
          version: "1.0.0",
          status: "shadow",
          package_path: proposalPackage,
          metadata: { digest },
        },
      },
    },
    events: [],
  }, null, 2));

  const proposal = {
    schema_version: 1,
    status: "pending_review",
    created_at: "2026-07-12T10:00:00.000Z",
    updated_at: "2026-07-12T10:00:00.000Z",
    user_id: userId,
    mode: "proposal",
    proposal_path: paths.proposalFile,
    proposal_root: paths.proposalRoot,
    staged_skills_dir: paths.stagedSkillsDir,
    staged_identity_dir: paths.stagedIdentityDir,
    active_skills_dir: paths.activeSkillsDir,
    active_identity_dir: paths.activeIdentityDir,
    proposal_registry_dir: paths.proposalRegistryDir,
    new_skills: [skillName],
    staged_skills: [
      {
        name: skillName,
        path: stagedSkillDir,
        status: "new",
        action: "create",
        description: skillDescription,
      },
    ],
    staged_identity_docs: [
      {
        name: cognitionTarget,
        path: stagedIdentityFile,
      },
    ],
    has_changes: true,
    changes,
    stdout_tail: "2026-07-12 10:00:00 INFO satellite: internal execution log",
    stderr_tail: "debug-only stderr detail",
  };
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));
  return { paths, proposal, changes };
}

test("getProposal exposes reviewable skill and cognition changes without execution logs", () => {
  const userId = "u_satellite_summary_test";
  const { changes } = stageProposal(userId);

  const proposal = satelliteService.getProposal(userId);

  assert.equal(proposal.status, "pending_review");
  assert.equal(proposal.has_changes, true);
  assert.deepEqual(proposal.changes, changes);
  assert.equal(Object.prototype.hasOwnProperty.call(proposal, "stdout_tail"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(proposal, "stderr_tail"), false);
  assert.doesNotMatch(JSON.stringify(proposal.changes), /internal execution log|debug-only stderr detail/);
});

test("getProposal treats a legacy empty pending proposal as no changes", () => {
  const userId = "u_satellite_empty_test";
  const { paths, proposal } = stageProposal(userId);
  fs.rmSync(paths.proposalRoot, { recursive: true, force: true });
  proposal.staged_skills = [];
  proposal.staged_identity_docs = [];
  proposal.new_skills = [];
  proposal.stdout_tail = "Both skill_generation and identity_update are 'ignore'.";
  delete proposal.has_changes;
  delete proposal.changes;
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));

  const summary = satelliteService.getProposal(userId);

  assert.equal(summary.status, "no_changes");
  assert.equal(summary.has_changes, false);
  assert.deepEqual(summary.changes, []);
});

test("getProposal derives review changes from staged artifacts for legacy proposals", () => {
  const userId = "u_satellite_legacy_changes";
  const { paths, proposal, changes } = stageProposal(userId, {
    skillName: "weekly-review",
    skillDescription: "整理每周进展与下周重点",
    cognitionContent: "用户习惯在周日晚间回顾一周。",
  });
  delete proposal.has_changes;
  delete proposal.changes;
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));

  const summary = satelliteService.getProposal(userId);

  assert.equal(summary.status, "pending_review");
  assert.equal(summary.has_changes, true);
  assert.deepEqual(summary.changes, changes);
});

test("getProposal keeps the CLI purpose and validation in a legacy Skill summary", () => {
  const userId = "u_satellite_cli_summary";
  const { paths, proposal } = stageProposal(userId, { skillName: "morning-brief" });
  delete proposal.has_changes;
  delete proposal.changes;
  delete proposal.staged_skills[0].description;
  proposal.stdout_tail = [
    "==================================================",
    "🛰️ Satellite 轨道观测报告",
    "发现新行为模式！拟升级技能：【morning-brief】",
    "作用：每天早晨整理日程、天气和待办重点",
    "质量关卡：原厂质检 ✅ 通过 ｜ 编译检测 ✅ 通过",
    "==================================================",
  ].join("\n");
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));

  const skill = satelliteService.getProposal(userId).changes.find((change) => change.kind === "skill");

  assert.equal(skill.description, "每天早晨整理日程、天气和待办重点");
  assert.equal(skill.validation, "原厂质检 通过 ｜ 编译检测 通过");
});

test("applyLatestProposal leaves active files untouched until approval and then copies staged changes", async () => {
  const userId = "u_satellite_apply_test";
  const { paths, proposal } = stageProposal(userId, {
    skillName: "meeting-prep",
    skillDescription: "会前整理议程和材料",
    cognitionContent: "用户希望会议前先收到材料清单。",
  });
  const stagedSkillFile = path.join(proposal.staged_skills_dir, "meeting-prep", "SKILL.md");
  const stagedIdentityFile = path.join(proposal.staged_identity_dir, "USER.md");
  const activeSkillFile = path.join(paths.activeSkillsDir, "meeting-prep", "SKILL.md");
  const activeIdentityFile = path.join(paths.activeIdentityDir, "USER.md");
  const stagedSkillContent = fs.readFileSync(stagedSkillFile, "utf8");
  const existingIdentity = "# USER\n\n- 保留已有的长期认知。\n";
  writeFile(activeIdentityFile, existingIdentity);

  assert.equal(fs.existsSync(activeSkillFile), false);
  assert.equal(fs.readFileSync(activeIdentityFile, "utf8"), existingIdentity);

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(fs.readFileSync(activeSkillFile, "utf8"), stagedSkillContent);
  assert.match(fs.readFileSync(activeIdentityFile, "utf8"), /保留已有的长期认知/);
  assert.match(fs.readFileSync(activeIdentityFile, "utf8"), /用户希望会议前先收到材料清单/);
  assert.equal(fs.existsSync(stagedIdentityFile), false);
  const report = fs.readFileSync(
    path.join(paths.activeIdentityDir, "Satellite-自动进化报告.md"),
    "utf8",
  );
  assert.match(report, /装载 meeting-prep/);
  assert.match(report, /用户希望会议前先收到材料清单/);
  assert.doesNotMatch(report, /历史窗口|运行输出|stderr|\/tmp\/|2026-07-12/);
  assert.equal(state.proposal.status, "applied");
  assert.equal(satelliteService.getProposal(userId).status, "applied");
  const durableRegistry = JSON.parse(
    fs.readFileSync(path.join(paths.durableRegistryDir, "registry.json"), "utf8"),
  );
  assert.equal(durableRegistry.skills["meeting-prep"]["1.0.0"].status, "active");
  assert.ok(durableRegistry.skills["meeting-prep"]["1.0.0"].activated_at);
  assert.match(
    durableRegistry.skills["meeting-prep"]["1.0.0"].package_path,
    new RegExp(paths.durableRegistryDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});

test("applyLatestProposal rejects a proposal Registry outside its staging root", async () => {
  const userId = "u_satellite_registry_escape";
  const { paths, proposal } = stageProposal(userId, { skillName: "registry-escape" });
  const external = path.join(TEST_ROOT, "external-proposal-registry");
  fs.cpSync(paths.proposalRegistryDir, external, { recursive: true });
  proposal.proposal_registry_dir = external;
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(state.status, "proposal_invalid");
  assert.equal(satelliteService.getProposal(userId).status, "pending_review");
  assert.equal(fs.existsSync(path.join(paths.activeSkillsDir, "registry-escape")), false);
});

test("apply merges proposal Registry into the durable Registry without dropping existing Skills", async () => {
  const userId = "u_satellite_registry_merge";
  const { paths } = stageProposal(userId, { skillName: "new-planner" });
  writeFile(path.join(paths.durableRegistryDir, "registry.json"), JSON.stringify({
    schema_version: 1,
    skills: {
      "existing-skill": {
        "1.0.0": {
          skill_name: "existing-skill",
          version: "1.0.0",
          status: "active",
          package_path: path.join(paths.durableRegistryDir, "packages", "existing-skill", "1.0.0"),
        },
      },
    },
    events: [{ event_type: "existing_event" }],
  }, null, 2));

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.match(state.status, /^applied/);
  const durable = JSON.parse(
    fs.readFileSync(path.join(paths.durableRegistryDir, "registry.json"), "utf8"),
  );
  assert.equal(durable.skills["existing-skill"]["1.0.0"].status, "active");
  assert.equal(durable.skills["new-planner"]["1.0.0"].status, "active");
  assert.ok(durable.events.some((event) => event.event_type === "existing_event"));
});

test("Registry sync failure restores active Skill and cognition files", async () => {
  const userId = "u_satellite_registry_failure_restore";
  const { paths } = stageProposal(userId, {
    skillName: "safe-skill",
    cognitionContent: "This proposal must not survive a Registry failure.",
  });
  const activeSkillFile = path.join(paths.activeSkillsDir, "safe-skill", "SKILL.md");
  const activeIdentityFile = path.join(paths.activeIdentityDir, "USER.md");
  const originalSkill = "---\nname: safe-skill\ndescription: original\n---\n";
  const originalIdentity = "# USER\n\n- Original cognition.\n";
  writeFile(activeSkillFile, originalSkill);
  writeFile(activeIdentityFile, originalIdentity);
  writeFile(path.join(paths.proposalRegistryDir, "registry.json"), "{broken-json");

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(state.status, "proposal_apply_failed");
  assert.equal(fs.readFileSync(activeSkillFile, "utf8"), originalSkill);
  assert.equal(fs.readFileSync(activeIdentityFile, "utf8"), originalIdentity);
  assert.equal(satelliteService.getProposal(userId).status, "pending_review");
});

test("a corrupt durable Registry is preserved and the proposal remains pending", async () => {
  const userId = "u_satellite_corrupt_durable";
  const { paths } = stageProposal(userId, { skillName: "safe-durable-skill" });
  fs.mkdirSync(paths.durableRegistryDir, { recursive: true });
  const registryFile = path.join(paths.durableRegistryDir, "registry.json");
  writeFile(registryFile, "{broken-json");

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(state.status, "proposal_apply_failed");
  assert.equal(fs.readFileSync(registryFile, "utf8"), "{broken-json");
  assert.equal(fs.existsSync(path.join(paths.activeSkillsDir, "safe-durable-skill")), false);
  assert.equal(satelliteService.getProposal(userId).status, "pending_review");
});

test("package digest mismatch is rejected before active files are changed", async () => {
  const userId = "u_satellite_digest_guard";
  const { paths } = stageProposal(userId, { skillName: "digest-guard" });
  const packageSkill = path.join(paths.proposalRegistryDir, "packages", "digest-guard", "1.0.0", "SKILL.md");
  fs.appendFileSync(packageSkill, "\nTampered after evaluation.\n", "utf8");
  const activeSkill = path.join(paths.activeSkillsDir, "digest-guard", "SKILL.md");
  writeFile(activeSkill, "original active skill\n");

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(state.status, "proposal_apply_failed");
  assert.equal(fs.readFileSync(activeSkill, "utf8"), "original active skill\n");
  assert.equal(satelliteService.getProposal(userId).status, "pending_review");
});

test("rejectLatestProposal preserves active files, marks the proposal rejected, and clears staged artifacts", async () => {
  const userId = "u_satellite_reject_test";
  const { paths } = stageProposal(userId, {
    skillName: "travel-checklist",
    skillDescription: "生成出行前检查清单",
    cognitionContent: "用户出行前偏好收到检查清单。",
  });
  const activeSkillFile = path.join(paths.activeSkillsDir, "existing-skill", "SKILL.md");
  const activeIdentityFile = path.join(paths.activeIdentityDir, "USER.md");
  const originalSkill = "---\nname: existing-skill\ndescription: keep me\n---\n";
  const originalIdentity = "# USER\n\n- 保留这条既有认知。\n";
  writeFile(activeSkillFile, originalSkill);
  writeFile(activeIdentityFile, originalIdentity);

  const state = await satelliteService.rejectLatestProposal({ userId });

  assert.equal(fs.readFileSync(activeSkillFile, "utf8"), originalSkill);
  assert.equal(fs.readFileSync(activeIdentityFile, "utf8"), originalIdentity);
  assert.equal(fs.existsSync(paths.proposalRoot), false);
  assert.equal(fs.existsSync(paths.proposalFile), true);
  assert.equal(JSON.parse(fs.readFileSync(paths.proposalFile, "utf8")).status, "rejected");
  assert.equal(state.proposal.status, "rejected");
  assert.equal(satelliteService.getProposal(userId).status, "rejected");
});

test("apply and reject decisions for one proposal are serialized", async () => {
  const userId = "u_satellite_decision_race";
  stageProposal(userId, {
    skillName: "focus-brief",
    cognitionContent: "用户希望先看到一页重点摘要。",
  });

  const applyPromise = satelliteService.applyLatestProposal({ userId });
  const concurrentReject = await satelliteService.rejectLatestProposal({ userId });
  const applied = await applyPromise;

  assert.equal(concurrentReject.status, "proposal_deciding");
  assert.equal(applied.proposal.status, "applied");
  assert.equal(satelliteService.getProposal(userId).status, "applied");
});

test("run consumes the structured lifecycle result and builds evaluation, shadow, and cognition changes", async () => {
  const userId = "u_satellite_structured_result";
  fs.writeFileSync(FAKE_PYTHON, `#!/usr/bin/env node
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
const resultFile = value("--result-file");
const registryDir = value("--registry-dir");
const skillsDir = value("--skills-dir");
if (!args.includes("--proposal-only")) process.exit(2);
const skillDir = path.join(registryDir, "packages", "structured-planner", "0.1.0");
fs.mkdirSync(path.join(skillDir, "tests"), { recursive: true });
fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\\nname: structured-planner\\ndescription: Structured planner\\n---\\n");
fs.writeFileSync(path.join(skillDir, "executor.py"), "def run(**kwargs):\\n    return {'success': True}\\n");
fs.writeFileSync(path.join(skillDir, "tests", "eval_cases.json"), "[]\\n");
fs.writeFileSync(path.join(skillDir, "tests", "test_executor.py"), "def test_executor():\\n    assert True\\n");
fs.writeFileSync(path.join(skillDir, "CHANGELOG.md"), "# Changelog\\n");
fs.writeFileSync(path.join(skillDir, "manifest.json"), JSON.stringify({
  name: "structured-planner", version: "0.1.0", entrypoint: "executor.py",
  description: "Structured planner", triggers: [], permissions: [], dependencies: [],
  inputs: {}, outputs: {}, generated_from_spec: { name: "structured-planner", version: "0.1.0" },
  generated_at: "2026-07-13T00:00:00Z", forge_adapter: "native",
}));
function files(root) {
  const result = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const item = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...files(item));
    else if (entry.isFile()) result.push(item);
  }
  return result.sort((a, b) => path.relative(root, a).split(path.sep).join("/").localeCompare(path.relative(root, b).split(path.sep).join("/")));
}
const hash = crypto.createHash("sha256");
for (const file of files(skillDir)) {
  hash.update(path.relative(skillDir, file).split(path.sep).join("/"));
  hash.update(Buffer.from([0])); hash.update(fs.readFileSync(file)); hash.update(Buffer.from([0]));
}
const digest = hash.digest("hex");
fs.mkdirSync(registryDir, { recursive: true });
fs.writeFileSync(path.join(registryDir, "registry.json"), JSON.stringify({
  schema_version: 1,
  skills: {
    "structured-planner": {
      "0.1.0": {
        skill_name: "structured-planner",
        version: "0.1.0",
        status: "shadow",
        package_path: skillDir,
        metadata: { digest },
      },
    },
  },
  events: [],
}));
fs.mkdirSync(path.dirname(resultFile), { recursive: true });
fs.writeFileSync(resultFile, JSON.stringify({
  schema_version: 1,
  run_id: "run-structured",
  terminal_state: "proposal_ready",
  stages: { shadow: { status: "succeeded" } },
  skill_spec: { name: "structured-planner", problem: "Builds a structured daily plan" },
  capability_decision: { decision: "PROPOSE_NEW_SKILL" },
  evaluation_summary: { score: { final_score: 0.93, allowed_for_shadow: true, failure_reasons: [] } },
  shadow_summary: { success: true, success_rate: 1, errors: [], cases: [] },
  cognition_proposal: { proposals: [{ target_document: "USER", proposed_text: "- Prefers structured plans.", confidence: 0.9 }] },
  registry_version: "0.1.0",
  artifacts: { skill_spec: path.join(path.dirname(resultFile), "skill_spec.json") },
  warnings: [], errors: [],
}));
`, "utf8");

  const state = await satelliteService.runNow({ force: true, reason: "structured_test", userId, mode: "proposal" });

  assert.equal(state.status, "proposal_ready");
  assert.equal(state.lifecycle_run_id, "run-structured");
  const proposal = satelliteService.getProposal(userId);
  assert.equal(proposal.lifecycle_terminal_status, "proposal_ready");
  const skill = proposal.changes.find((change) => change.kind === "skill");
  assert.equal(skill.name, "structured-planner");
  assert.equal(skill.evaluation.score, 0.93);
  assert.equal(skill.shadow.passed, true);
  assert.ok(proposal.changes.some((change) => change.kind === "cognition" && change.target === "USER.md"));
  assert.equal(fs.existsSync(path.join(userFixturePaths(userId).activeSkillsDir, "structured-planner")), false);
  assert.equal(fs.existsSync(path.join(proposal.staged_skills_dir, "structured-planner", "SKILL.md")), true);
  assert.equal(fs.existsSync(path.join(proposal.staged_identity_dir, "USER.md")), true);
  installNoChangesFake();
});

test("run rejects a missing lifecycle result even when the subprocess exits zero", async () => {
  const userId = "u_satellite_missing_result";
  fs.writeFileSync(FAKE_PYTHON, "#!/bin/sh\\nexit 0\\n", "utf8");
  const state = await satelliteService.runNow({ force: true, reason: "missing_result", userId, mode: "proposal" });
  assert.equal(state.status, "error");
  assert.match(state.last_message, /结构化生命周期结果/);
  assert.match(state.last_stderr, /invalid_satellite_lifecycle_result/);
  installNoChangesFake();
});

test("simultaneous observations remain isolated per user", async () => {
  const firstRun = satelliteService.runNow({
    force: true,
    reason: "concurrent_test",
    userId: "u_satellite_run_first",
    mode: "proposal",
  });
  const secondRun = satelliteService.runNow({
    force: true,
    reason: "concurrent_test",
    userId: "u_satellite_run_second",
    mode: "proposal",
  });

  const [first, second] = await Promise.all([firstRun, secondRun]);

  assert.equal(first.status, "no_changes");
  assert.equal(second.status, "no_changes");
  assert.equal(satelliteService.getStatus("u_satellite_run_first").running, false);
  assert.equal(satelliteService.getStatus("u_satellite_run_second").running, false);
});

test("unknown Satellite failures keep raw diagnostics out of the user message", async () => {
  fs.writeFileSync(
    FAKE_PYTHON,
    "#!/bin/sh\necho '2026-07-12 TRACE /private/runtime secret-debug-line' >&2\nexit 1\n",
    "utf8",
  );
  const state = await satelliteService.runNow({
    force: true,
    reason: "failure_copy_test",
    userId: "u_satellite_failure_copy",
    mode: "proposal",
  });

  assert.equal(state.status, "error");
  assert.match(state.last_message, /结构化生命周期结果|生命周期执行失败/);
  assert.doesNotMatch(state.last_message, /2026|private|secret-debug-line|TRACE/);
  assert.match(state.last_stderr, /secret-debug-line/);
  installNoChangesFake();
});




test("applyLatestProposal closes a duplicate cognition-only proposal as no changes", async () => {
  const userId = "u_satellite_duplicate_cognition";
  const { paths, proposal } = stageProposal(userId, {
    skillName: "duplicate-cognition-skill",
    cognitionContent: "User prefers concise answers.",
  });
  fs.rmSync(paths.stagedSkillsDir, { recursive: true, force: true });
  proposal.new_skills = [];
  proposal.staged_skills = [];
  proposal.changes = proposal.changes.filter((change) => change.kind === "cognition");
  writeFile(paths.proposalFile, JSON.stringify(proposal, null, 2));
  const activeIdentityFile = path.join(paths.activeIdentityDir, "USER.md");
  const existingIdentity = ["# USER", "", "- User prefers concise answers.", ""].join("\n");
  writeFile(activeIdentityFile, existingIdentity);

  const state = await satelliteService.applyLatestProposal({ userId });

  assert.equal(state.status, "no_changes");
  assert.equal(state.last_stderr, "");
  assert.equal(fs.readFileSync(activeIdentityFile, "utf8"), existingIdentity);
  assert.equal(satelliteService.getProposal(userId).status, "no_changes");
  assert.equal(satelliteService.getProposal(userId).has_changes, false);
  assert.deepEqual(satelliteService.getProposal(userId).changes, []);
});


test("no-action Satellite run does not create a summary report", async () => {
  const userId = "u_satellite_no_change_report";
  const state = await satelliteService.runNow({ force: true, reason: "report_test", userId, mode: "proposal" });

  assert.equal(state.status, "no_changes");
  const status = satelliteService.getStatus(userId);
  assert.equal(status.report, null);
});
