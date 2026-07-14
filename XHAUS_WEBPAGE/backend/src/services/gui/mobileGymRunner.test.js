const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const test = require("node:test");

const { resolveGuiModel } = require("./guiModelRegistry");
const {
  MobileGymRunnerError,
  buildMobileGymCommand,
  LIVE_EVENT_PREFIX,
  cancelMobileGymTask,
  consumeStdoutChunk,
  getMobileGymTask,
  startMobileGymTask,
  subscribeMobileGymTask,
  verifyMobileGymMonitorToken,
} = require("./mobileGymRunner");

test("MobileGym command uses the selected GUI model adapter and credentials", () => {
  const command = buildMobileGymCommand({
    instruction: "打开微信并给妈妈发送消息",
    model: {
      agent: "autoglm",
      apiKey: "test-secret",
      apiModel: "autoglm-phone",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    },
    env: {
      MOBILEGYM_ROOT: "/srv/mobilegym",
      MOBILEGYM_PYTHON: "/srv/mobilegym/.venv/bin/python",
      MOBILEGYM_ENV_URL: "http://127.0.0.1:3002",
      MOBILEGYM_MAX_STEPS: "30",
    },
  });

  assert.equal(command.executable, "/srv/mobilegym/.venv/bin/python");
  assert.equal(command.cwd, "/srv/mobilegym");
  assert.deepEqual(command.args, [
    "-m", "bench_env.run",
    "--exec", "打开微信并给妈妈发送消息",
    "--env-url", "http://127.0.0.1:3002",
    "--agent", "autoglm",
    "--model-base-url", "https://open.bigmodel.cn/api/paas/v4",
    "--model-name", "autoglm-phone",
    "--max-steps", "30",
    "--loop-detect", "3",
    "--live-events",
    "--headless",
  ]);
  assert.equal(command.env.MOBILEGYM_MODEL_API_KEY, "test-secret");
  assert.doesNotMatch(command.args.join(" "), /test-secret/);
});

test("MobileGym command forwards shared provider routing with credentials only in env", () => {
  const cases = [
    {
      id: "gpt-5.6-sol",
      env: { PINGCODES_API_KEY: "ping-secret" },
      expectedKey: "ping-secret",
      expectedModel: "gpt-5.6-sol",
      expectedBaseUrl: "https://api.pingcodes.cc/v1",
    },
    {
      id: "gemini-2.5-flash",
      env: { CLIPROXY_API_KEY: "proxy-secret" },
      expectedKey: "proxy-secret",
      expectedModel: "gemini-2.5-flash",
      expectedBaseUrl: "http://127.0.0.1:18317/v1",
    },
  ];
  for (const item of cases) {
    const model = resolveGuiModel(item.id, { env: item.env });
    const command = buildMobileGymCommand({ instruction: "检查当前页面", model, env: {} });
    assert.equal(command.args[command.args.indexOf("--agent") + 1], "generic");
    assert.equal(command.args[command.args.indexOf("--model-base-url") + 1], item.expectedBaseUrl);
    assert.equal(command.args[command.args.indexOf("--model-name") + 1], item.expectedModel);
    assert.equal(command.args[command.args.indexOf("--loop-detect") + 1], "3");
    assert.equal(command.env.MOBILEGYM_MODEL_API_KEY, item.expectedKey);
    assert.doesNotMatch(command.args.join(" "), new RegExp(item.expectedKey));
  }
});

test("MobileGym command accepts a per-task step limit but rejects invalid instructions", () => {
  const model = {
    agent: "generic",
    apiKey: "key",
    apiModel: "qwen3.7-plus",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  };
  const command = buildMobileGymCommand({ instruction: "打开支付宝", model, maxSteps: 12, env: {} });
  assert.equal(command.args[command.args.indexOf("--max-steps") + 1], "12");
  assert.throws(() => buildMobileGymCommand({ instruction: " ", model, env: {} }), /missing_gui_instruction/);
  assert.throws(() => buildMobileGymCommand({ instruction: "x", model, maxSteps: 0, env: {} }), /invalid_gui_max_steps/);
});

test("a Web session cannot start a second GUI task while its first task is running", () => {
  const model = {
    id: "qwen3.7-plus",
    agent: "generic",
    apiKey: "key",
    apiModel: "qwen3.7-plus",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  };
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    return child;
  };
  const first = startMobileGymTask({
    instruction: "打开微信",
    model,
    userId: "user-concurrency",
    sessionId: "session-concurrency",
    env: {},
    spawnImpl,
  });
  assert.throws(
    () => startMobileGymTask({
      instruction: "打开支付宝",
      model,
      userId: "user-concurrency",
      sessionId: "session-concurrency",
      env: {},
      spawnImpl,
    }),
    (err) => err instanceof MobileGymRunnerError && err.message === "gui_task_already_running" && err.status === 409,
  );
  cancelMobileGymTask(first.task_id);
});

test("live stdout events survive chunk boundaries and ordinary logs stay visible", () => {
  const model = {
    id: "qwen3.7-plus-live",
    agent: "generic",
    apiKey: "key",
    apiModel: "qwen3.7-plus",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  };
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    return child;
  };
  const started = startMobileGymTask({
    instruction: "打开微信",
    model,
    userId: "user-live",
    sessionId: "session-live",
    env: {
      MOBILEGYM_LIVE_DEMO_URL: "http://example.test:3002/web/index.html",
      MOBILEGYM_LIVE_API_BASE: "http://example.test:3000",
    },
    spawnImpl,
  });
  const task = getMobileGymTask(started.task_id);
  const events = [];
  const unsubscribe = subscribeMobileGymTask(task.taskId, {
    since: task.liveSeq,
    subscriber: (event) => events.push(event),
  });
  const payload = `${LIVE_EVENT_PREFIX}{"type":"step","step":1,"action_type":"CLICK","action_data":{"point":[500,500]}}\n`;
  consumeStdoutChunk(task, `normal log\n${payload.slice(0, 20)}`);
  consumeStdoutChunk(task, payload.slice(20));

  assert.equal(events.length, 1);
  assert.equal(events[0].data.action_type, "CLICK");
  assert.match(task.stdout, /normal log/);
  assert.doesNotMatch(task.stdout, /MOBILEGYM_LIVE/);
  assert.equal(verifyMobileGymMonitorToken(task.taskId, task.monitorToken), true);
  assert.equal(verifyMobileGymMonitorToken(task.taskId, "wrong"), false);
  assert.match(started.live_demo_url, /task_id=/);
  assert.match(started.live_demo_url, /monitor_token=/);
  assert.doesNotMatch(started.live_demo_url, /key/);
  unsubscribe();
  cancelMobileGymTask(task.taskId);
});
