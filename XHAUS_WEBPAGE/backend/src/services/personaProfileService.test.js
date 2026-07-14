const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildOpenClawSessionKey,
  resolveRuntimeAgentId,
} = require("./personaProfileService");

test("web persona selects its OpenClaw agent instead of the main runtime default", () => {
  const previous = process.env.XHAUS_RUNTIME_AGENT_ID;
  process.env.XHAUS_RUNTIME_AGENT_ID = "main";

  try {
    assert.equal(
      resolveRuntimeAgentId({ agent: "main", runtimeAgent: "main" }, "emma"),
      "emma",
    );
  } finally {
    if (previous === undefined) delete process.env.XHAUS_RUNTIME_AGENT_ID;
    else process.env.XHAUS_RUNTIME_AGENT_ID = previous;
  }
});

test("different web sessions remain isolated on the selected agent", () => {
  assert.equal(
    buildOpenClawSessionKey({ runtimeAgentId: "emma", sessionId: "web-user-a" }),
    "agent:emma:xhaus-web-user-a",
  );
  assert.equal(
    buildOpenClawSessionKey({ runtimeAgentId: "emma", sessionId: "web-user-b" }),
    "agent:emma:xhaus-web-user-b",
  );
});

test("runtime resolution retains a safe main fallback", () => {
  const previousXhaus = process.env.XHAUS_RUNTIME_AGENT_ID;
  const previousOpenClaw = process.env.OPENCLAW_RUNTIME_AGENT_ID;
  delete process.env.XHAUS_RUNTIME_AGENT_ID;
  delete process.env.OPENCLAW_RUNTIME_AGENT_ID;

  try {
    assert.equal(resolveRuntimeAgentId(null), "main");
  } finally {
    if (previousXhaus === undefined) delete process.env.XHAUS_RUNTIME_AGENT_ID;
    else process.env.XHAUS_RUNTIME_AGENT_ID = previousXhaus;
    if (previousOpenClaw === undefined) delete process.env.OPENCLAW_RUNTIME_AGENT_ID;
    else process.env.OPENCLAW_RUNTIME_AGENT_ID = previousOpenClaw;
  }
});
