const api = require("./apiService");

const STORE_KEY_PREFIX = "xhaus_fusion_artifacts_v2";

const FUSION_INTENT_PATTERN =
  /(app\s*fusion|appfusion|app\s*融合|洞悉|工作流|工作台|计划|规划|安排|行程|路线|导航|怎么去|打车|公交|地铁|开车|地图|预约|预定|订位|排队|取号|等位|比价|价格|预算|对比|比较|餐厅|地点|候选|清单|步骤|日程|提醒)/i;

const DOMAIN_RULES = [
  { type: "location", pattern: /(餐厅|饭店|吃饭|咖啡|酒吧|酒店|景点|影院|商场|地点|附近|周边|推荐|候选|聚餐|逛|玩)/i },
  { type: "navigation", pattern: /(路线|导航|怎么去|打车|公交|地铁|开车|地图|从.+到|出发|到达|目的地|通勤)/i },
  { type: "price_compare", pattern: /(比价|价格|预算|对比|比较|多少钱|便宜|花费|费用|人均|折扣|性价比)/i },
  { type: "reservation", pattern: /(预约|预定|订位|订座|订桌|有位|留座|帮我订|确认预订)/i },
  { type: "queue", pattern: /(排队|取号|等位|排号|叫号|候位)/i },
  { type: "schedule", pattern: /(日程|提醒|日历|几点|明天|今天|后天|周末|这周|下周|星期|行程|安排)/i },
];

const TYPE_META = {
  overview: { title: "计划概览", label: "需求理解", icon: "✦" },
  location: { title: "地点推荐", label: "地点与候选", icon: "⌖" },
  navigation: { title: "交通路线", label: "实时路线", icon: "➜" },
  price_compare: { title: "价格对比", label: "预算与比价", icon: "¥" },
  reservation: { title: "预约确认", label: "预约服务", icon: "◷" },
  queue: { title: "排队取号", label: "实时排队", icon: "≋" },
  schedule: { title: "日程安排", label: "时间与提醒", icon: "▣" },
  confirmation: { title: "确认计划", label: "最终确认", icon: "✓" },
  generic: { title: "任务整理", label: "执行步骤", icon: "•" },
};

function nowIso() {
  return new Date().toISOString();
}

function clone(value) {
  return value ? JSON.parse(JSON.stringify(value)) : value;
}

function storeKey() {
  const identity = api.getIdentity && api.getIdentity();
  const userId = identity && identity.user_id ? String(identity.user_id) : "anonymous";
  return `${STORE_KEY_PREFIX}:${encodeURIComponent(userId)}`;
}

function readStore() {
  try {
    const stored = wx.getStorageSync(storeKey());
    return stored && typeof stored === "object" ? stored : {};
  } catch (err) {
    return {};
  }
}

function writeStore(store) {
  try {
    wx.setStorageSync(storeKey(), store || {});
  } catch (err) {
    console.error("fusion_save_failed", err);
  }
}

function compactTitle(message) {
  const source = String(message || "")
    .replace(/^(请|麻烦|能不能|可以|帮我|请你)+/g, "")
    .replace(/[。！？!?]+$/g, "")
    .trim();
  if (!source) return "新的生活计划";
  const short = source.length > 18 ? `${source.slice(0, 18)}…` : source;
  return /(计划|规划|安排|行程)$/.test(short) ? short : `${short}计划`;
}

function uniqueDomains(message) {
  const domains = DOMAIN_RULES.filter((rule) => rule.pattern.test(String(message || ""))).map((rule) => rule.type);
  if (!domains.length) return ["location", "navigation", "schedule"];
  if (domains.length === 1 && /计划|规划|行程|安排/.test(String(message || ""))) {
    if (!domains.includes("navigation")) domains.push("navigation");
    if (!domains.includes("schedule")) domains.push("schedule");
  }
  return Array.from(new Set(domains));
}

function nodeFor(type, index, message) {
  const meta = TYPE_META[type] || TYPE_META.generic;
  return {
    id: `${type}_${index}`,
    type,
    title: meta.title,
    label: meta.label,
    icon: meta.icon,
    status: index === 1 ? "planning" : "pending",
    data: {
      request: String(message || ""),
      source: "等待数据接入",
      current: index === 1 ? `正在整理${meta.label}` : "等待上一步完成",
      next: "继续补全计划",
    },
    actions: [],
  };
}

function normalizeNode(node, index) {
  const type = node.type || "generic";
  const meta = TYPE_META[type] || TYPE_META.generic;
  return Object.assign({}, node, {
    id: String(node.id || `${type}_${index}`),
    type,
    title: node.title || meta.title,
    label: node.label || meta.label,
    icon: node.icon || meta.icon,
    status: node.status || "pending",
    data: node.data && typeof node.data === "object" ? node.data : {},
    actions: Array.isArray(node.actions) ? node.actions : [],
  });
}

function normalizeArtifact(payload, conversationId) {
  const artifact = payload && typeof payload === "object" ? payload : {};
  const nodes = (Array.isArray(artifact.nodes) ? artifact.nodes : []).map(normalizeNode);
  return Object.assign({}, artifact, {
    artifact_id: String(artifact.artifact_id || artifact.id || `fusion_${Date.now()}`),
    conversation_id: String(artifact.conversation_id || conversationId || ""),
    title: artifact.title || "App Fusion 计划",
    status: artifact.status || "planning",
    revision: Number(artifact.revision || 1),
    active_node_id: String(artifact.active_node_id || ""),
    primary_path: Array.isArray(artifact.primary_path) ? artifact.primary_path.map(String) : nodes.map((item) => item.id),
    nodes,
    edges: Array.isArray(artifact.edges) ? artifact.edges : [],
    updated_at: nowIso(),
  });
}

function saveArtifact(conversationId, payload) {
  if (!conversationId || !payload) return null;
  const store = readStore();
  const artifact = normalizeArtifact(payload, conversationId);
  store[conversationId] = artifact;
  writeStore(store);
  return clone(artifact);
}

function createArtifact({ conversationId, message }) {
  const id = `fusion_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const domains = uniqueDomains(message);
  const overview = {
    id: "overview",
    type: "overview",
    title: "计划概览",
    label: "需求理解",
    icon: "✦",
    status: "completed",
    data: { request: String(message || ""), source: "XHAUS 对话", current: "已识别规划任务", next: "整合相关服务" },
    actions: [],
  };
  const domainNodes = domains.map((type, index) => nodeFor(type, index + 1, message));
  const confirmation = {
    id: "confirmation",
    type: "confirmation",
    title: "确认计划",
    label: "最终确认",
    icon: "✓",
    status: "pending",
    data: { current: "等待计划整理完成", source: "用户确认" },
    actions: [{ id: "confirm-plan", type: "generic", label: "确认并保存计划", status: "waiting_confirmation" }],
  };
  const nodes = [overview].concat(domainNodes, confirmation);
  const artifact = {
    artifact_id: id,
    conversation_id: conversationId || "",
    title: compactTitle(message),
    status: "planning",
    revision: 1,
    active_node_id: domainNodes[0] ? domainNodes[0].id : confirmation.id,
    primary_path: nodes.map((item) => item.id),
    nodes,
    edges: nodes.slice(0, -1).map((item, index) => ({
      from: { node: item.id, port: "out" },
      to: { node: nodes[index + 1].id, port: "in" },
      relation: "then",
      label: "下一步",
    })),
    source_message: String(message || ""),
    created_at: nowIso(),
    updated_at: nowIso(),
    local_fallback: true,
  };
  saveArtifact(conversationId, artifact);
  return clone(artifact);
}

function getArtifact(conversationId) {
  const artifact = readStore()[conversationId];
  return artifact ? clone(artifact) : null;
}

function shouldTrigger(message, existingArtifact) {
  const text = String(message || "");
  if (/(关闭|收起|取消|不用|不要).{0,8}(工作台|fusion|计划|画布)/i.test(text)) return false;
  return FUSION_INTENT_PATTERN.test(text) || (!!existingArtifact && /(改|换|调整|继续|预算|时间|地点|路线|预约)/i.test(text));
}

function updateTaskPhase(conversationId, phase) {
  const artifact = getArtifact(conversationId);
  if (!artifact || !artifact.local_fallback) return artifact;
  const workNodes = (artifact.nodes || []).filter((item) => item.type !== "overview");
  if (phase === "first_token") {
    workNodes.forEach((node, index) => {
      node.status = index === 0 ? "completed" : index === 1 ? "planning" : "pending";
      node.data = Object.assign({}, node.data, {
        source: index === 0 ? "XHAUS 已返回" : node.data.source,
        current: index === 0 ? "已完成初步整理" : node.data.current,
      });
    });
  } else if (phase === "done") {
    const completeUntil = Math.max(1, Math.ceil(workNodes.length * 0.6));
    workNodes.forEach((node, index) => {
      node.status = index < completeUntil ? "completed" : index === completeUntil ? "waiting_confirmation" : "pending";
      node.data = Object.assign({}, node.data, {
        source: index < completeUntil ? "XHAUS 对话结果" : node.data.source,
        current: index < completeUntil ? "已整理" : index === completeUntil ? "等待确认" : node.data.current,
      });
    });
    artifact.status = workNodes.every((item) => item.status === "completed") ? "completed" : "waiting_confirmation";
  }
  const next = workNodes.find((item) => !["completed", "skipped"].includes(item.status));
  artifact.active_node_id = next ? next.id : "";
  artifact.revision = Number(artifact.revision || 0) + 1;
  return saveArtifact(conversationId, artifact);
}

function progressOf(artifact) {
  const visible = ((artifact && artifact.nodes) || []).filter((item) => item.type !== "overview");
  const completed = visible.filter((item) => ["completed", "skipped"].includes(String(item.status || ""))).length;
  const total = visible.length || 1;
  return { completed, total, percent: Math.round((completed / total) * 100) };
}

function confirmArtifact(conversationId) {
  const artifact = getArtifact(conversationId);
  if (!artifact) return null;
  artifact.status = "completed";
  artifact.active_node_id = "";
  artifact.nodes = (artifact.nodes || []).map((node) => Object.assign({}, node, {
    status: "completed",
    data: Object.assign({}, node.data || {}, { current: "已完成并保存" }),
  }));
  artifact.revision = Number(artifact.revision || 0) + 1;
  return saveArtifact(conversationId, artifact);
}

module.exports = {
  TYPE_META,
  confirmArtifact,
  createArtifact,
  getArtifact,
  normalizeArtifact,
  progressOf,
  saveArtifact,
  shouldTrigger,
  updateTaskPhase,
};
