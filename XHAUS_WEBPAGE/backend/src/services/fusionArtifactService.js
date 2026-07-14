const fs = require("fs");
const { EVENT_TYPES, isoNow } = require("../fusion/contracts");
const { cloneObject, normalizeAction, normalizeEdge, normalizeNode, normalizePatch, safeKey } = require("../fusion/validators");
const contextService = require("./fusionContextService");
const workspaceService = require("./fusionWorkspaceService");

const queues = new Map();

function enqueue(key, work) {
  const previous = queues.get(key) || Promise.resolve();
  const next = previous.catch(() => null).then(work);
  queues.set(
    key,
    next.finally(() => {
      if (queues.get(key) === next) {
        queues.delete(key);
      }
    }),
  );
  return next;
}

function queueKey(context = {}, artifactId = "") {
  const userId = workspaceService.resolveUserId(context);
  const conversationId = workspaceService.resolveConversationId(context);
  return `${userId}:${safeKey(conversationId, "conversation")}:${safeKey(artifactId, "active")}`;
}

function publicArtifact(artifact, options = {}) {
  if (!artifact) {
    return null;
  }
  return {
    artifact_id: artifact.artifact_id,
    conversation_id: artifact.conversation_id,
    task_id: artifact.task_id,
    user_id: artifact.user_id,
    title: artifact.title,
    status: artifact.status,
    revision: artifact.revision,
    auto_open: options.autoOpen !== undefined ? !!options.autoOpen : true,
    active_node_id: artifact.active_node_id || "",
    primary_path: artifact.primary_path || [],
    nodes: artifact.nodes || [],
    edges: artifact.edges || [],
    created_at: artifact.created_at,
    updated_at: artifact.updated_at,
  };
}

function fusionPatchEvent(artifact, options = {}) {
  return {
    type: EVENT_TYPES.FUSION_PATCH,
    payload: publicArtifact(artifact, options),
  };
}

function readConversationIndex(conversation) {
  const result = workspaceService.readJsonSafe(conversation.indexFile, {
    conversation_id: "",
    conversation_key: conversation.key,
    artifacts: [],
  });
  return result.value && typeof result.value === "object" ? result.value : { artifacts: [] };
}

async function writeConversationIndex(conversation, index) {
  const next = Object.assign({}, index, {
    conversation_key: conversation.key,
    updated_at: isoNow(),
  });
  await workspaceService.atomicWriteJson(conversation.indexFile, next);
}

function readActiveMeta(conversation) {
  const result = workspaceService.readJsonSafe(conversation.activeFile, null);
  return result.value && typeof result.value === "object" ? result.value : null;
}

function readArtifactFromMeta(conversation, meta) {
  if (!meta || !meta.activation_id) {
    return { artifact: null, paths: null, error: null };
  }
  const paths = workspaceService.activationPaths(conversation, meta.activation_id);
  const result = workspaceService.readJsonSafe(paths.artifactFile, null);
  return { artifact: result.value, paths, error: result.error };
}

async function writeActiveMeta(conversation, artifact, activation) {
  await workspaceService.atomicWriteJson(conversation.activeFile, {
    conversation_id: artifact.conversation_id,
    conversation_key: conversation.key,
    artifact_id: artifact.artifact_id,
    activation_id: activation.id,
    revision: artifact.revision,
    status: artifact.status,
    updated_at: artifact.updated_at,
  });
}

function initialArtifact({ userId, conversationId, taskId, patch }) {
  const now = isoNow();
  return {
    artifact_id: patch.artifact_id,
    conversation_id: String(conversationId || ""),
    task_id: String(taskId || patch.task_id || ""),
    user_id: userId,
    title: patch.title || "App Fusion",
    status: patch.status || "planning",
    revision: 0,
    active_node_id: patch.active_node_id || "",
    primary_path: patch.primary_path || [],
    nodes: [],
    edges: [],
    created_at: now,
    updated_at: now,
  };
}

function upsertNode(nodes, rawNode) {
  const nextNode = normalizeNode(rawNode, nodes.length);
  const index = nodes.findIndex((node) => node.id === nextNode.id);
  if (index >= 0) {
    nodes[index] = Object.assign({}, nodes[index], nextNode, {
      data: Object.assign({}, nodes[index].data || {}, nextNode.data || {}),
      actions: nextNode.actions.length ? nextNode.actions : nodes[index].actions || [],
    });
  } else {
    nodes.push(nextNode);
  }
}

function upsertEdge(edges, rawEdge) {
  const nextEdge = normalizeEdge(rawEdge, edges.length);
  const index = edges.findIndex((edge) => edge.id === nextEdge.id);
  if (index >= 0) {
    edges[index] = Object.assign({}, edges[index], nextEdge);
  } else {
    edges.push(nextEdge);
  }
}

function edgeMatches(edge, target) {
  if (target.id && edge.id === target.id) {
    return true;
  }
  return (
    edge.from?.node === target.from?.node &&
    edge.from?.port === target.from?.port &&
    edge.to?.node === target.to?.node &&
    edge.to?.port === target.to?.port &&
    edge.relation === target.relation
  );
}

function applyOperations(artifact, operations) {
  for (const operation of operations || []) {
    if (operation.op === "upsert_node") {
      upsertNode(artifact.nodes, operation.node || operation.value || {});
    } else if (operation.op === "patch_node_data") {
      const nodeId = safeKey(operation.node_id || operation.id, "");
      const node = artifact.nodes.find((item) => item.id === nodeId);
      if (node) {
        node.data = Object.assign({}, node.data || {}, cloneObject(operation.data || operation.patch));
        if (operation.status) {
          node.status = operation.status;
        }
      }
    } else if (operation.op === "remove_node") {
      const nodeId = safeKey(operation.node_id || operation.id, "");
      artifact.nodes = artifact.nodes.filter((node) => node.id !== nodeId);
      artifact.edges = artifact.edges.filter((edge) => edge.from?.node !== nodeId && edge.to?.node !== nodeId);
    } else if (operation.op === "upsert_edge") {
      upsertEdge(artifact.edges, operation.edge || operation.value || {});
    } else if (operation.op === "remove_edge") {
      const target = normalizeEdge(operation.edge || operation.value || operation, 0);
      artifact.edges = artifact.edges.filter((edge) => !edgeMatches(edge, target));
    } else if (operation.op === "set_artifact_status") {
      artifact.status = operation.status || artifact.status;
    } else if (operation.op === "set_active_node") {
      artifact.active_node_id = safeKey(operation.node_id || operation.id, "");
    }
  }
}

function applyPatchToArtifact(artifact, patch) {
  artifact.title = patch.title || artifact.title;
  artifact.status = patch.status || artifact.status;
  artifact.task_id = patch.task_id || artifact.task_id;
  artifact.active_node_id = patch.active_node_id || artifact.active_node_id || "";
  artifact.primary_path = patch.primary_path && patch.primary_path.length ? patch.primary_path : artifact.primary_path || [];
  for (const node of patch.nodes || []) {
    upsertNode(artifact.nodes, node);
  }
  for (const edge of patch.edges || []) {
    upsertEdge(artifact.edges, edge);
  }
  applyOperations(artifact, patch.operations);
}

function buildComponentCache(artifact, previous = {}) {
  const cache = Object.assign({}, previous);
  for (const node of artifact.nodes || []) {
    cache[node.id] = {
      type: node.type,
      title: node.title,
      status: node.status,
      data: node.data || {},
      updated_at: artifact.updated_at,
    };
  }
  return cache;
}

function ensureActivationFiles(activation) {
  workspaceService.ensureDir(activation.dir);
  for (const file of [activation.eventsFile, activation.actionsFile]) {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, "", "utf8");
    }
  }
}

async function persistArtifact({ workspace, conversation, activation, artifact, event, actionEvent }) {
  ensureActivationFiles(activation);
  artifact.updated_at = isoNow();
  await workspaceService.atomicWriteJson(activation.artifactFile, artifact);

  const existingCache = workspaceService.readJsonSafe(activation.componentCacheFile, {}).value || {};
  await workspaceService.atomicWriteJson(activation.componentCacheFile, buildComponentCache(artifact, existingCache));

  const summary = contextService.summarizeArtifact(artifact);
  await workspaceService.atomicWriteFile(activation.summaryFile, summary);
  await workspaceService.writeActiveContext(workspace, summary);

  if (event) {
    await workspaceService.appendNdjson(activation.eventsFile, event);
  }
  if (actionEvent) {
    await workspaceService.appendNdjson(activation.actionsFile, actionEvent);
  }
  await writeActiveMeta(conversation, artifact, activation);

  const index = readConversationIndex(conversation);
  const artifacts = Array.isArray(index.artifacts) ? index.artifacts.filter((item) => item.artifact_id !== artifact.artifact_id) : [];
  artifacts.unshift({
    artifact_id: artifact.artifact_id,
    activation_id: activation.id,
    title: artifact.title,
    status: artifact.status,
    revision: artifact.revision,
    updated_at: artifact.updated_at,
  });
  await writeConversationIndex(conversation, Object.assign({}, index, { artifacts: artifacts.slice(0, 50) }));
}

async function activeArtifactForContext(context = {}) {
  const workspace = await workspaceService.ensureWorkspace(context);
  const conversationId = workspaceService.resolveConversationId(context);
  const conversation = await workspaceService.ensureConversation(workspace, conversationId);
  const activeMeta = readActiveMeta(conversation);
  const { artifact, paths, error } = readArtifactFromMeta(conversation, activeMeta);
  return {
    workspace,
    conversation,
    activeMeta,
    activation: paths,
    artifact,
    error,
  };
}

async function getActiveArtifact(context = {}) {
  const result = await activeArtifactForContext(context);
  return {
    artifact: result.artifact,
    error: result.error,
    active: result.activeMeta,
  };
}

async function createOrUpdateArtifact(context = {}, rawPatch = {}) {
  const patch = normalizePatch(rawPatch);
  return enqueue(queueKey(context, patch.artifact_id), async () => {
    const workspace = await workspaceService.ensureWorkspace(context);
    const conversationId = patch.conversation_id || workspaceService.resolveConversationId(context);
    const conversation = await workspaceService.ensureConversation(workspace, conversationId);
    const activeMeta = readActiveMeta(conversation);
    const active = readArtifactFromMeta(conversation, activeMeta);

    let artifact = active.artifact && active.artifact.artifact_id === patch.artifact_id
      ? active.artifact
      : null;
    let activation = artifact && active.paths ? active.paths : null;
    if (!artifact) {
      activation = workspaceService.activationPaths(conversation, workspaceService.activationIdFor(patch.artifact_id));
      artifact = initialArtifact({
        userId: workspace.userId,
        conversationId,
        taskId: context.taskId || patch.task_id || "",
        patch,
      });
    }

    if (patch.expected_revision !== null && patch.expected_revision < artifact.revision) {
      const error = new Error("fusion_revision_conflict");
      error.code = "fusion_revision_conflict";
      error.current_revision = artifact.revision;
      throw error;
    }

    applyPatchToArtifact(artifact, patch);
    artifact.revision = Math.max(artifact.revision + 1, patch.revision || 0);
    artifact.user_id = workspace.userId;
    artifact.conversation_id = String(conversationId || "");
    artifact.task_id = context.taskId || patch.task_id || artifact.task_id || "";
    artifact.updated_at = isoNow();

    const event = fusionPatchEvent(artifact, { autoOpen: patch.auto_open });
    await persistArtifact({ workspace, conversation, activation, artifact, event });
    return {
      artifact,
      event,
      activation_id: activation.id,
    };
  });
}

function updateActionInNode(node, action) {
  const actions = Array.isArray(node.actions) ? node.actions.slice() : [];
  const index = actions.findIndex((item) => item.id === action.id);
  if (index >= 0) {
    actions[index] = Object.assign({}, actions[index], action);
  } else {
    actions.push(action);
  }
  node.actions = actions;
}

function isCompletedNode(node) {
  const status = String(node?.status || node?.data?.status || "").toLowerCase();
  return /completed|done|success|skipped|已完成|完成|成功|已跳过/.test(status);
}

function isWorkflowTaskNode(node) {
  const type = String(node?.type || node?.id || "");
  return !!node?.id && !["overview", "progress", "risk", "result"].includes(type);
}

function nextPendingNodeId(artifact) {
  const node = (artifact.nodes || []).find((item) => isWorkflowTaskNode(item) && !isCompletedNode(item));
  return node ? node.id : "";
}

function hasWaitingAction(artifact) {
  return (artifact.nodes || []).some((node) =>
    (node.actions || []).some((item) => item.status === "waiting_confirmation"),
  );
}

function markOverviewCompleteIfFinished(artifact) {
  if (nextPendingNodeId(artifact)) {
    return;
  }
  const overview = (artifact.nodes || []).find((node) => node.id === "overview" || node.type === "overview");
  if (!overview) {
    return;
  }
  overview.status = "completed";
  overview.data = Object.assign({}, overview.data || {}, {
    status: "completed",
    current: "全部任务已完成",
    next: "计划已结束，可查看各节点详情",
  });
}

async function executeAction(context = {}, rawAction = {}) {
  const action = normalizeAction(rawAction, { nodeId: rawAction.node_id || rawAction.nodeId });
  return enqueue(queueKey(context, rawAction.artifact_id || "active"), async () => {
    const active = await activeArtifactForContext(context);
    if (!active.artifact || (rawAction.artifact_id && active.artifact.artifact_id !== rawAction.artifact_id)) {
      const error = new Error("fusion_artifact_not_found");
      error.code = "fusion_artifact_not_found";
      throw error;
    }

    const artifact = active.artifact;
    const expectedRevision = Number(rawAction.expected_revision);
    if (Number.isFinite(expectedRevision) && expectedRevision < artifact.revision) {
      const error = new Error("fusion_revision_conflict");
      error.code = "fusion_revision_conflict";
      error.current_revision = artifact.revision;
      throw error;
    }

    const now = isoNow();
    const actionEvent = Object.assign({}, action, {
      artifact_id: artifact.artifact_id,
      node_id: safeKey(action.node_id || rawAction.node_id || rawAction.nodeId, ""),
      status: "completed",
      created_at: rawAction.created_at || now,
      updated_at: now,
      result: {
        ok: true,
        source: "local_action",
        message: "Fusion 操作已完成。",
      },
    });

    const targetNode = artifact.nodes.find((node) => node.id === actionEvent.node_id);
    if (targetNode) {
      targetNode.status = "completed";
      targetNode.data = Object.assign({}, targetNode.data || {}, {
        action_status: actionEvent.status,
        action_result: actionEvent.result.message,
      });
      updateActionInNode(targetNode, actionEvent);
    }

    const nextActiveId = nextPendingNodeId(artifact);
    artifact.active_node_id = nextActiveId;
    markOverviewCompleteIfFinished(artifact);
    artifact.status = hasWaitingAction(artifact)
      ? "waiting_confirmation"
      : nextActiveId
        ? "planning"
        : "completed";
    artifact.revision += 1;
    artifact.updated_at = now;

    const event = fusionPatchEvent(artifact, { autoOpen: true });
    await persistArtifact({
      workspace: active.workspace,
      conversation: active.conversation,
      activation: active.activation,
      artifact,
      event,
      actionEvent,
    });
    return {
      action: actionEvent,
      artifact,
      event,
    };
  });
}

module.exports = {
  createOrUpdateArtifact,
  executeAction,
  getActiveArtifact,
  publicArtifact,
};
