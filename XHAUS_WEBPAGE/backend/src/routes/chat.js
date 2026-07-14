const express = require("express");
const agentHarness = require("../services/agentHarness");
const identityService = require("../services/identityService");
const taskService = require("../services/taskService");
const { verifyToken } = require("../utils/token");
const { sendOk, sendError } = require("../utils/response");
const { modelCatalog } = require("../services/llm/modelRouter");

const router = express.Router();

router.get("/models", (req, res) => sendOk(res, modelCatalog()));

function extractAuth(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim() || req.body?.token || req.query?.token || "";
  const userId = req.body?.user_id || req.query?.user_id || req.headers["x-user-id"] || "";
  const sessionId = req.body?.session_id || req.query?.session_id || req.headers["x-session-id"] || "";
  return { token, userId, sessionId };
}

function requireAuth(req, res) {
  const { token, userId, sessionId } = extractAuth(req);
  if (!token) {
    sendError(res, 40101, "missing_token", 401);
    return null;
  }

  let payload = null;
  try {
    payload = verifyToken(token);
  } catch (err) {
    sendError(res, 40102, "invalid_token", 401);
    return null;
  }

  const authUserId = userId || payload.userId;
  const authSessionId = sessionId || payload.sessionId;
  if (payload.userId !== authUserId || payload.sessionId !== authSessionId) {
    sendError(res, 40103, "token_mismatch", 401);
    return null;
  }

  return { userId: authUserId, sessionId: authSessionId };
}

router.get("/agents", (req, res) => {
  return sendOk(res, agentHarness.listAgents(identityService.requestUserId(req)));
});

router.get("/agents/:agentId", (req, res) => {
  const agent = agentHarness.getAgent(req.params.agentId);
  if (!agent) {
    return sendError(res, 40403, "agent_not_found", 404);
  }
  return sendOk(res, agent);
});

router.post("/chat", async (req, res) => {
  const message = req.body && req.body.message;
  if (!message) {
    return sendError(res, 40001, "missing_message", 400);
  }

  const auth = requireAuth(req, res);
  if (!auth) {
    return null;
  }

  try {
    const run = await agentHarness.createChatRun({ req, auth, message });
    if (!run.ok) {
      const err = run.error;
      return sendError(res, err.code, err.message, err.status, err.data);
    }
    sendOk(res, run.response);
    run.start();
    return null;
  } catch (err) {
    console.error("agent_harness_start_failed", err);
    return sendError(res, 50001, "agent_harness_start_failed", 500);
  }
});

router.get("/chat/:taskId", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) {
    return null;
  }

  const { taskId } = req.params;
  const since = parseInt(req.query.since || "0", 10);
  const result = taskService.getTaskView(taskId, Number.isNaN(since) ? 0 : since);
  if (!result) {
    return sendError(res, 40402, "task_not_found", 404);
  }

  if (result.task.sessionId !== auth.sessionId) {
    return sendError(res, 40301, "task_forbidden", 403);
  }

  return sendOk(res, {
    task_id: taskId,
    status: result.task.status,
    seq: result.task.seq,
    deltas: result.deltas,
    error: result.task.error,
  });
});

router.get("/chat/:taskId/trace", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) {
    return null;
  }

  const { taskId } = req.params;
  const task = taskService.getTask(taskId);
  if (!task) {
    return sendError(res, 40402, "task_not_found", 404);
  }

  if (task.sessionId !== auth.sessionId) {
    return sendError(res, 40301, "task_forbidden", 403);
  }

  const trace = agentHarness.getRunTraceByTask(taskId);
  if (!trace) {
    return sendError(res, 40404, "trace_not_found", 404);
  }

  return sendOk(res, trace);
});

router.post("/chat/cancel", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) {
    return null;
  }

  const taskId = req.body && req.body.task_id;
  if (!taskId) {
    return sendError(res, 40002, "missing_task_id", 400);
  }

  const task = taskService.getTask(taskId);
  if (!task) {
    return sendError(res, 40402, "task_not_found", 404);
  }

  if (task.sessionId !== auth.sessionId) {
    return sendError(res, 40301, "task_forbidden", 403);
  }

  taskService.cancelTask(taskId);
  agentHarness.cancelRunByTask(taskId);
  return sendOk(res, null, "cancelled");
});

module.exports = router;
