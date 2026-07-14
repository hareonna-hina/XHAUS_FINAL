const { EventEmitter } = require("events");

const TRACE_TTL_MS = 60 * 60 * 1000;
const MAX_EVENTS_PER_TRACE = 500;

const emitter = new EventEmitter();
const traces = new Map();
const taskToTrace = new Map();

function nowIso() {
  return new Date().toISOString();
}

function nowMs() {
  return Date.now();
}

function trimEvents(trace) {
  if (trace.events.length > MAX_EVENTS_PER_TRACE) {
    trace.events.splice(0, trace.events.length - MAX_EVENTS_PER_TRACE);
  }
}

function ensureTrace(traceId, seed = {}) {
  const id = String(traceId || "").trim();
  if (!id) {
    return null;
  }
  let trace = traces.get(id);
  if (trace) {
    return trace;
  }
  const createdAt = nowIso();
  trace = {
    state: Object.assign(
      {
        trace_id: id,
        task_id: seed.task_id || "",
        user_id: seed.user_id || "",
        session_id: seed.session_id || "",
        conversation_id: seed.conversation_id || "",
        runtime_agent_id: seed.runtime_agent_id || "",
        persona_id: seed.persona_id || "",
        status: "created",
        phase: "created",
        created_at: createdAt,
        updated_at: createdAt,
        started_at: null,
        ended_at: null,
        error: null,
        counters: {
          assistant_delta_events: 0,
          assistant_delta_chars: 0,
        },
      },
      seed,
      {
        trace_id: id,
      },
    ),
    events: [],
    expiresAt: nowMs() + TRACE_TTL_MS,
    seq: 0,
  };
  traces.set(id, trace);
  if (trace.state.task_id) {
    taskToTrace.set(trace.state.task_id, id);
  }
  return trace;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function registerRun(seed) {
  const trace = ensureTrace(seed.trace_id, seed);
  if (!trace) {
    return null;
  }
  emitRunEvent(seed.trace_id, {
    type: "run.created",
    phase: "created",
    status: "running",
    message: "Run created",
    data: {
      task_id: seed.task_id,
      session_id: seed.session_id,
      conversation_id: seed.conversation_id,
      runtime_agent_id: seed.runtime_agent_id,
      persona_id: seed.persona_id,
    },
  });
  return clone(trace.state);
}

function emitRunEvent(traceId, event = {}) {
  const trace = ensureTrace(traceId, {
    task_id: event.task_id || "",
  });
  if (!trace) {
    return null;
  }

  const timestamp = nowIso();
  trace.seq += 1;
  trace.expiresAt = nowMs() + TRACE_TTL_MS;
  const normalized = {
    seq: trace.seq,
    trace_id: trace.state.trace_id,
    task_id: event.task_id || trace.state.task_id || "",
    timestamp,
    type: event.type || "run.event",
    phase: event.phase || trace.state.phase,
    status: event.status || trace.state.status,
    level: event.level || "info",
    message: event.message || "",
    data: event.data || {},
  };

  if (normalized.task_id && !trace.state.task_id) {
    trace.state.task_id = normalized.task_id;
    taskToTrace.set(normalized.task_id, trace.state.trace_id);
  }
  if (event.phase) {
    trace.state.phase = event.phase;
  }
  if (event.status) {
    trace.state.status = event.status;
  }
  if (event.error) {
    trace.state.error = event.error;
  }
  if (event.started_at) {
    trace.state.started_at = event.started_at;
  }
  if (event.ended_at) {
    trace.state.ended_at = event.ended_at;
  }
  trace.state.updated_at = timestamp;
  trace.events.push(normalized);
  trimEvents(trace);
  emitter.emit("run.event", clone(normalized));
  return clone(normalized);
}

function incrementCounter(traceId, counters = {}) {
  const trace = ensureTrace(traceId);
  if (!trace) {
    return null;
  }
  for (const [key, value] of Object.entries(counters)) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) {
      continue;
    }
    trace.state.counters[key] = (trace.state.counters[key] || 0) + amount;
  }
  trace.state.updated_at = nowIso();
  trace.expiresAt = nowMs() + TRACE_TTL_MS;
  return clone(trace.state.counters);
}

function completeRun(traceId, data = {}) {
  return emitRunEvent(traceId, {
    type: "run.completed",
    phase: "completed",
    status: "done",
    message: "Run completed",
    ended_at: nowIso(),
    data,
  });
}

function failRun(traceId, error, data = {}) {
  const message = error && error.message ? error.message : String(error || "unknown_error");
  return emitRunEvent(traceId, {
    type: "run.failed",
    phase: "failed",
    status: "error",
    level: "error",
    message,
    error: message,
    ended_at: nowIso(),
    data,
  });
}

function cancelRunByTask(taskId) {
  const traceId = taskToTrace.get(taskId);
  if (!traceId) {
    return null;
  }
  return emitRunEvent(traceId, {
    type: "run.cancelled",
    phase: "cancelled",
    status: "cancelled",
    message: "Run cancelled",
    ended_at: nowIso(),
    task_id: taskId,
  });
}

function getRunTrace(traceId) {
  const trace = traces.get(traceId);
  if (!trace) {
    return null;
  }
  return clone({
    state: trace.state,
    events: trace.events,
  });
}

function getRunTraceByTask(taskId) {
  const traceId = taskToTrace.get(taskId);
  if (!traceId) {
    return null;
  }
  return getRunTrace(traceId);
}

function subscribe(listener) {
  emitter.on("run.event", listener);
  return () => emitter.off("run.event", listener);
}

function cleanupExpired() {
  const now = nowMs();
  for (const [traceId, trace] of traces.entries()) {
    if (trace.expiresAt > now) {
      continue;
    }
    if (trace.state.task_id) {
      taskToTrace.delete(trace.state.task_id);
    }
    traces.delete(traceId);
  }
}

const timer = setInterval(cleanupExpired, 30 * 60 * 1000);
if (typeof timer.unref === "function") {
  timer.unref();
}

module.exports = {
  cancelRunByTask,
  completeRun,
  emitRunEvent,
  failRun,
  getRunTrace,
  getRunTraceByTask,
  incrementCounter,
  registerRun,
  subscribe,
};
