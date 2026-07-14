const { SANDBOX_URL, SANDBOX_TIMEOUT_MS } = require("../config/env");
const { SANDBOX_ROOT, SANDBOX_SKILLS_ROOT } = require("./projectPaths");

// /admin/* 鉴权（与沙盒 app/config.py 的 ADMIN_TOKEN 对应）
const SANDBOX_ADMIN_TOKEN = process.env.SANDBOX_ADMIN_TOKEN || "sandbox-local-admin";

class SandboxProxyError extends Error {
  constructor(message, { status = 502, code = "sandbox_proxy_error", details = null } = {}) {
    super(message);
    this.name = "SandboxProxyError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function sandboxDiagnostics() {
  return {
    sandbox_url: SANDBOX_URL,
    sandbox_root: SANDBOX_ROOT,
    sandbox_skills_root: SANDBOX_SKILLS_ROOT,
  };
}

function buildSandboxUrl(targetPath, query = {}) {
  const url = new URL(targetPath.replace(/^\//, ""), `${SANDBOX_URL}/`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== "") {
          url.searchParams.append(key, String(item));
        }
      }
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

async function requestSandbox(method, targetPath, { query, body, timeoutMs = SANDBOX_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = buildSandboxUrl(targetPath, query);
  let response;
  let text = "";

  const headers = body
    ? { "Content-Type": "application/json", Accept: "application/json" }
    : { Accept: "application/json" };
  if (url.pathname.startsWith("/admin")) {
    headers["X-Admin-Token"] = SANDBOX_ADMIN_TOKEN;
  }

  try {
    response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    text = await response.text();
  } catch (err) {
    const code = err && err.name === "AbortError" ? "sandbox_timeout" : "sandbox_unavailable";
    const message = code === "sandbox_timeout"
      ? `sandbox request timed out after ${timeoutMs}ms`
      : `sandbox unavailable at ${SANDBOX_URL}`;
    throw new SandboxProxyError(message, {
      status: 502,
      code,
      details: err && err.message ? err.message : String(err),
    });
  } finally {
    clearTimeout(timer);
  }

  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (err) {
    throw new SandboxProxyError("sandbox returned non-json response", {
      status: 502,
      code: "sandbox_invalid_json",
      details: text.slice(0, 500),
    });
  }

  if (!response.ok) {
    throw new SandboxProxyError(data.detail || data.error || `sandbox http ${response.status}`, {
      status: response.status,
      code: "sandbox_http_error",
      details: data,
    });
  }

  return {
    status: response.status,
    data,
  };
}

module.exports = {
  SandboxProxyError,
  sandboxDiagnostics,
  requestSandbox,
};
