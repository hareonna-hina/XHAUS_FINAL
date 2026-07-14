const { resolveProviderConfiguration } = require("./providerRegistry");

const DEFAULT_MODEL_ID = "deepseek-v4-flash";

const MODEL_DEFINITIONS = Object.freeze([
  {
    id: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    provider: "deepseek",
    gatewayProvider: "xhaus-deepseek",
    apiModelEnv: "DEEPSEEK_V4_PRO_MODEL_ID",
    baseUrlEnv: "DEEPSEEK_BASE_URL",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    enabledEnv: "DEEPSEEK_V4_PRO_ENABLED",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "deepseek-v4-flash",
    displayName: "DeepSeek V4 Flash",
    provider: "deepseek",
    gatewayProvider: "xhaus-deepseek",
    apiModelEnv: "DEEPSEEK_V4_FLASH_MODEL_ID",
    baseUrlEnv: "DEEPSEEK_BASE_URL",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    enabledEnv: "DEEPSEEK_V4_FLASH_ENABLED",
    supportsStreaming: true,
    inputModalities: ["text"],
    recommended: true,
  },
  {
    id: "glm-5.2",
    displayName: "GLM-5.2",
    provider: "glm",
    gatewayProvider: "xhaus-glm",
    apiModelEnv: "GLM_5_2_MODEL_ID",
    baseUrlEnv: "GLM_BASE_URL",
    apiKeyEnv: "GLM_API_KEY",
    enabledEnv: "GLM_5_2_ENABLED",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "qwen3.7-max",
    displayName: "Qwen3.7 Max",
    provider: "qwen",
    gatewayProvider: "xhaus-qwen",
    apiModelEnv: "QWEN3_7_MAX_MODEL_ID",
    baseUrlEnv: "QWEN_BASE_URL",
    apiKeyEnv: "QWEN_API_KEY",
    enabledEnv: "QWEN3_7_MAX_ENABLED",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "hy3",
    displayName: "HY3",
    provider: "hy3",
    gatewayProvider: "xhaus-hy3",
    apiModelEnv: "HY3_MODEL_ID",
    baseUrlEnv: "HY3_BASE_URL",
    apiKeyEnv: "HY3_API_KEY",
    enabledEnv: "HY3_ENABLED",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "gpt-5.6-sol",
    displayName: "GPT-5.6 Sol",
    provider: "pingcodes",
    providerConfigId: "pingcodes",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    provider: "cliproxy",
    providerConfigId: "cliproxy",
    supportsStreaming: true,
    inputModalities: ["text"],
  },
  {
    id: "longcat-2.0",
    displayName: "LongCat-2.0",
    provider: "longcat",
    providerConfigId: "longcat",
    supportsStreaming: true,
    inputModalities: ["text"],
    contextWindow: 1000000,
    maxOutputTokens: 131072,
  },
]);

function envValue(env, name) {
  return String((env && env[name]) || "").trim();
}

function enabledByFlag(env, name) {
  const value = envValue(env, name).toLowerCase();
  return !["0", "false", "no", "off"].includes(value);
}

function configuredModel(definition, env = process.env) {
  const providerConfig = definition.providerConfigId
    ? resolveProviderConfiguration(definition.providerConfigId, env)
    : null;
  const apiModel = providerConfig
    ? providerConfig.apiModel
    : envValue(env, definition.apiModelEnv);
  const baseUrl = providerConfig
    ? providerConfig.baseUrl
    : envValue(env, definition.baseUrlEnv).replace(/\/+$/, "");
  const apiKey = providerConfig
    ? providerConfig.apiKey
    : envValue(env, definition.apiKeyEnv);
  const enabled = providerConfig
    ? providerConfig.enabled
    : enabledByFlag(env, definition.enabledEnv);
  const gatewayProvider = providerConfig
    ? providerConfig.gatewayProvider
    : definition.gatewayProvider;
  const missing = providerConfig ? [...providerConfig.missing] : [];
  if (!providerConfig) {
    if (!apiKey) missing.push(definition.apiKeyEnv);
    if (!baseUrl) missing.push(definition.baseUrlEnv);
    if (!apiModel) missing.push(definition.apiModelEnv);
  }

  return Object.freeze({
    ...definition,
    gatewayProvider,
    apiModel,
    baseUrl,
    apiKey,
    enabled,
    available: enabled && missing.length === 0,
    missing,
    gatewayModelRef: apiModel ? `${gatewayProvider}/${apiModel}` : "",
  });
}

function listConfiguredModels(env = process.env) {
  return MODEL_DEFINITIONS.map((definition) => configuredModel(definition, env));
}

function getDefaultModelId(env = process.env) {
  const requested = envValue(env, "DEFAULT_CHAT_MODEL") || DEFAULT_MODEL_ID;
  return MODEL_DEFINITIONS.some((model) => model.id === requested) ? requested : DEFAULT_MODEL_ID;
}

function findConfiguredModel(modelId, env = process.env) {
  const id = String(modelId || "").trim().toLowerCase();
  const definition = MODEL_DEFINITIONS.find((model) => model.id === id);
  return definition ? configuredModel(definition, env) : null;
}

function publicModel(model, defaultModelId) {
  return {
    id: model.id,
    display_name: model.displayName,
    provider: model.provider,
    supports_streaming: model.supportsStreaming,
    input_modalities: model.inputModalities,
    enabled: model.enabled,
    available: model.available,
    recommended: Boolean(model.recommended),
    default: model.id === defaultModelId,
    unavailable_reason: model.available
      ? ""
      : model.enabled
        ? "missing_configuration"
        : "disabled_by_configuration",
    missing: model.available ? [] : model.missing,
  };
}

function listPublicModels(env = process.env) {
  const defaultModelId = getDefaultModelId(env);
  return listConfiguredModels(env).map((model) => publicModel(model, defaultModelId));
}

function validateModelConfiguration(env = process.env) {
  const models = listConfiguredModels(env);
  return {
    defaultModelId: getDefaultModelId(env),
    available: models.filter((model) => model.available).map((model) => model.id),
    disabled: models
      .filter((model) => !model.available)
      .map((model) => ({
        id: model.id,
        reason: model.enabled ? "missing_configuration" : "disabled_by_configuration",
        missing: model.missing,
      })),
  };
}

module.exports = {
  DEFAULT_MODEL_ID,
  MODEL_DEFINITIONS,
  findConfiguredModel,
  getDefaultModelId,
  listConfiguredModels,
  listPublicModels,
  validateModelConfiguration,
};
