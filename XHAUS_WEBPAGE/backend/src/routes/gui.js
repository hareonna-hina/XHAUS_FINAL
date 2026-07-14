const express = require("express");
const { verifyToken } = require("../utils/token");
const { sendError, sendOk } = require("../utils/response");
const {
  MobileGymRunnerError,
  GuiModelError,
  listPublicGuiModels,
  resolveGuiModel,
} = require("../services/gui/guiModelRegistry");
const {
  cancelMobileGymTask,
  getMobileGymTask,
  publicTask,
  startMobileGymTask,
  subscribeMobileGymTask,
  verifyMobileGymMonitorToken,
} = require("../services/gui/mobileGymRunner");

const router = express.Router();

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
  let payload;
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

function ownedTask(req, res, auth) {
  const task = getMobileGymTask(req.params.taskId);
  if (!task) {
    sendError(res, 40431, "gui_task_not_found", 404);
    return null;
  }
  if (task.userId !== auth.userId || task.sessionId !== auth.sessionId) {
    sendError(res, 40332, "gui_task_forbidden", 403);
    return null;
  }
  return task;
}

router.get("/gui/models", (req, res) => {
  try {
    return sendOk(res, listPublicGuiModels());
  } catch (err) {
    console.error("gui_model_catalog_failed", err);
    return sendError(res, err.code || 50030, err.message || "gui_model_catalog_failed", err.status || 500, err.data);
  }
});

router.post("/gui/tasks", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  const instruction = String(req.body?.instruction || "").trim();
  if (!instruction) return sendError(res, 40032, "missing_gui_instruction", 400);

  try {
    const model = resolveGuiModel(req.body?.model_id);
    const task = startMobileGymTask({
      instruction,
      model,
      userId: auth.userId,
      sessionId: auth.sessionId,
      maxSteps: req.body?.max_steps,
    });
    return sendOk(res, task, "gui_task_started");
  } catch (err) {
    if (err instanceof GuiModelError) {
      return sendError(res, err.code, err.message, err.status, err.data);
    }
    if (err instanceof MobileGymRunnerError) {
      return sendError(res, err.code, err.message, err.status, err.data);
    }
    const message = err && err.message ? err.message : "gui_task_start_failed";
    const status = message.startsWith("invalid_") || message.startsWith("gui_instruction_") ? 400 : 500;
    return sendError(res, status === 400 ? 40033 : 50033, message, status);
  }
});

router.get("/gui/tasks/:taskId/events", (req, res) => {
  const token = String(req.query?.monitor_token || "");
  if (!verifyMobileGymMonitorToken(req.params.taskId, token)) {
    return sendError(res, 40333, "invalid_gui_monitor_token", 403);
  }

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const writeEvent = (event) => {
    res.write(`id: ${event.id}\n`);
    res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event.data)}\n\n`);
  };
  const since = req.headers["last-event-id"] || req.query?.since || 0;
  const unsubscribe = subscribeMobileGymTask(req.params.taskId, { since, subscriber: writeEvent });
  if (!unsubscribe) {
    res.end();
    return null;
  }
  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15000);
  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
  return null;
});

router.get("/gui/tasks/:taskId", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  const task = ownedTask(req, res, auth);
  return task ? sendOk(res, publicTask(task)) : null;
});

router.post("/gui/tasks/:taskId/cancel", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  const task = ownedTask(req, res, auth);
  if (!task) return null;
  return sendOk(res, cancelMobileGymTask(task.taskId), "gui_task_cancelled");
});

module.exports = router;
