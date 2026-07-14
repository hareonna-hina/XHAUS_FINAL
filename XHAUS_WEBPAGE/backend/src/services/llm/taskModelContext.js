function safeContextPart(value, fallback) {
  const part = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
  return part || fallback;
}

function createTaskModelContext({
  selection = null,
  runtimeAgentId = "main",
  openclawSessionKey = "",
  taskId = "",
} = {}) {
  const agentId = String(runtimeAgentId || "").trim() || "main";
  return Object.freeze({
    publicModelId: selection?.id || "agent-default",
    displayName: selection?.displayName || "Agent Default",
    model: `openclaw/${agentId}`,
    providerModel: selection?.gatewayModelRef || "",
    runtimeAgentId: agentId,
    openclawSessionKey: String(openclawSessionKey || "").trim(),
    taskId: String(taskId || "").trim(),
  });
}

function taskModelSessionKey(context, purpose = "primary") {
  const base = String(context?.openclawSessionKey || "").trim();
  if (!purpose) {
    return base;
  }
  const agentId = safeContextPart(context?.runtimeAgentId, "main");
  const prefix = base || `agent:${agentId}:xhaus-task`;
  const taskId = safeContextPart(context?.taskId, "task");
  const stage = safeContextPart(purpose, "internal");
  return `${prefix}:task-${taskId}:${stage}`;
}

function applyTaskModelContext(options = {}, context = null, { purpose = "primary" } = {}) {
  if (!context) {
    return { ...options };
  }
  const providerModel = String(context.providerModel || "").trim();
  const publicModelId = String(context.publicModelId || "agent-default").trim() || "agent-default";
  const metadata = {
    ...(options.metadata || {}),
    agent: context.runtimeAgentId || "main",
    session_key: taskModelSessionKey(context, purpose),
    task_model_id: publicModelId,
  };
  const next = {
    ...options,
    model: context.model || `openclaw/${context.runtimeAgentId || "main"}`,
    metadata,
  };
  if (providerModel) {
    next.providerModel = providerModel;
    next.selectedModel = publicModelId;
  } else {
    delete next.providerModel;
    delete next.selectedModel;
  }
  return next;
}

module.exports = {
  applyTaskModelContext,
  createTaskModelContext,
  taskModelSessionKey,
};
