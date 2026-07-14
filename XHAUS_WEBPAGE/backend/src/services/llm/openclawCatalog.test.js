const assert = require("node:assert/strict");
const test = require("node:test");

const { buildOpenClawCatalog } = require("./openclawCatalog");

test("catalog sync adds configured providers without changing the main default model", () => {
  const original = {
    models: { providers: { existing: { baseUrl: "https://existing.invalid" } } },
    agents: {
      defaults: {
        model: { primary: "existing/default" },
        models: { "existing/default": {} },
      },
    },
  };
  const env = {
    DEEPSEEK_API_KEY: "secret",
    DEEPSEEK_BASE_URL: "https://deepseek.invalid/v1",
    DEEPSEEK_V4_PRO_MODEL_ID: "pro-real",
    DEEPSEEK_V4_FLASH_MODEL_ID: "flash-real",
  };
  const result = buildOpenClawCatalog(original, env);

  assert.equal(result.config.agents.defaults.model.primary, "existing/default");
  assert.ok(result.config.models.providers.existing);
  assert.equal(result.config.models.providers["xhaus-deepseek"].apiKey, "secret");
  assert.deepEqual(
    result.syncedModels.map((model) => model.ref),
    ["xhaus-deepseek/pro-real", "xhaus-deepseek/flash-real"],
  );
  assert.ok(result.config.agents.defaults.models["xhaus-deepseek/flash-real"]);
});

test("catalog sync maps shared providers and preserves LongCat limits", () => {
  const env = {
    PINGCODES_API_KEY: "ping-secret",
    CLIPROXY_API_KEY: "proxy-secret",
    LONGCAT_API_KEY: "longcat-secret",
  };
  const result = buildOpenClawCatalog({}, env);
  const ping = result.config.models.providers["xhaus-pingcodes"];
  const proxy = result.config.models.providers["xhaus-cliproxy"];
  const longcat = result.config.models.providers["xhaus-longcat"];

  assert.equal(ping.baseUrl, "https://api.pingcodes.cc/v1");
  assert.equal(ping.apiKey, "ping-secret");
  assert.equal(ping.models[0].id, "gpt-5.6-sol");
  assert.equal(proxy.baseUrl, "http://127.0.0.1:18317/v1");
  assert.equal(proxy.apiKey, "proxy-secret");
  assert.equal(proxy.models[0].id, "gemini-2.5-flash");
  assert.equal(longcat.baseUrl, "https://api.longcat.chat/openai/v1");
  assert.equal(longcat.apiKey, "longcat-secret");
  assert.deepEqual(longcat.models[0].input, ["text"]);
  assert.equal(longcat.models[0].contextWindow, 1000000);
  assert.equal(longcat.models[0].maxTokens, 131072);
});

test("catalog sync removes stale managed providers when their key is missing", () => {
  const original = {
    models: { providers: { "xhaus-hy3": { apiKey: "stale-secret" } } },
    agents: { defaults: { models: { "xhaus-hy3/stale": {} } } },
  };
  const result = buildOpenClawCatalog(original, {});
  assert.equal(result.config.models.providers["xhaus-hy3"], undefined);
  assert.equal(result.config.agents.defaults.models["xhaus-hy3/stale"], undefined);
});

test("catalog sync falls back from invalid numeric limits", () => {
  const env = {
    HY3_API_KEY: "secret",
    HY3_BASE_URL: "https://hy3.invalid/v1",
    HY3_MODEL_ID: "hy3-real",
    MODEL_CONTEXT_WINDOW: "not-a-number",
    MODEL_MAX_OUTPUT_TOKENS: "-1",
  };
  const provider = buildOpenClawCatalog({}, env).config.models.providers["xhaus-hy3"];
  assert.equal(provider.models[0].contextWindow, 128000);
  assert.equal(provider.models[0].maxTokens, 16384);
});
