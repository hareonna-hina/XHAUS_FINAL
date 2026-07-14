const assert = require("node:assert/strict");
const test = require("node:test");

const { readableOpenClawError } = require("./openclawError");

test("preserves the provider error when an unrelated HTTP fallback returned 404", () => {
  const detail = "429 余额不足或无可用资源包（HTTP 兼容接口也不可用：OpenClaw HTTP 404: Not Found）";

  assert.equal(readableOpenClawError(new Error(detail), "main"), detail);
});

test("keeps the registration hint for an explicit unknown agent error", () => {
  const message = readableOpenClawError(new Error("Unknown agent id: missing"), "missing");

  assert.match(message, /当前管家 missing 还没有在 OpenClaw Gateway 完成注册/);
});
