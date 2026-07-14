const crypto = require("crypto");
const { spawn } = require("child_process");

const MAX_LOG_CHARS = 100000;
const MAX_RETAINED_TASKS = 100;
const LIVE_EVENT_PREFIX = "__MOBILEGYM_LIVE__";
const MAX_LIVE_EVENTS = 96;
const MAX_LIVE_BYTES = 12 * 1024 * 1024;
const MAX_LIVE_IMAGE_CHARS = 2 * 1024 * 1024;
const LIVE_EVENT_TYPES = new Set(["task", "step", "frame", "done", "error"]);
const tasks = new Map();

class MobileGymRunnerError extends Error {
  constructor(code, message, status, data = null) {
    super(message);
    this.name = "MobileGymRunnerError";
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

function envValue(env, name, fallback = "") {
  return String((env && env[name]) || fallback).trim();
}

function parseMaxSteps(value, fallback = 40) {
  const parsed = Number.parseInt(String(value == null ? "" : value), 10);
  const result = Number.isFinite(parsed) ? parsed : fallback;
  if (result < 1 || result > 200) {
    throw new Error("invalid_gui_max_steps");
  }
  return result;
}

function parseLoopDetect(value, fallback = 3) {
  const parsed = Number.parseInt(String(value == null ? "" : value), 10);
  const result = Number.isFinite(parsed) ? parsed : fallback;
  if (result < 2 || result > 20) {
    throw new Error("invalid_gui_loop_detect");
  }
  return result;
}

function buildMobileGymCommand({ instruction, model, maxSteps, env = process.env }) {
  const normalizedInstruction = String(instruction || "").trim();
  if (!normalizedInstruction) throw new Error("missing_gui_instruction");
  if (normalizedInstruction.length > 8000) throw new Error("gui_instruction_too_long");
  if (!model || !model.agent || !model.baseUrl || !model.apiModel || !model.apiKey) {
    throw new Error("invalid_gui_model_selection");
  }

  const executable = envValue(env, "MOBILEGYM_PYTHON", "python3");
  const cwd = envValue(env, "MOBILEGYM_ROOT", "/home/ubuntu/mobilegym");
  const envUrl = envValue(env, "MOBILEGYM_ENV_URL", "http://127.0.0.1:3002").replace(/\/+$/, "");
  const steps = parseMaxSteps(maxSteps, parseMaxSteps(envValue(env, "MOBILEGYM_MAX_STEPS", "40")));
  const loopDetect = parseLoopDetect(envValue(env, "MOBILEGYM_LOOP_DETECT", "3"));
  const args = [
    "-m", "bench_env.run",
    "--exec", normalizedInstruction,
    "--env-url", envUrl,
    "--agent", model.agent,
    "--model-base-url", model.baseUrl,
    "--model-name", model.apiModel,
    "--max-steps", String(steps),
    "--loop-detect", String(loopDetect),
    "--live-events",
  ];
  if (envValue(env, "MOBILEGYM_HEADLESS", "1") !== "0") args.push("--headless");
  return {
    executable,
    args,
    cwd,
    env: {
      MOBILEGYM_MODEL_API_KEY: model.apiKey,
    },
  };
}

function appendLog(task, field, chunk) {
  task[field] = `${task[field]}${String(chunk || "")}`.slice(-MAX_LOG_CHARS);
  task.updatedAt = new Date().toISOString();
}

function text(value, maxLength = 4000) {
  return String(value || "").slice(0, maxLength);
}

function safeObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

function sanitizeLiveEvent(value) {
  const source = safeObject(value);
  const type = String(source.type || "");
  if (!LIVE_EVENT_TYPES.has(type)) return null;

  const event = { type };
  if (source.status) event.status = text(source.status, 40);
  if (source.instruction) event.instruction = text(source.instruction, 8000);
  if (Number.isFinite(Number(source.step))) event.step = Number(source.step);
  if (Number.isFinite(Number(source.steps))) event.steps = Number(source.steps);
  if (source.phase) event.phase = text(source.phase, 40);
  if (source.action_type) event.action_type = text(source.action_type, 40).toUpperCase();
  if (source.action_data && typeof source.action_data === "object") event.action_data = source.action_data;
  if (source.route && typeof source.route === "object") event.route = source.route;
  if (source.thought) event.thought = text(source.thought);
  if (source.explain) event.explain = text(source.explain);
  if (source.summary) event.summary = text(source.summary);
  if (source.message) event.message = text(source.message);
  if (source.stop_reason) event.stop_reason = text(source.stop_reason, 100);
  if (typeof source.finished === "boolean") event.finished = source.finished;
  if (typeof source.truncated === "boolean") event.truncated = source.truncated;
  if (typeof source.image === "string" && source.image.length <= MAX_LIVE_IMAGE_CHARS && /^data:image\/(?:jpeg|png);base64,/.test(source.image)) {
    event.image = source.image;
  }
  return event;
}

function pruneLiveEvents(task) {
  while (task.liveEvents.length > MAX_LIVE_EVENTS || task.liveBytes > MAX_LIVE_BYTES) {
    const removed = task.liveEvents.shift();
    task.liveBytes -= removed.bytes;
  }
}

function publishLiveEvent(task, value) {
  const data = sanitizeLiveEvent(value);
  if (!data) return null;
  const event = {
    id: ++task.liveSeq,
    type: data.type,
    data,
    createdAt: new Date().toISOString(),
  };
  event.bytes = Buffer.byteLength(JSON.stringify(event.data), "utf8");
  task.liveEvents.push(event);
  task.liveBytes += event.bytes;
  if (event.type === "done" || event.type === "error") task.liveTerminal = true;
  pruneLiveEvents(task);
  for (const subscriber of task.liveSubscribers) {
    try {
      subscriber(event);
    } catch (err) {
      task.liveSubscribers.delete(subscriber);
    }
  }
  return event;
}

function consumeStdoutLine(task, line) {
  if (!line.startsWith(LIVE_EVENT_PREFIX)) {
    appendLog(task, "stdout", `${line}\n`);
    return;
  }
  try {
    publishLiveEvent(task, JSON.parse(line.slice(LIVE_EVENT_PREFIX.length)));
  } catch (err) {
    appendLog(task, "stderr", `invalid_mobilegym_live_event: ${err.message}\n`);
  }
}

function consumeStdoutChunk(task, chunk) {
  const combined = `${task.stdoutBuffer}${String(chunk || "")}`;
  const lines = combined.split(/\r?\n/);
  task.stdoutBuffer = lines.pop() || "";
  for (const line of lines) consumeStdoutLine(task, line);
}

function flushStdoutBuffer(task) {
  if (!task.stdoutBuffer) return;
  consumeStdoutLine(task, task.stdoutBuffer);
  task.stdoutBuffer = "";
}

function buildLiveDemoUrl(task, env = process.env) {
  const configured = envValue(env, "MOBILEGYM_LIVE_DEMO_URL", "");
  if (!configured) return "";
  try {
    const url = new URL(configured);
    if (!/^https?:$/.test(url.protocol)) return "";
    url.searchParams.set("task_id", task.taskId);
    url.searchParams.set("monitor_token", task.monitorToken);
    const apiBase = envValue(env, "MOBILEGYM_LIVE_API_BASE", "");
    if (apiBase) url.searchParams.set("api_base", apiBase.replace(/\/+$/, ""));
    return url.toString();
  } catch {
    return "";
  }
}

function timingSafeTokenEqual(actual, expected) {
  const a = Buffer.from(String(actual || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function verifyMobileGymMonitorToken(taskId, token) {
  const task = getMobileGymTask(taskId);
  return Boolean(task && timingSafeTokenEqual(token, task.monitorToken));
}

function subscribeMobileGymTask(taskId, { since = 0, subscriber }) {
  const task = getMobileGymTask(taskId);
  if (!task || typeof subscriber !== "function") return null;
  const parsedSince = Number.parseInt(String(since || 0), 10) || 0;
  for (const event of task.liveEvents) {
    if (event.id > parsedSince) subscriber(event);
  }
  task.liveSubscribers.add(subscriber);
  return () => task.liveSubscribers.delete(subscriber);
}

function pruneTasks() {
  if (tasks.size <= MAX_RETAINED_TASKS) return;
  const removable = [...tasks.values()]
    .filter((task) => !["queued", "running"].includes(task.status))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  while (tasks.size > MAX_RETAINED_TASKS && removable.length) {
    const task = removable.shift();
    task.liveSubscribers.clear();
    tasks.delete(task.taskId);
  }
}

function publicTask(task) {
  if (!task) return null;
  return {
    task_id: task.taskId,
    status: task.status,
    instruction: task.instruction,
    model_id: task.modelId,
    model_name: task.modelName,
    agent: task.agent,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
    started_at: task.startedAt,
    ended_at: task.endedAt,
    exit_code: task.exitCode,
    stdout: task.stdout,
    stderr: task.stderr,
    error: task.error,
    live_demo_url: buildLiveDemoUrl(task, task.env),
    live_event_id: task.liveSeq,
  };
}

function startMobileGymTask({ instruction, model, userId, sessionId, maxSteps, env = process.env, spawnImpl = spawn }) {
  const command = buildMobileGymCommand({ instruction, model, maxSteps, env });
  const activeTask = [...tasks.values()].find((candidate) =>
    candidate.sessionId === sessionId && ["queued", "running"].includes(candidate.status));
  if (activeTask) {
    throw new MobileGymRunnerError(40931, "gui_task_already_running", 409, {
      task_id: activeTask.taskId,
    });
  }
  const now = new Date().toISOString();
  const task = {
    taskId: `gui_${crypto.randomUUID()}`,
    monitorToken: crypto.randomBytes(32).toString("base64url"),
    userId,
    sessionId,
    instruction: String(instruction).trim(),
    modelId: model.id,
    modelName: model.apiModel,
    agent: model.agent,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    startedAt: "",
    endedAt: "",
    exitCode: null,
    stdout: "",
    stderr: "",
    stdoutBuffer: "",
    error: "",
    child: null,
    env,
    liveSeq: 0,
    liveBytes: 0,
    liveEvents: [],
    liveSubscribers: new Set(),
    liveTerminal: false,
  };
  tasks.set(task.taskId, task);
  publishLiveEvent(task, { type: "task", status: "queued", instruction: task.instruction });
  pruneTasks();

  try {
    const child = spawnImpl(command.executable, command.args, {
      cwd: command.cwd,
      env: Object.assign({}, process.env, command.env),
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    task.child = child;
    task.status = "running";
    task.startedAt = new Date().toISOString();
    task.updatedAt = task.startedAt;
    publishLiveEvent(task, { type: "task", status: "running", instruction: task.instruction });
    if (child.stdout) child.stdout.on("data", (chunk) => consumeStdoutChunk(task, chunk));
    if (child.stderr) child.stderr.on("data", (chunk) => appendLog(task, "stderr", chunk));
    child.on("error", (err) => {
      flushStdoutBuffer(task);
      task.status = "failed";
      task.error = err && err.message ? err.message : "mobilegym_spawn_failed";
      task.endedAt = new Date().toISOString();
      task.updatedAt = task.endedAt;
      task.child = null;
      if (!task.liveTerminal) publishLiveEvent(task, { type: "error", status: "failed", message: task.error });
    });
    child.on("close", (code, signal) => {
      flushStdoutBuffer(task);
      if (task.status === "cancelled") return;
      task.exitCode = Number.isInteger(code) ? code : null;
      task.status = code === 0 ? "completed" : "failed";
      if (code !== 0 && !task.error) task.error = signal ? `terminated_by_${signal}` : `mobilegym_exit_${code}`;
      task.endedAt = new Date().toISOString();
      task.updatedAt = task.endedAt;
      task.child = null;
      if (!task.liveTerminal) {
        publishLiveEvent(task, code === 0
          ? { type: "done", status: "completed" }
          : { type: "error", status: "failed", message: task.error });
      }
    });
  } catch (err) {
    task.status = "failed";
    task.error = err && err.message ? err.message : "mobilegym_spawn_failed";
    task.endedAt = new Date().toISOString();
    task.updatedAt = task.endedAt;
    publishLiveEvent(task, { type: "error", status: "failed", message: task.error });
  }

  return publicTask(task);
}

function getMobileGymTask(taskId) {
  return tasks.get(String(taskId || "")) || null;
}

function cancelMobileGymTask(taskId) {
  const task = getMobileGymTask(taskId);
  if (!task) return null;
  if (["queued", "running"].includes(task.status)) {
    task.status = "cancelled";
    task.endedAt = new Date().toISOString();
    task.updatedAt = task.endedAt;
    if (task.child) task.child.kill("SIGTERM");
    task.child = null;
    if (!task.liveTerminal) publishLiveEvent(task, { type: "done", status: "cancelled", stop_reason: "cancelled" });
  }
  return publicTask(task);
}

module.exports = {
  LIVE_EVENT_PREFIX,
  MobileGymRunnerError,
  buildMobileGymCommand,
  cancelMobileGymTask,
  consumeStdoutChunk,
  getMobileGymTask,
  publicTask,
  publishLiveEvent,
  startMobileGymTask,
  subscribeMobileGymTask,
  verifyMobileGymMonitorToken,
};
