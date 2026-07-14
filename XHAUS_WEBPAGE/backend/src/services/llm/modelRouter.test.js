const assert = require("node:assert/strict");
const test = require("node:test");

const { ModelRouterError, resolveModelSelection } = require("./modelRouter");
const { applyModelSelection } = require("./providers/openclawSession");

const ENV = {
  GLM_API_KEY: "test-key",
  GLM_BASE_URL: "https://glm.invalid/v1",
  GLM_5_2_MODEL_ID: "glm-upstream-id",
};

test("router maps a public id to the configured OpenClaw provider ref", () => {
  const selection = resolveModelSelection("glm-5.2", { env: ENV });
  assert.equal(selection.id, "glm-5.2");
  assert.equal(selection.gatewayModelRef, "xhaus-glm/glm-upstream-id");
  assert.deepEqual(
    applyModelSelection({ stream: true }, selection),
    {
      stream: true,
      providerModel: "xhaus-glm/glm-upstream-id",
      selectedModel: "glm-5.2",
    },
  );
});

test("router maps each shared provider to its exact OpenClaw reference", () => {
  const cases = [
    ["gpt-5.6-sol", { PINGCODES_API_KEY: "ping-key" }, "xhaus-pingcodes/gpt-5.6-sol"],
    ["gemini-2.5-flash", { CLIPROXY_API_KEY: "proxy-key" }, "xhaus-cliproxy/gemini-2.5-flash"],
    ["longcat-2.0", { LONGCAT_API_KEY: "longcat-key" }, "xhaus-longcat/LongCat-2.0"],
  ];
  for (const [id, env, expectedRef] of cases) {
    const selection = resolveModelSelection(id, { env });
    assert.equal(selection.gatewayModelRef, expectedRef);
    assert.deepEqual(selection.inputModalities, ["text"]);
  }
  const longcat = resolveModelSelection("longcat-2.0", { env: { LONGCAT_API_KEY: "longcat-key" } });
  assert.equal(longcat.contextWindow, 1000000);
  assert.equal(longcat.maxOutputTokens, 131072);
});

test("router rejects unknown models", () => {
  assert.throws(
    () => resolveModelSelection("not-registered", { env: ENV }),
    (err) => err instanceof ModelRouterError && err.message === "invalid_model" && err.status === 400,
  );
});

test("router reports a registered model with exact missing configuration", () => {
  assert.throws(
    () => resolveModelSelection("hy3", { env: {} }),
    (err) => err instanceof ModelRouterError && err.message === "model_not_configured" && err.status === 503,
  );
  assert.throws(
    () => resolveModelSelection("gpt-5.6-sol", { env: {} }),
    (err) => err instanceof ModelRouterError
      && err.message === "model_not_configured"
      && err.status === 503
      && err.data.missing.includes("PINGCODES_API_KEY"),
  );
});

test("omitting model preserves the existing OpenClaw agent default", () => {
  assert.equal(resolveModelSelection("", { env: {} }), null);
});
