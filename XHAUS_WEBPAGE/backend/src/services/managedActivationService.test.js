const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xhaus-managed-activation-"));
process.env.XHUAS_SERVER_RUNTIME_ROOT = runtimeRoot;

const identityService = require("./identityService");
const managedActivationService = require("./managedActivationService");
const {
  loadRunContext,
  loadSelfCognitionContext,
} = require("./agentHarness/contextManager");
const xhausToolRegistry = require("./xhausTools/registry");

const userId = "u_activation_test_12345678";

test.after(() => {
  fs.rmSync(runtimeRoot, { recursive: true, force: true });
});

test("managed items are enabled by default and disabled state persists", () => {
  assert.equal(managedActivationService.isEnabled(userId, "skill", "weather"), true);

  managedActivationService.setEnabled(userId, "skill", "weather", false);

  assert.equal(managedActivationService.isEnabled(userId, "skill", "weather"), false);
  assert.deepEqual(managedActivationService.disabledNames(userId, "skill"), ["weather"]);

  managedActivationService.setEnabled(userId, "skill", "weather", true);
  assert.equal(managedActivationService.isEnabled(userId, "skill", "weather"), true);
});

test("disabled memories are excluded from the assistant context without deleting them", () => {
  const memoryDir = identityService.userPath(userId, "self_cognition");
  const fileName = "测试偏好.md";
  const file = path.join(memoryDir, fileName);
  fs.writeFileSync(file, "# 测试偏好\n\n只喝热茶。\n", "utf8");

  assert.match(loadSelfCognitionContext(userId), /只喝热茶/);

  managedActivationService.setEnabled(userId, "memory", fileName, false);

  assert.doesNotMatch(loadSelfCognitionContext(userId), /只喝热茶/);
  assert.equal(fs.existsSync(file), true);
});

test("disabling a skill removes its workspace copy but keeps its source", () => {
  const source = identityService.userPath(userId, "skills", "weather");
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, "SKILL.md"), "# Weather\n", "utf8");

  const openClawRoot = path.join(runtimeRoot, "openclaw");
  const workspaceSkill = path.join(openClawRoot, "workspace", "skills", "weather");
  fs.mkdirSync(workspaceSkill, { recursive: true });
  fs.writeFileSync(path.join(workspaceSkill, "SKILL.md"), "# Weather copy\n", "utf8");

  const warnings = managedActivationService.removeSkillFromWorkspaces("weather", openClawRoot);

  assert.deepEqual(warnings, []);
  assert.equal(fs.existsSync(workspaceSkill), false);
  assert.equal(fs.existsSync(path.join(source, "SKILL.md")), true);
});

test("disabled built-in skills are skipped before backend tool execution", async () => {
  const result = await xhausToolRegistry.maybeExecute("北京今天天气怎么样？", {
    disabledSkills: ["weather"],
  });

  assert.equal(result, null);
});

test("the assistant run context forwards the current user's disabled skills", async () => {
  managedActivationService.setEnabled(userId, "skill", "weather", false);

  const context = await loadRunContext({
    message: "北京今天天气怎么样？",
    history: [],
    userId,
    sessionId: "session-activation-test",
    conversationId: "conversation-activation-test",
  });

  assert.equal(context.skillContext, null);
});

test("pruning one user's disabled skills leaves other user workspaces untouched", () => {
  const otherUserId = "u_other_user_87654321";
  const openClawRoot = path.join(runtimeRoot, "isolated-openclaw");
  const userSuffix = userId.replace(/^u_/, "").slice(0, 10);
  const otherSuffix = otherUserId.replace(/^u_/, "").slice(0, 10);
  const userSkill = path.join(openClawRoot, `workspace-main_${userSuffix}`, "skills", "weather");
  const otherSkill = path.join(openClawRoot, `workspace-main_${otherSuffix}`, "skills", "weather");
  for (const dir of [userSkill, otherSkill]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), "# Weather\n", "utf8");
  }
  managedActivationService.setEnabled(userId, "skill", "weather", false);

  const warnings = managedActivationService.pruneDisabledSkills(userId, openClawRoot);

  assert.deepEqual(warnings, []);
  assert.equal(fs.existsSync(userSkill), false);
  assert.equal(fs.existsSync(otherSkill), true);
});

test("corrupt activation state never silently re-enables managed items", () => {
  const corruptUserId = "u_corrupt_state_12345678";
  const stateFile = identityService.userPath(corruptUserId, "managed-activation.json");
  fs.writeFileSync(stateFile, "{not-json", "utf8");

  assert.throws(
    () => managedActivationService.disabledNames(corruptUserId, "skill"),
    /managed_activation_state_invalid/,
  );
});
