const {
  findConfiguredModel,
  getDefaultModelId,
  listPublicModels,
} = require("./modelRegistry");

class ModelRouterError extends Error {
  constructor(code, message, status, data = null) {
    super(message);
    this.name = "ModelRouterError";
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

function resolveModelSelection(modelId, { env = process.env, allowAgentDefault = true } = {}) {
  const requested = String(modelId || "").trim().toLowerCase();
  if (!requested && allowAgentDefault) {
    return null;
  }

  const id = requested || getDefaultModelId(env);
  const model = findConfiguredModel(id, env);
  if (!model) {
    throw new ModelRouterError(40004, "invalid_model", 400, { model: id });
  }
  if (!model.enabled) {
    throw new ModelRouterError(50304, "model_disabled", 503, { model: id });
  }
  if (!model.available) {
    throw new ModelRouterError(50305, "model_not_configured", 503, {
      model: id,
      missing: model.missing,
    });
  }

  return Object.freeze({
    id: model.id,
    displayName: model.displayName,
    provider: model.provider,
    gatewayProvider: model.gatewayProvider,
    gatewayModelRef: model.gatewayModelRef,
    supportsStreaming: model.supportsStreaming,
    inputModalities: model.inputModalities,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
  });
}

function modelCatalog(env = process.env) {
  return {
    default_model: getDefaultModelId(env),
    models: listPublicModels(env),
  };
}

module.exports = {
  ModelRouterError,
  modelCatalog,
  resolveModelSelection,
};
