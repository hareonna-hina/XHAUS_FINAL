const express = require("express");
const sessionService = require("../services/sessionService");
const fusionArtifactService = require("../services/fusionArtifactService");
const navigationAdapter = require("../services/adapters/navigationAdapter");
const { verifyToken } = require("../utils/token");
const { sendOk, sendError } = require("../utils/response");

const router = express.Router();

function extractAuth(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim() || req.body?.token || req.query?.token || "";
  const userId = req.body?.user_id || req.query?.user_id || req.headers["x-user-id"] || "";
  const sessionId = req.body?.session_id || req.query?.session_id || req.headers["x-session-id"] || "";
  return { token, userId, sessionId };
}

async function requireAuth(req, res) {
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

  const session = await sessionService.getSession(authSessionId);
  if (!session || session.userId !== authUserId) {
    sendError(res, 40401, "session_not_found", 404);
    return null;
  }

  return { userId: authUserId, sessionId: authSessionId, session };
}

router.get("/fusion/active", async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) {
    return null;
  }

  try {
    const result = await fusionArtifactService.getActiveArtifact({
      userId: auth.userId,
      sessionId: auth.sessionId,
      conversationId: req.query?.conversation_id || auth.sessionId,
    });
    return sendOk(res, {
      artifact: fusionArtifactService.publicArtifact(result.artifact, { autoOpen: false }),
      active: result.active,
      recovery_error: result.error || null,
    });
  } catch (err) {
    console.error("fusion_active_failed", err);
    return sendError(res, 50070, "fusion_active_failed", 500);
  }
});

router.get("/fusion/map-config", async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) {
    return null;
  }
  const jsApiKey = String(process.env.AMAP_JS_API_KEY || "").trim();
  const securityCode = String(process.env.AMAP_JS_SECURITY_CODE || "").trim();
  return sendOk(res, {
    provider: "amap",
    js_api_key: jsApiKey,
    security_code: securityCode,
    enabled: Boolean(jsApiKey),
  });
});

router.get("/fusion/navigation-preview", async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) {
    return null;
  }
  const from = String(req.query?.from || "").trim();
  const to = String(req.query?.to || "").trim();
  if (!from || !to) {
    return sendError(res, 40071, "fusion_navigation_invalid_params", 400);
  }
  try {
    const result = await navigationAdapter.fetchNavigation({
      from,
      to,
      message: `从${from}到${to}导航`,
    });
    return sendOk(res, {
      provider: result.provider,
      source: result.source,
      navigation: result.data || {},
      error: result.error || null,
      updated_at: result.updated_at || new Date().toISOString(),
    });
  } catch (err) {
    console.error("fusion_navigation_preview_failed", err);
    return sendError(res, 50072, "fusion_navigation_preview_failed", 500);
  }
});

router.post("/fusion/action", async (req, res) => {
  const auth = await requireAuth(req, res);
  if (!auth) {
    return null;
  }

  try {
    const result = await fusionArtifactService.executeAction(
      {
        userId: auth.userId,
        sessionId: auth.sessionId,
        conversationId: req.body?.conversation_id || auth.sessionId,
      },
      {
        artifact_id: req.body?.artifact_id,
        node_id: req.body?.node_id,
        id: req.body?.action_id,
        type: req.body?.action_type,
        label: req.body?.label,
        expected_revision: req.body?.expected_revision,
        payload: req.body?.payload,
      },
    );
    return sendOk(res, {
      action: result.action,
      artifact: fusionArtifactService.publicArtifact(result.artifact, { autoOpen: true }),
      event: result.event,
    });
  } catch (err) {
    if (err.code === "fusion_revision_conflict") {
      return sendError(res, 40970, "fusion_revision_conflict", 409, {
        current_revision: err.current_revision,
      });
    }
    if (err.code === "fusion_artifact_not_found") {
      return sendError(res, 40470, "fusion_artifact_not_found", 404);
    }
    console.error("fusion_action_failed", err);
    return sendError(res, 50071, "fusion_action_failed", 500);
  }
});

module.exports = router;
