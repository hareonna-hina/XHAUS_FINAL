const path = require("path");
const { spawn } = require("child_process");
const { SANDBOX_SKILLS_ROOT } = require("../projectPaths");
const { SANDBOX_URL, SANDBOX_TIMEOUT_MS } = require("../../config/env");

const SKILLS_ROOT = SANDBOX_SKILLS_ROOT;
const DEFAULT_TIMEOUT_MS = 20000;

function runNode(scriptPath, args = [], options = {}) {
  return new Promise((resolve) => {
    const child = spawn("node", [scriptPath, ...args], {
      cwd: options.cwd || path.dirname(scriptPath),
      env: Object.assign(
        {},
        process.env,
        {
          SANDBOX_URL,
          SANDBOX_TIMEOUT_MS: String(SANDBOX_TIMEOUT_MS),
        },
        options.env || {},
      ),
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        child.kill();
        stderr += `\nTimed out after ${options.timeoutMs || DEFAULT_TIMEOUT_MS}ms`;
      }
    }, options.timeoutMs || DEFAULT_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: err.message, stdout, stderr });
    });
    child.on("close", (code) => {
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        resolve({ ok: false, code, error: stderr || stdout || `exit ${code}`, stdout, stderr });
        return;
      }
      try {
        resolve({ ok: true, json: JSON.parse(stdout), stdout, stderr });
      } catch (err) {
        resolve({ ok: false, code, error: `Invalid JSON from service: ${err.message}`, stdout, stderr });
      }
    });
  });
}

function script(skill, name) {
  return path.join(SKILLS_ROOT, skill, "scripts", name);
}

function dataOf(result) {
  if (!result || !result.json) return {};
  return result.json.data || result.json;
}

function shortJson(value) {
  return JSON.stringify(value, null, 2).slice(0, 5000);
}

function resultBlock(title, result) {
  if (!result || !result.ok) {
    return `## ${title}\nsummary:\n餐厅服务暂时没有返回完整结果，我会先记下这次需求，建议稍后再试。\n\njson:\n{}`;
  }
  const payload = result.json || {};
  const summary = dataOf(result).summary || payload.summary || payload.message || "";
  return `## ${title}\nsummary:\n${summary}\n\njson:\n${shortJson(dataOf(result))}`;
}

function summaryReplyFromContext(context) {
  const text = String(context || "");
  const parts = [];
  const chunks = text.split("summary:\n").slice(1);
  for (const chunk of chunks) {
    const summary = chunk.split("\n\njson:")[0].trim();
    if (summary) parts.push(summary);
  }
  return parts.join("\n\n") || text.slice(0, 1200);
}

module.exports = {
  dataOf,
  resultBlock,
  runNode,
  script,
  summaryReplyFromContext,
};
