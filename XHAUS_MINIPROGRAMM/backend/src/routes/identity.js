const express = require("express");
const identityService = require("../services/identityService");
const { sendOk, sendError } = require("../utils/response");

const router = express.Router();

router.post("/identity/create", (req, res) => {
  const identity = identityService.createIdentity();
  return sendOk(res, identity, "identity_created");
});

router.post("/identity/restore", (req, res) => {
  const identity = identityService.restoreIdentity(req.body?.bind_code || req.body?.code);
  if (!identity) {
    return sendError(res, 40460, "identity_not_found", 404);
  }
  return sendOk(res, identity, "identity_restored");
});

router.get("/identity/current", (req, res) => {
  const userId = identityService.requestUserId(req);
  if (!userId) {
    return sendError(res, 40160, "missing_user_id", 401);
  }
  const identity = identityService.verifyIdentity(
    userId,
    req.headers["x-bind-code"] || req.query?.bind_code,
  );
  if (!identity) {
    return sendError(res, 40161, "identity_proof_required", 401);
  }
  return sendOk(res, {
    user_id: userId,
    bind_code: identity ? identity.bind_code : "",
  }, "identity_current");
});

module.exports = router;
