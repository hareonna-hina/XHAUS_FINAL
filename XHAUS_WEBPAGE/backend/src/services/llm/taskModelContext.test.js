const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applyTaskModelContext,
  createTaskModelContext,
  taskModelSessionKey,
} = require("./taskModelContext");

test("task model context applies one explicit model to the primary run and internal stages", () => {
  const context = createTaskModelContext({
    selection: {
      id: "qwen3.7-max",
      displayName: "Qwen 3.7 Max",
      gatewayModelRef: "xhaus-qwen/qwen3.7-max",
    },
    runtimeAgentId: "emma",
    openclawSessionKey: "agent:emma:xhaus-session-a",
    taskId: "task-a",
  });

  assert.deepEqual(context, {
    publicModelId: "qwen3.7-max",
    displayName: "Qwen 3.7 Max",
    model: "openclaw/emma",
    providerModel: "xhaus-qwen/qwen3.7-max",
    runtimeAgentId: "emma",
    openclawSessionKey: "agent:emma:xhaus-session-a",
    taskId: "task-a",
  });

  const primary = applyTaskModelContext({
    metadata: { trace_id: "trace-a" },
  }, context);
  assert.equal(primary.model, "openclaw/emma");
  assert.equal(primary.providerModel, "xhaus-qwen/qwen3.7-max");
  assert.equal(primary.selectedModel, "qwen3.7-max");
  assert.equal(primary.metadata.agent, "emma");
  assert.equal(primary.metadata.session_key, "agent:emma:xhaus-session-a:task-task-a:primary");
  assert.equal(primary.metadata.task_model_id, "qwen3.7-max");

  const planner = applyTaskModelContext({}, context, { purpose: "fusion_planner" });
  assert.equal(planner.providerModel, primary.providerModel);
  assert.equal(planner.metadata.task_model_id, primary.metadata.task_model_id);
  assert.equal(planner.metadata.session_key, "agent:emma:xhaus-session-a:task-task-a:fusion-planner");
  assert.equal(taskModelSessionKey(context), primary.metadata.session_key);
  assert.equal(Object.isFrozen(context), true);
});

test("agent-default is still one task model context and does not create a provider override", () => {
  const context = createTaskModelContext({
    selection: null,
    runtimeAgentId: "main",
    openclawSessionKey: "agent:main:xhaus-session-b",
    taskId: "task-b",
  });
  const options = applyTaskModelContext({}, context, { purpose: "fusion_navigation_resolver" });

  assert.equal(context.publicModelId, "agent-default");
  assert.equal(options.model, "openclaw/main");
  assert.equal(options.providerModel, undefined);
  assert.equal(options.selectedModel, undefined);
  assert.equal(options.metadata.task_model_id, "agent-default");
  assert.equal(options.metadata.session_key, "agent:main:xhaus-session-b:task-task-b:fusion-navigation-resolver");
});

test("task model context preserves normalized OpenClaw agent ids with underscores", () => {
  const context = createTaskModelContext({
    runtimeAgentId: "custom_demo_butler",
    openclawSessionKey: "agent:custom_demo_butler:xhaus-session-c",
    taskId: "task-c",
  });
  const options = applyTaskModelContext({}, context);

  assert.equal(context.runtimeAgentId, "custom_demo_butler");
  assert.equal(context.model, "openclaw/custom_demo_butler");
  assert.equal(options.metadata.agent, "custom_demo_butler");
});

test("concurrent tasks never patch the same primary OpenClaw session", () => {
  const common = {
    runtimeAgentId: "main",
    openclawSessionKey: "agent:main:xhaus-shared-web-session",
  };
  const first = createTaskModelContext({ ...common, taskId: "task-one" });
  const second = createTaskModelContext({ ...common, taskId: "task-two" });

  assert.equal(taskModelSessionKey(first), "agent:main:xhaus-shared-web-session:task-task-one:primary");
  assert.equal(taskModelSessionKey(second), "agent:main:xhaus-shared-web-session:task-task-two:primary");
  assert.notEqual(taskModelSessionKey(first), taskModelSessionKey(second));
});
