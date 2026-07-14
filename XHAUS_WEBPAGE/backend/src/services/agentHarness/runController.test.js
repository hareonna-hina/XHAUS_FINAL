const assert = require("node:assert/strict");
const test = require("node:test");

const contextManager = require("./contextManager");
const fusionOrchestrator = require("../fusionOrchestratorService");
const historyArchive = require("../historyArchiveService");
const openclawClient = require("../openclawClient");
const satelliteService = require("../satelliteService");
const sessionService = require("../sessionService");
const taskService = require("../taskService");

test("/api chat run applies one task model context to Fusion and the primary OpenClaw call", async () => {
  const envKeys = [
    "DEEPSEEK_API_KEY",
    "DEEPSEEK_BASE_URL",
    "DEEPSEEK_V4_FLASH_MODEL_ID",
    "DEEPSEEK_V4_FLASH_ENABLED",
  ];
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originals = {
    loadRunContext: contextManager.loadRunContext,
    buildFusionPatch: fusionOrchestrator.buildFusionPatch,
    appendConversation: historyArchive.appendConversation,
    chatCompletions: openclawClient.chatCompletions,
    maybeRun: satelliteService.maybeRun,
    getSession: sessionService.getSession,
    updateAgent: sessionService.updateAgent,
    updateConversation: sessionService.updateConversation,
    updatePersona: sessionService.updatePersona,
    appendMessages: sessionService.appendMessages,
    createTask: taskService.createTask,
    attachController: taskService.attachController,
    appendEvent: taskService.appendEvent,
    appendDelta: taskService.appendDelta,
    finishTask: taskService.finishTask,
    failTask: taskService.failTask,
  };

  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_BASE_URL = "https://provider.invalid/v1";
  process.env.DEEPSEEK_V4_FLASH_MODEL_ID = "deepseek-v4-flash";
  process.env.DEEPSEEK_V4_FLASH_ENABLED = "1";

  let fusionInput = null;
  let primaryOptions = null;
  let resolveFinished;
  let rejectFinished;
  const finished = new Promise((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });

  contextManager.loadRunContext = async () => ({
    fusionContext: "",
    fusionActive: null,
    skillContext: null,
    memoryContext: "",
  });
  fusionOrchestrator.buildFusionPatch = async (input) => {
    fusionInput = input;
    return null;
  };
  historyArchive.appendConversation = () => {};
  satelliteService.maybeRun = () => {};
  sessionService.getSession = async () => ({
    userId: "u_task_model",
    conversationId: "conv_task_model",
    messages: [],
    agent: "main",
  });
  sessionService.updateAgent = async () => {};
  sessionService.updateConversation = async () => {};
  sessionService.updatePersona = async () => {};
  sessionService.appendMessages = async () => {};
  taskService.createTask = () => ({ taskId: "task-main-model", status: "running" });
  taskService.attachController = () => {};
  taskService.appendEvent = () => {};
  taskService.appendDelta = () => {};
  taskService.finishTask = () => resolveFinished();
  taskService.failTask = (taskId, error) => rejectFinished(new Error(String(error || taskId)));
  openclawClient.chatCompletions = async (options) => {
    primaryOptions = options;
    options.onDelta("MODEL_OK");
    options.onDone();
    return null;
  };

  const controllerPath = require.resolve("./runController");
  delete require.cache[controllerPath];
  const runController = require("./runController");

  try {
    const run = await runController.createChatRun({
      req: {
        body: {
          agent: "main",
          conversation_id: "conv_task_model",
          model: "deepseek-v4-flash",
        },
      },
      auth: { userId: "u_task_model", sessionId: "s_task_model" },
      message: "只回复 MODEL_OK",
    });

    assert.equal(run.ok, true);
    assert.equal(run.response.model, "deepseek-v4-flash");
    run.start();
    let timeoutId;
    await Promise.race([
      finished,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("chat_run_timeout")), 1000);
      }),
    ]);
    clearTimeout(timeoutId);

    assert.ok(fusionInput?.taskModelContext);
    assert.equal(fusionInput.taskModelContext.publicModelId, "deepseek-v4-flash");
    assert.equal(fusionInput.taskModelContext.providerModel, "xhaus-deepseek/deepseek-v4-flash");
    assert.equal(Object.isFrozen(fusionInput.taskModelContext), true);

    assert.ok(primaryOptions);
    assert.equal(primaryOptions.model, `openclaw/${run.response.runtime_agent}`);
    assert.equal(primaryOptions.providerModel, "xhaus-deepseek/deepseek-v4-flash");
    assert.equal(primaryOptions.selectedModel, "deepseek-v4-flash");
    assert.equal(primaryOptions.metadata.task_model_id, "deepseek-v4-flash");
    assert.equal(
      primaryOptions.metadata.session_key,
      `agent:${run.response.runtime_agent}:xhaus-s_task_model:task-task-main-model:primary`,
    );
  } finally {
    contextManager.loadRunContext = originals.loadRunContext;
    fusionOrchestrator.buildFusionPatch = originals.buildFusionPatch;
    historyArchive.appendConversation = originals.appendConversation;
    openclawClient.chatCompletions = originals.chatCompletions;
    satelliteService.maybeRun = originals.maybeRun;
    sessionService.getSession = originals.getSession;
    sessionService.updateAgent = originals.updateAgent;
    sessionService.updateConversation = originals.updateConversation;
    sessionService.updatePersona = originals.updatePersona;
    sessionService.appendMessages = originals.appendMessages;
    taskService.createTask = originals.createTask;
    taskService.attachController = originals.attachController;
    taskService.appendEvent = originals.appendEvent;
    taskService.appendDelta = originals.appendDelta;
    taskService.finishTask = originals.finishTask;
    taskService.failTask = originals.failTask;
    delete require.cache[controllerPath];
    for (const key of envKeys) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  }
});
