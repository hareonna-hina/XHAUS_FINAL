const assert = require("node:assert/strict");
const test = require("node:test");

const {
  GuiModelError,
  listPublicGuiModels,
  resolveGuiModel,
} = require("./guiModelRegistry");

test("GUI registry exposes existing and new execution models without secrets", () => {
  const env = {
    MOBILEGYM_AUTOGLM_API_KEY: "autoglm-secret",
    MOBILEGYM_QWEN_API_KEY: "qwen-secret",
    PINGCODES_API_KEY: "ping-secret",
    CLIPROXY_API_KEY: "proxy-secret",
    MOBILEGYM_DOUBAO_API_KEY: "doubao-secret",
    MOBILEGYM_DOUBAO_BASE_URL: "https://doubao.invalid/v1",
  };

  const catalog = listPublicGuiModels(env);
  assert.deepEqual(
    catalog.models.map((model) => model.id),
    ["autoglm", "qwen3.7-plus", "gpt-5.6-sol", "gemini-2.5-flash", "doubao-seed-2.1-pro"],
  );
  assert.equal(catalog.default_model, "autoglm");
  assert.equal(catalog.models.every((model) => model.available), true);
  assert.equal(catalog.models.some((model) => model.id === "longcat-2.0"), false);
  assert.equal(catalog.models.every((model) => model.input_modalities.join(",") === "text,image"), true);
  assert.doesNotMatch(
    JSON.stringify(catalog),
    /secret|open\.bigmodel\.cn|dashscope\.aliyuncs\.com|pingcodes\.cc|18317|doubao\.invalid/,
  );
});

test("GUI registry can add a deployment-defined model without changing source code", () => {
  const env = {
    CUSTOM_VLM_KEY: "custom-secret",
    MOBILEGYM_GUI_MODELS_JSON: JSON.stringify([
      {
        id: "custom-vlm",
        display_name: "Custom VLM",
        provider: "custom",
        agent: "generic",
        base_url: "https://custom.invalid/v1",
        model: "custom-vlm-2026",
        api_key_env: "CUSTOM_VLM_KEY",
      },
    ]),
  };

  const catalog = listPublicGuiModels(env);
  assert.equal(catalog.models.at(-1).id, "custom-vlm");
  assert.equal(catalog.models.at(-1).available, true);

  const selection = resolveGuiModel("custom-vlm", { env });
  assert.equal(selection.agent, "generic");
  assert.equal(selection.baseUrl, "https://custom.invalid/v1");
  assert.equal(selection.apiModel, "custom-vlm-2026");
  assert.equal(selection.apiKey, "custom-secret");
});

test("GUI models reuse shared provider configuration exactly", () => {
  const gpt = resolveGuiModel("gpt-5.6-sol", { env: { PINGCODES_API_KEY: "ping-secret" } });
  assert.equal(gpt.agent, "generic");
  assert.equal(gpt.baseUrl, "https://api.pingcodes.cc/v1");
  assert.equal(gpt.apiModel, "gpt-5.6-sol");
  assert.equal(gpt.apiKey, "ping-secret");

  const gemini = resolveGuiModel("gemini-2.5-flash", { env: { CLIPROXY_API_KEY: "proxy-secret" } });
  assert.equal(gemini.agent, "generic");
  assert.equal(gemini.baseUrl, "http://127.0.0.1:18317/v1");
  assert.equal(gemini.apiModel, "gemini-2.5-flash");
  assert.equal(gemini.apiKey, "proxy-secret");
});

test("Doubao requires an explicit base URL and preserves compatibility precedence", () => {
  assert.throws(
    () => resolveGuiModel("doubao-seed-2.1-pro", { env: { DOUBAO_API_KEY: "key" } }),
    (err) => err instanceof GuiModelError
      && err.message === "gui_model_not_configured"
      && err.data.missing.includes("DOUBAO_BASE_URL"),
  );
  const fallback = resolveGuiModel("doubao-seed-2.1-pro", {
    env: {
      DOUBAO_API_KEY: "fallback-key",
      DOUBAO_BASE_URL: "https://fallback.invalid/v1",
      DOUBAO_MODEL: "fallback-model",
    },
  });
  assert.equal(fallback.baseUrl, "https://fallback.invalid/v1");
  assert.equal(fallback.apiKey, "fallback-key");
  assert.equal(fallback.apiModel, "fallback-model");

  const explicit = resolveGuiModel("doubao-seed-2.1-pro", {
    env: {
      MOBILEGYM_DOUBAO_API_KEY: "explicit-key",
      MOBILEGYM_DOUBAO_BASE_URL: "https://explicit.invalid/v1",
      MOBILEGYM_DOUBAO_MODEL: "explicit-model",
      DOUBAO_API_KEY: "fallback-key",
      DOUBAO_BASE_URL: "https://fallback.invalid/v1",
    },
  });
  assert.equal(explicit.baseUrl, "https://explicit.invalid/v1");
  assert.equal(explicit.apiKey, "explicit-key");
  assert.equal(explicit.apiModel, "explicit-model");
});

test("custom GUI models must support both text and image", () => {
  assert.throws(
    () => listPublicGuiModels({
      CUSTOM_KEY: "secret",
      MOBILEGYM_GUI_MODELS_JSON: JSON.stringify([{
        id: "text-only",
        agent: "generic",
        base_url: "https://custom.invalid/v1",
        model: "text-only",
        api_key_env: "CUSTOM_KEY",
        input_modalities: ["text"],
      }]),
    }),
    (err) => err instanceof GuiModelError
      && err.message === "invalid_gui_model_definition"
      && err.data.field === "input_modalities",
  );
});

test("GUI model selection rejects unknown and unavailable models", () => {
  assert.throws(
    () => resolveGuiModel("not-registered", { env: {} }),
    (err) => err instanceof GuiModelError && err.message === "invalid_gui_model" && err.status === 400,
  );
  assert.throws(
    () => resolveGuiModel("autoglm", { env: {} }),
    (err) => err instanceof GuiModelError && err.message === "gui_model_not_configured" && err.status === 503,
  );
});
