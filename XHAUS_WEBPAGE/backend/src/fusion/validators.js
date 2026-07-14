const crypto = require("crypto");
const {
  ACTION_STATUSES,
  ACTION_TYPES,
  ARTIFACT_STATUSES,
  DEFAULT_PORTS,
  NODE_STATUSES,
  NODE_TYPES,
  PATCH_OPERATIONS,
  PORTS,
  RELATION_TYPES,
} = require("./contracts");
const { nodeMeta } = require("./nodeTypes");

function safeKey(value, fallback = "item") {
  const key = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96);
  return key || fallback;
}

function stableHash(value, length = 12) {
  return crypto.createHash("sha1").update(String(value || "")).digest("hex").slice(0, length);
}

function safeId(value, prefix) {
  const key = safeKey(value, "");
  if (key) {
    return key;
  }
  return `${prefix}_${stableHash(`${prefix}:${Date.now()}:${Math.random()}`)}`;
}

function safePort(value, fallback = "in") {
  return PORTS.includes(value) ? value : fallback;
}

function safeStatus(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function cloneObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return JSON.parse(JSON.stringify(value));
}

function clampNumber(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, numeric));
}

function normalizePosition(position, index = 0) {
  const source = position && typeof position === "object" ? position : {};
  const x = Number.isFinite(Number(source.x)) ? Number(source.x) : 32 + (index % 2) * 260;
  const y = Number.isFinite(Number(source.y)) ? Number(source.y) : 32 + Math.floor(index / 2) * 180;
  return { x, y };
}

function normalizeNode(rawNode, index = 0) {
  const source = rawNode && typeof rawNode === "object" ? rawNode : {};
  const type = NODE_TYPES.includes(source.type) ? source.type : "generic";
  const meta = nodeMeta(type);
  const id = safeId(source.id || `${type}_${index + 1}`, "node");
  const actions = Array.isArray(source.actions)
    ? source.actions.map((action, actionIndex) => normalizeAction(action, { nodeId: id, index: actionIndex }))
    : [];
  return {
    id,
    type,
    title: String(source.title || meta.label || "Fusion Node").slice(0, 120),
    status: safeStatus(source.status, NODE_STATUSES, source.status ? "ready" : "draft"),
    ports: Object.assign({}, DEFAULT_PORTS, cloneObject(source.ports)),
    position: normalizePosition(source.position, index),
    data: cloneObject(source.data),
    actions,
    theme: source.theme || meta.theme,
    group_id: safeKey(source.group_id || source.groupId || "", ""),
    focus_rank: clampNumber(source.focus_rank ?? source.focusRank, 0, 999, index),
    focus_default: source.focus_default !== false && source.focusDefault !== false,
  };
}

function relationPriority(relation) {
  return {
    then: 100,
    confirm_before: 94,
    depends_on: 78,
    compare: 64,
    parallel: 58,
    alternative: 54,
    data_source: 40,
    fallback: 30,
  }[relation] || 50;
}

function normalizeEdge(rawEdge, index = 0) {
  const source = rawEdge && typeof rawEdge === "object" ? rawEdge : {};
  const from = source.from && typeof source.from === "object" ? source.from : {};
  const to = source.to && typeof source.to === "object" ? source.to : {};
  const relation = RELATION_TYPES.includes(source.relation) ? source.relation : "then";
  const priority = clampNumber(source.priority, 0, 999, relationPriority(relation));
  return {
    id: safeId(source.id || `edge_${from.node || "from"}_${to.node || "to"}_${relation}_${index}`, "edge"),
    from: {
      node: safeId(from.node, "node"),
      port: safePort(from.port, "out"),
    },
    to: {
      node: safeId(to.node, "node"),
      port: safePort(to.port, "in"),
    },
    relation,
    label: source.label ? String(source.label).slice(0, 120) : "",
    priority,
    visible_default: source.visible_default !== false && source.visibleDefault !== false,
  };
}

function normalizeAction(rawAction, options = {}) {
  const source = rawAction && typeof rawAction === "object" ? rawAction : {};
  const actionType = ACTION_TYPES.includes(source.type) ? source.type : "generic";
  const nodeId = safeKey(source.node_id || source.nodeId || options.nodeId || "", "");
  return {
    id: safeId(source.id || `${actionType}_${nodeId || options.index || 0}`, "action"),
    type: actionType,
    label: String(source.label || source.title || "Confirm").slice(0, 80),
    status: safeStatus(source.status, ACTION_STATUSES, "waiting_confirmation"),
    node_id: nodeId,
    requires_confirmation: source.requires_confirmation !== false,
    payload: cloneObject(source.payload),
    result: cloneObject(source.result),
  };
}

function normalizePatch(rawPatch = {}) {
  const source = rawPatch && typeof rawPatch === "object" ? rawPatch : {};
  const artifactId = safeId(source.artifact_id || source.id, "fusion");
  const operations = Array.isArray(source.operations)
    ? source.operations
        .filter((operation) => operation && PATCH_OPERATIONS.includes(operation.op))
        .map((operation) => Object.assign({}, operation))
    : [];
  return {
    artifact_id: artifactId,
    conversation_id: source.conversation_id ? safeKey(source.conversation_id, "") : "",
    task_id: source.task_id ? safeKey(source.task_id, "") : "",
    title: String(source.title || "App Fusion").slice(0, 140),
    status: safeStatus(source.status, ARTIFACT_STATUSES, "planning"),
    revision: Number.isFinite(Number(source.revision)) ? Number(source.revision) : null,
    expected_revision: Number.isFinite(Number(source.expected_revision)) ? Number(source.expected_revision) : null,
    auto_open: source.auto_open !== false,
    active_node_id: source.active_node_id ? safeKey(source.active_node_id, "") : "",
    primary_path: Array.isArray(source.primary_path)
      ? source.primary_path.map((id) => safeKey(id, "")).filter(Boolean).slice(0, 24)
      : Array.isArray(source.primary_path_ids)
        ? source.primary_path_ids.map((id) => safeKey(id, "")).filter(Boolean).slice(0, 24)
        : [],
    nodes: Array.isArray(source.nodes) ? source.nodes.map(normalizeNode) : [],
    edges: Array.isArray(source.edges) ? source.edges.map(normalizeEdge) : [],
    operations,
    adapter_requests: Array.isArray(source.adapter_requests) ? source.adapter_requests.map(cloneObject) : [],
  };
}

module.exports = {
  cloneObject,
  normalizeAction,
  normalizeEdge,
  normalizeNode,
  normalizePatch,
  safeId,
  safeKey,
  safePort,
  stableHash,
};
