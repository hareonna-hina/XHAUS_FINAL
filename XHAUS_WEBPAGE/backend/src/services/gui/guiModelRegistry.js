const { resolveProviderConfiguration } = require("../llm/providerRegistry");

const DEFAULT_GUI_MODEL_ID = "autoglm";
const GUI_INPUT_MODALITIES = Object.freeze(["text", "image"]);

const BUILTIN_GUI_MODELS = Object.freeze([
  Object.freeze({
    id: "autoglm",
    displayName: "AutoGLM",
    provider: "zhipu",
    agent: "autoglm",
    baseUrlEnv: "MOBILEGYM_AUTOGLM_BASE_URL",
    apiKeyEnv: "MOBILEGYM_AUTOGLM_API_KEY",
    apiKeyFallbackEnvs: ["GLM_API_KEY"],
    apiModelEnv: "MOBILEGYM_AUTOGLM_MODEL",
    enabledEnv: "MOBILEGYM_AUTOGLM_ENABLED",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultApiModel: "autoglm-phone",
    inputModalities: GUI_INPUT_MODALITIES,
    recommended: true,
  }),
  Object.freeze({
    id: "qwen3.7-plus",
    displayName: "Qwen3.7 Plus",
    provider: "qwen",
    agent: "generic",
    baseUrlEnv: "MOBILEGYM_QWEN_BASE_URL",
    apiKeyEnv: "MOBILEGYM_QWEN_API_KEY",
    apiKeyFallbackEnvs: ["QWEN_API_KEY"],
    apiModelEnv: "MOBILEGYM_QWEN_MODEL",
    enabledEnv: "MOBILEGYM_QWEN_ENABLED",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultApiModel: "qwen3.7-plus",
    inputModalities: GUI_INPUT_MODALITIES,
  }),
  Object.freeze({
    id: "gpt-5.6-sol",
    displayName: "GPT-5.6 Sol",
    provider: "pingcodes",
    providerConfigId: "pingcodes",
    agent: "generic",
    inputModalities: GUI_INPUT_MODALITIES,
  }),
  Object.freeze({
    id: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    provider: "cliproxy",
    providerConfigId: "cliproxy",
    agent: "generic",
    inputModalities: GUI_INPUT_MODALITIES,
  }),
  Object.freeze({
    id: "doubao-seed-2.1-pro",
    displayName: "Doubao Seed 2.1 Pro",
    provider: "doubao",
    agent: "generic",
    baseUrlEnv: "MOBILEGYM_DOUBAO_BASE_URL",
    baseUrlFallbackEnvs: ["DOUBAO_BASE_URL"],
    missingBaseUrlEnv: "DOUBAO_BASE_URL",
    apiKeyEnv: "MOBILEGYM_DOUBAO_API_KEY",
    apiKeyFallbackEnvs: ["ARK_API_KEY", "DOUBAO_API_KEY"],
    missingApiKeyEnv: "DOUBAO_API_KEY",
    apiModelEnv: "MOBILEGYM_DOUBAO_MODEL",
    apiModelFallbackEnvs: ["DOUBAO_MODEL"],
    enabledEnv: "MOBILEGYM_DOUBAO_ENABLED",
    defaultBaseUrl: "",
    defaultApiModel: "doubao-seed-2.1-pro",
    inputModalities: GUI_INPUT_MODALITIES,
  }),
]);

class GuiModelError extends Error {
  constructor(code, message, status, data = null) {
    super(message);
    this.name = "GuiModelError";
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

function envValue(env, name) {
  return String((env && name && env[name]) || "").trim();
}

function enabledByValue(value, defaultValue = true) {
  const normalized = String(value == null ? "" : value).trim().toLowerCase();
  if (!normalized) return defaultValue;
  return !["0", "false", "no", "off"].includes(normalized);
}

function normalizeInputModalities(value) {
  const source = value == null ? GUI_INPUT_MODALITIES : value;
  if (!Array.isArray(source)) return [];
  return [...new Set(source.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
}

function firstEnvValue(env, names) {
  return names.map((name) => envValue(env, name)).find(Boolean) || "";
}

function normalizeCustomDefinition(raw, index) {
  const id = String(raw && raw.id || "").trim().toLowerCase();
  const displayName = String(raw && (raw.display_name || raw.displayName) || id).trim();
  const provider = String(raw && raw.provider || "custom").trim().toLowerCase();
  const agent = String(raw && raw.agent || "generic").trim();
  const baseUrlEnv = String(raw && (raw.base_url_env || raw.baseUrlEnv) || "").trim();
  const apiKeyEnv = String(raw && (raw.api_key_env || raw.apiKeyEnv) || "").trim();
  const apiModelEnv = String(raw && (raw.model_env || raw.apiModelEnv) || "").trim();
  const enabledEnv = String(raw && (raw.enabled_env || raw.enabledEnv) || "").trim();
  const defaultBaseUrl = String(raw && (raw.base_url || raw.defaultBaseUrl) || "").trim();
  const defaultApiModel = String(raw && (raw.model || raw.defaultApiModel) || "").trim();
  const inputModalities = normalizeInputModalities(raw && (raw.input_modalities || raw.inputModalities));

  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(id)) {
    throw new GuiModelError(50031, "invalid_gui_model_definition", 500, {
      index,
      field: "id",
    });
  }
  if (!displayName || !agent || !apiKeyEnv || !(baseUrlEnv || defaultBaseUrl) || !(apiModelEnv || defaultApiModel)) {
    throw new GuiModelError(50031, "invalid_gui_model_definition", 500, {
      index,
      id,
    });
  }
  if (!inputModalities.includes("text") || !inputModalities.includes("image")) {
    throw new GuiModelError(50031, "invalid_gui_model_definition", 500, {
      index,
      id,
      field: "input_modalities",
    });
  }

  return Object.freeze({
    id,
    displayName,
    provider,
    agent,
    baseUrlEnv,
    apiKeyEnv,
    apiModelEnv,
    enabledEnv,
    defaultBaseUrl,
    defaultApiModel,
    inputModalities,
    defaultEnabled: enabledByValue(raw.enabled, true),
    recommended: Boolean(raw.recommended),
    custom: true,
  });
}

function customDefinitions(env = process.env) {
  const source = envValue(env, "MOBILEGYM_GUI_MODELS_JSON");
  if (!source) return [];
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (err) {
    throw new GuiModelError(50030, "invalid_gui_models_json", 500);
  }
  if (!Array.isArray(parsed)) {
    throw new GuiModelError(50030, "invalid_gui_models_json", 500);
  }
  return parsed.map(normalizeCustomDefinition);
}

function modelDefinitions(env = process.env) {
  const custom = customDefinitions(env);
  const known = new Set(BUILTIN_GUI_MODELS.map((model) => model.id));
  for (const model of custom) {
    if (known.has(model.id)) {
      throw new GuiModelError(50032, "duplicate_gui_model_id", 500, { id: model.id });
    }
    known.add(model.id);
  }
  return [...BUILTIN_GUI_MODELS, ...custom];
}

function configuredGuiModel(definition, env = process.env) {
  const providerConfig = definition.providerConfigId
    ? resolveProviderConfiguration(definition.providerConfigId, env)
    : null;
  const baseUrl = providerConfig
    ? providerConfig.baseUrl
    : (firstEnvValue(env, [definition.baseUrlEnv, ...(definition.baseUrlFallbackEnvs || [])])
      || definition.defaultBaseUrl || "").replace(/\/+$/, "");
  const apiModel = providerConfig
    ? providerConfig.apiModel
    : firstEnvValue(env, [definition.apiModelEnv, ...(definition.apiModelFallbackEnvs || [])])
      || definition.defaultApiModel
      || "";
  const apiKey = providerConfig
    ? providerConfig.apiKey
    : firstEnvValue(env, [definition.apiKeyEnv, ...(definition.apiKeyFallbackEnvs || [])]);
  const enabled = providerConfig
    ? providerConfig.enabled
    : enabledByValue(
      envValue(env, definition.enabledEnv),
      definition.defaultEnabled !== false,
    );
  const missing = providerConfig ? [...providerConfig.missing] : [];
  if (!providerConfig) {
    if (!apiKey) missing.push(definition.missingApiKeyEnv || definition.apiKeyEnv);
    if (!baseUrl) missing.push(definition.missingBaseUrlEnv || definition.baseUrlEnv || "base_url");
    if (!apiModel) missing.push(definition.missingApiModelEnv || definition.apiModelEnv || "model");
  }

  return Object.freeze({
    ...definition,
    baseUrl,
    apiModel,
    apiKey,
    enabled,
    available: enabled && missing.length === 0,
    missing,
  });
}

function getDefaultGuiModelId(env = process.env, definitions = modelDefinitions(env)) {
  const requested = envValue(env, "DEFAULT_GUI_MODEL") || DEFAULT_GUI_MODEL_ID;
  return definitions.some((model) => model.id === requested) ? requested : DEFAULT_GUI_MODEL_ID;
}

function publicGuiModel(model, defaultModelId) {
  return {
    id: model.id,
    display_name: model.displayName,
    provider: model.provider,
    agent: model.agent,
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

function listPublicGuiModels(env = process.env) {
  const definitions = modelDefinitions(env);
  const defaultModelId = getDefaultGuiModelId(env, definitions);
  return {
    default_model: defaultModelId,
    models: definitions.map((definition) => publicGuiModel(configuredGuiModel(definition, env), defaultModelId)),
  };
}

function resolveGuiModel(modelId, { env = process.env } = {}) {
  const id = String(modelId || "").trim().toLowerCase();
  const definitions = modelDefinitions(env);
  const requested = id || getDefaultGuiModelId(env, definitions);
  const definition = definitions.find((model) => model.id === requested);
  if (!definition) {
    throw new GuiModelError(40031, "invalid_gui_model", 400, { model_id: requested });
  }
  const model = configuredGuiModel(definition, env);
  if (!model.enabled) {
    throw new GuiModelError(40331, "gui_model_disabled", 403, { model_id: requested });
  }
  if (!model.available) {
    throw new GuiModelError(50331, "gui_model_not_configured", 503, {
      model_id: requested,
      missing: model.missing,
    });
  }
  return model;
}

module.exports = {
  BUILTIN_GUI_MODELS,
  DEFAULT_GUI_MODEL_ID,
  GuiModelError,
  listPublicGuiModels,
  modelDefinitions,
  resolveGuiModel,
};
