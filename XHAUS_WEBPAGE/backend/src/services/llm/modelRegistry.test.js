const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MODEL_DEFINITIONS,
  listPublicModels,
  validateModelConfiguration,
} = require("./modelRegistry");

test("registry exposes existing and new chat model ids without changing the default", () => {
  assert.deepEqual(
    MODEL_DEFINITIONS.map((model) => model.id),
    [
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "glm-5.2",
      "qwen3.7-max",
      "hy3",
      "gpt-5.6-sol",
      "gemini-2.5-flash",
      "longcat-2.0",
    ],
  );
  const models = listPublicModels({});
  assert.equal(models.length, 8);
  assert.equal(models.find((model) => model.id === "deepseek-v4-flash").default, true);
  assert.deepEqual(models.find((model) => model.id === "longcat-2.0").input_modalities, ["text"]);
});

test("a missing key disables only its model provider", () => {
  const env = {
    GLM_BASE_URL: "https://glm.invalid/v1",
    GLM_5_2_MODEL_ID: "glm-real-id",
    QWEN_API_KEY: "qwen-secret",
    QWEN_BASE_URL: "https://qwen.invalid/v1",
    QWEN3_7_MAX_MODEL_ID: "qwen-real-id",
  };
  const models = listPublicModels(env);
  assert.equal(models.find((model) => model.id === "glm-5.2").available, false);
  assert.equal(models.find((model) => model.id === "qwen3.7-max").available, true);
  assert.deepEqual(validateModelConfiguration(env).available, ["qwen3.7-max"]);
});

test("shared providers are independently available and report missing keys", () => {
  const env = {
    PINGCODES_API_KEY: "ping-secret",
    CLIPROXY_API_KEY: "proxy-secret",
  };
  const models = listPublicModels(env);
  assert.equal(models.find((model) => model.id === "gpt-5.6-sol").available, true);
  assert.equal(models.find((model) => model.id === "gemini-2.5-flash").available, true);
  const longcat = models.find((model) => model.id === "longcat-2.0");
  assert.equal(longcat.available, false);
  assert.deepEqual(longcat.missing, ["LONGCAT_API_KEY"]);
});

test("public registry never exposes api keys, base urls, or upstream model ids", () => {
  const serialized = JSON.stringify(listPublicModels({
    DEEPSEEK_API_KEY: "super-secret-value",
    DEEPSEEK_BASE_URL: "https://private-provider.invalid/v1",
    DEEPSEEK_V4_FLASH_MODEL_ID: "private-model-id",
    PINGCODES_API_KEY: "ping-secret-value",
    CLIPROXY_API_KEY: "proxy-secret-value",
  }));
  assert.doesNotMatch(serialized, /super-secret-value|private-provider|private-model-id|ping-secret|proxy-secret|api\.pingcodes|18317/);
});
