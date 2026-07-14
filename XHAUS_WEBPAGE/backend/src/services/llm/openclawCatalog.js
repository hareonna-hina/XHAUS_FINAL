const { listConfiguredModels } = require("./modelRegistry");

const MANAGED_PROVIDER_PREFIX = "xhaus-";

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function buildOpenClawCatalog(config, env = process.env) {
  const next = JSON.parse(JSON.stringify(config || {}));
  next.models = next.models && typeof next.models === "object" ? next.models : {};
  next.models.mode = "merge";
  next.models.providers = next.models.providers && typeof next.models.providers === "object"
    ? next.models.providers
    : {};

  for (const providerId of Object.keys(next.models.providers)) {
    if (providerId.startsWith(MANAGED_PROVIDER_PREFIX)) {
      delete next.models.providers[providerId];
    }
  }

  const configured = listConfiguredModels(env).filter((model) => model.available);
  const groups = new Map();
  for (const model of configured) {
    const existing = groups.get(model.gatewayProvider) || {
      baseUrl: model.baseUrl,
      apiKey: model.apiKey,
      auth: "api-key",
      api: "openai-completions",
      authHeader: true,
      models: [],
    };
    if (existing.baseUrl !== model.baseUrl || existing.apiKey !== model.apiKey) {
      throw new Error(`inconsistent_provider_configuration:${model.gatewayProvider}`);
    }
    existing.models.push({
      id: model.apiModel,
      name: model.displayName,
      api: "openai-completions",
      reasoning: true,
      input: model.inputModalities || ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: positiveInteger(
        model.contextWindow,
        positiveInteger(env.MODEL_CONTEXT_WINDOW, 128000),
      ),
      maxTokens: positiveInteger(
        model.maxOutputTokens,
        positiveInteger(env.MODEL_MAX_OUTPUT_TOKENS, 16384),
      ),
    });
    groups.set(model.gatewayProvider, existing);
  }

  for (const [providerId, provider] of groups.entries()) {
    next.models.providers[providerId] = provider;
  }

  next.agents = next.agents && typeof next.agents === "object" ? next.agents : {};
  next.agents.defaults = next.agents.defaults && typeof next.agents.defaults === "object"
    ? next.agents.defaults
    : {};
  next.agents.defaults.models = next.agents.defaults.models && typeof next.agents.defaults.models === "object"
    ? next.agents.defaults.models
    : {};
  for (const key of Object.keys(next.agents.defaults.models)) {
    if (key.startsWith(MANAGED_PROVIDER_PREFIX)) {
      delete next.agents.defaults.models[key];
    }
  }
  for (const model of configured) {
    next.agents.defaults.models[model.gatewayModelRef] = {};
  }

  return {
    config: next,
    syncedModels: configured.map((model) => ({ id: model.id, ref: model.gatewayModelRef })),
  };
}

module.exports = { buildOpenClawCatalog, MANAGED_PROVIDER_PREFIX };
