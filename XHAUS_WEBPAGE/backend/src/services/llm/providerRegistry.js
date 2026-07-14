const PROVIDER_DEFINITIONS = Object.freeze({
  pingcodes: Object.freeze({
    id: "pingcodes",
    provider: "pingcodes",
    gatewayProvider: "xhaus-pingcodes",
    baseUrlEnv: "PINGCODES_BASE_URL",
    defaultBaseUrl: "https://api.pingcodes.cc/v1",
    apiKeyEnv: "PINGCODES_API_KEY",
    apiModelEnv: "PINGCODES_MODEL",
    defaultApiModel: "gpt-5.6-sol",
    enabledEnv: "PINGCODES_ENABLED",
  }),
  cliproxy: Object.freeze({
    id: "cliproxy",
    provider: "cliproxy",
    gatewayProvider: "xhaus-cliproxy",
    baseUrlEnv: "CLIPROXY_BASE_URL",
    defaultBaseUrl: "http://127.0.0.1:18317/v1",
    apiKeyEnv: "CLIPROXY_API_KEY",
    apiModelEnv: "CLIPROXY_MODEL",
    defaultApiModel: "gemini-2.5-flash",
    enabledEnv: "CLIPROXY_ENABLED",
  }),
  longcat: Object.freeze({
    id: "longcat",
    provider: "longcat",
    gatewayProvider: "xhaus-longcat",
    baseUrlEnv: "LONGCAT_BASE_URL",
    defaultBaseUrl: "https://api.longcat.chat/openai/v1",
    apiKeyEnv: "LONGCAT_API_KEY",
    apiModelEnv: "LONGCAT_MODEL",
    defaultApiModel: "LongCat-2.0",
    enabledEnv: "LONGCAT_ENABLED",
  }),
});

function envValue(env, name) {
  return String((env && name && env[name]) || "").trim();
}

function enabledByFlag(env, name, defaultValue = true) {
  const value = envValue(env, name).toLowerCase();
  if (!value) return defaultValue;
  return !["0", "false", "no", "off"].includes(value);
}

function normalizeBaseUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function resolveProviderConfiguration(providerId, env = process.env) {
  const definition = PROVIDER_DEFINITIONS[String(providerId || "").trim().toLowerCase()];
  if (!definition) return null;

  const baseUrl = normalizeBaseUrl(envValue(env, definition.baseUrlEnv) || definition.defaultBaseUrl);
  const apiKey = envValue(env, definition.apiKeyEnv);
  const apiModel = envValue(env, definition.apiModelEnv) || definition.defaultApiModel;
  const enabled = enabledByFlag(env, definition.enabledEnv);
  const missing = [];
  if (!apiKey) missing.push(definition.apiKeyEnv);
  if (!baseUrl) missing.push(definition.baseUrlEnv);
  if (!apiModel) missing.push(definition.apiModelEnv);

  return Object.freeze({
    ...definition,
    baseUrl,
    apiKey,
    apiModel,
    enabled,
    available: enabled && missing.length === 0,
    missing,
    gatewayModelRef: apiModel ? `${definition.gatewayProvider}/${apiModel}` : "",
  });
}

module.exports = {
  PROVIDER_DEFINITIONS,
  enabledByFlag,
  envValue,
  normalizeBaseUrl,
  resolveProviderConfiguration,
};
