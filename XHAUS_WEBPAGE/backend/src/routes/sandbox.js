const express = require("express");
const { sendOk, sendError } = require("../utils/response");
const {
  SandboxProxyError,
  requestSandbox,
  sandboxDiagnostics,
} = require("../services/sandboxClient");

const router = express.Router();

function proxyError(res, err) {
  const status = err instanceof SandboxProxyError ? err.status : 502;
  const code = err instanceof SandboxProxyError ? err.code : "sandbox_proxy_error";
  const message = err && err.message ? err.message : String(err);
  return sendError(res, 50200, message, status, {
    code,
    details: err && err.details ? err.details : null,
    ...sandboxDiagnostics(),
  });
}

async function proxyGet(req, res, targetPath) {
  try {
    const result = await requestSandbox("GET", targetPath, { query: req.query });
    return sendOk(res, result.data);
  } catch (err) {
    return proxyError(res, err);
  }
}

async function proxyPost(req, res, targetPath) {
  try {
    const result = await requestSandbox("POST", targetPath, { body: req.body || {} });
    return sendOk(res, result.data);
  } catch (err) {
    return proxyError(res, err);
  }
}

router.get("/sandbox/status", async (req, res) => {
  try {
    const result = await requestSandbox("GET", "/health");
    return sendOk(res, {
      connected: true,
      ...sandboxDiagnostics(),
      health: result.data,
    });
  } catch (err) {
    return sendOk(res, {
      connected: false,
      ...sandboxDiagnostics(),
      error: err && err.message ? err.message : String(err),
    }, "sandbox_unavailable");
  }
});

router.get("/sandbox/restaurants", (req, res) => proxyGet(req, res, "/restaurants"));
router.get("/sandbox/restaurants/:id", (req, res) => proxyGet(req, res, `/restaurants/${encodeURIComponent(req.params.id)}`));

router.post("/sandbox/queue/take", (req, res) => proxyPost(req, res, "/queue/take"));
router.get("/sandbox/queue/status", (req, res) => proxyGet(req, res, "/queue/status"));
router.post("/sandbox/queue/cancel", (req, res) => proxyPost(req, res, "/queue/cancel"));

router.get("/sandbox/geo/search", (req, res) => proxyGet(req, res, "/geo/search"));
router.get("/sandbox/geo/geocode", (req, res) => proxyGet(req, res, "/geo/geocode"));

router.get("/sandbox/mobility/areas", (req, res) => proxyGet(req, res, "/mobility/areas"));
router.get("/sandbox/mobility/plan", (req, res) => proxyGet(req, res, "/mobility/plan"));
router.get("/sandbox/mobility/route", (req, res) => proxyGet(req, res, "/mobility/route"));

router.post("/sandbox/admin/time/advance", (req, res) => proxyPost(req, res, "/admin/time/advance"));
router.post("/sandbox/admin/inject", (req, res) => proxyPost(req, res, "/admin/inject"));
router.post("/sandbox/admin/reset", (req, res) => proxyPost(req, res, "/admin/reset"));
router.get("/sandbox/admin/state", (req, res) => proxyGet(req, res, "/admin/state"));

module.exports = router;
