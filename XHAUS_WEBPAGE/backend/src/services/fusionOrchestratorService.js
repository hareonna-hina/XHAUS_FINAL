const crypto = require("crypto");
const { RELATION_TYPES, isoNow } = require("../fusion/contracts");
const { normalizePatch, stableHash } = require("../fusion/validators");
const openclawClient = require("./openclawClient");
const navigationAdapter = require("./adapters/navigationAdapter");
const priceAdapter = require("./adapters/priceAdapter");
const reservationAdapter = require("./adapters/reservationAdapter");
const queueAdapter = require("./adapters/queueAdapter");
const scheduleAdapter = require("./adapters/scheduleAdapter");
const { applyTaskModelContext } = require("./llm/taskModelContext");

const FUSION_INTENT_PATTERN =
  /(计划|规划|安排|行程|路线|导航|怎么去|打车|公交|公共交通|地铁|开车|高德|地图|预约|预定|订位|排队|取号|等位|比价|价格|预算|对比|比较|餐厅|地点|候选|清单|步骤|执行顺序|日程|提醒)/i;
const CLOSE_PATTERN = /(关闭|收起|取消|不用|不要).{0,8}(工作台|fusion|计划|画布)/i;
const UPDATE_PATTERN = /(改成|换成|调整|不要|改为|增加|减少|预算|人数|时间|地点|约束|继续|刚才|上面|这个计划)/i;
const CONTEXT_PLANNING_PATTERN =
  /(帮我|我想|想要|打算|准备|需要|适合|推荐|附近|周边|今晚|明天|后天|周末|这周|下周|带.+去|和.+一起|先.+再|然后|之后|顺便|人均|预算|几个人|几点|哪里|从.+到|到.+后|有没有.+推荐)/i;
const MULTI_STEP_PATTERN = /(先.+再|然后|之后|接着|顺便|到.+后|吃完|结束后|如果.+就|A.+B|两个方案|备选|候选|比较.+再)/i;
const LOW_CONTEXT_PATTERN = /(是什么|为什么|解释一下|翻译|润色|写一段|代码|报错|bug|历史|定义|概念)/i;
const CONCRETE_DECISION_PATTERN = /(就(去|吃|选|定|订)|决定|定了|选了|选择|改去|换成|确认).{1,28}/i;
const PLAN_CONTINUATION_PATTERN =
  /(改|修改|换|调整|提前|推迟|延后|晚点|早点|继续|刚才|上面|这个|那个|这家|那家|第一家|第二家|第三家|第\d+家|时间|几点|今天|今晚|明天|明晚|后天|后晚|周[一二三四五六日天]|星期[一二三四五六日天]|预算|人均|\d+\s*(元|块|人|位|个人)|排队|取号|等位|预约|预定|订位|订座|订桌|日程|提醒|打车|公交|地铁|路线|导航)/i;
const TIME_PATTERN = /(今天|今晚|明天|明晚|后天|后晚|周[一二三四五六日天]|星期[一二三四五六日天])?[^，。,.\n]*(\d{1,2})\s*[点:：]\s*(\d{0,2})?/i;
const CHINESE_TIME_PATTERN = /(今天|今晚|明天|明晚|后天|后晚|周[一二三四五六日天]|星期[一二三四五六日天])?[^，。,.\n]*[一二三四五六七八九十两]{1,3}\s*点(?:半|[一二三四五六]十?分?)?/i;
const ORDINAL_SELECTIONS = [
  ["第一", "第1", "1号", "1家"],
  ["第二", "第2", "2号", "2家"],
  ["第三", "第3", "3号", "3家"],
  ["第四", "第4", "4号", "4家"],
  ["第五", "第5", "5号", "5家"],
];
const ROUTE_PLACEHOLDERS = new Set([
  "当前位置",
  "目的地",
  "起点",
  "终点",
  "起点待确认",
  "终点待确认",
  "起点待补充",
  "终点待补充",
  "待确认",
  "",
]);
const ROUTE_ERROR_HINTS = [
  "ENGINE_RESPONSE_DATA_ERROR",
  "ERROR",
  "FAILED",
  "NOT_FOUND",
  "INVALID",
];
const CAUSAL_RELATIONS = new Set(["depends_on", "data_source", "fallback"]);
const DOMAIN_RULES = [
  {
    type: "location",
    pattern: /(餐厅|饭店|吃饭|吃点|喝点|咖啡|酒吧|酒店|景点|影院|商场|地点|附近|周边|推荐|候选|约会|聚餐|逛|玩|去哪)/i,
    skills: ["food-guide", "entertainment-scout"],
  },
  {
    type: "navigation",
    pattern: /(路线|导航|怎么去|打车|公交|地铁|开车|高德|地图|从.+到|出发|到达|起点|终点|目的地|路上|通勤|过去|接送)/i,
    skills: ["mobility-planner"],
  },
  {
    type: "price_compare",
    pattern: /(比价|价格|预算|对比|比较|多少钱|便宜|贵|花费|费用|人均|折扣|券|性价比)/i,
    skills: [],
  },
  {
    type: "reservation",
    pattern: /(预约|预定|订位|订座|订桌|有位|留座|打电话|帮我订|确认预订)/i,
    skills: ["food-guide"],
  },
  {
    type: "queue",
    pattern: /(排队|取号|等位|排号|叫号|候位)/i,
    skills: [],
  },
  {
    type: "schedule",
    pattern: /(日程|提醒|日历|几点|明天|今天|后天|周|星期|行程|安排到|加到|别忘了|闹钟)/i,
    skills: [],
  },
];

function stableId(prefix, seed) {
  const hash = crypto.createHash("sha1").update(String(seed || Date.now())).digest("hex").slice(0, 10);
  return `${prefix}_${hash}`;
}

function compact(value, fallback = "") {
  return String(value || fallback).trim();
}

function hasAny(text, pattern) {
  return pattern.test(String(text || ""));
}

function firstJsonObject(text) {
  const value = String(text || "");
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    return JSON.parse(value.slice(start, end + 1));
  } catch (err) {
    return null;
  }
}

function skillResultData(skillContext) {
  if (!skillContext || typeof skillContext !== "object") {
    return {};
  }
  return firstJsonObject(skillContext.prompt) || firstJsonObject(skillContext.reply) || {};
}

function historyText(history, limit = 8) {
  return (Array.isArray(history) ? history : [])
    .slice(-limit)
    .map((item) => {
      if (!item) return "";
      return item.content || item.text || item.message || "";
    })
    .filter(Boolean)
    .join("\n");
}

function skillSummary(skillContext) {
  if (!skillContext || typeof skillContext !== "object") {
    return "";
  }
  return [
    skillContext.skill || "",
    typeof skillContext.prompt === "string" ? skillContext.prompt : "",
    typeof skillContext.reply === "string" ? skillContext.reply : "",
    JSON.stringify(skillResultData(skillContext)).slice(0, 1200),
  ]
    .filter(Boolean)
    .join("\n");
}

function uniqueList(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

function domainMatches(text, skillContext) {
  const value = String(text || "");
  const skill = skillContext && skillContext.skill ? String(skillContext.skill) : "";
  return DOMAIN_RULES
    .filter((rule) => rule.pattern.test(value) || (skill && rule.skills.includes(skill)))
    .map((rule) => rule.type);
}

function existingNodeTypes(existingArtifact) {
  return new Set((existingArtifact?.nodes || []).map((nodeItem) => nodeItem.type || nodeItem.id).filter(Boolean));
}

function artifactIsPlanning(existingArtifact) {
  if (!existingArtifact || !Array.isArray(existingArtifact.nodes) || !existingArtifact.nodes.length) {
    return false;
  }
  return !["closed", "completed", "failed"].includes(String(existingArtifact.status || "").toLowerCase());
}

function activeExistingNode(existingArtifact) {
  const nodes = Array.isArray(existingArtifact?.nodes) ? existingArtifact.nodes : [];
  const activeId = String(existingArtifact?.active_node_id || "");
  return nodes.find((item) => String(item.id || "") === activeId) || null;
}

function existingNodeByType(existingArtifact, type) {
  return (existingArtifact?.nodes || []).find((item) => item && (item.type === type || item.id === type)) || null;
}

function shouldContinueExistingPlan(message, assessment, existingArtifact) {
  const text = String(message || "");
  if (!artifactIsPlanning(existingArtifact) || CLOSE_PATTERN.test(text)) {
    return false;
  }
  if (assessment.currentDomains.length || UPDATE_PATTERN.test(text) || CONCRETE_DECISION_PATTERN.test(text)) {
    return true;
  }
  if (PLAN_CONTINUATION_PATTERN.test(text)) {
    return !LOW_CONTEXT_PATTERN.test(text);
  }
  return false;
}

function countConstraintSlots(text) {
  const value = String(text || "");
  return [
    /(今晚|明天|后天|周末|这周|下周|\d{1,2}[点:：]|\d{1,2}:\d{2})/.test(value),
    /(预算|人均|价格|便宜|贵|\d+\s*元)/.test(value),
    /(几个人|人数|\d+\s*人|朋友|同事|家人|对象)/.test(value),
    /(附近|周边|从.+到|在.+附近|去.+|到.+)/.test(value),
    /(不要|偏好|清淡|安静|热闹|快一点|少走路|开车|公交|地铁|打车)/.test(value),
    CONCRETE_DECISION_PATTERN.test(value),
  ].filter(Boolean).length;
}

function assessFusionContext(input = {}) {
  const message = String(input.message || "");
  const skillContext = input.skillContext || null;
  const existingArtifact = input.existingArtifact || null;
  const recent = historyText(input.history);
  const skillText = skillSummary(skillContext);
  const activeContext = String(input.activeContext || "");
  const contextText = [recent, activeContext, message, skillText].filter(Boolean).join("\n");
  const currentDomains = domainMatches([message, skillText].join("\n"), skillContext);
  const contextDomains = domainMatches(contextText, skillContext);
  const slotCount = countConstraintSlots(contextText);

  let score = 0;
  const reasons = [];
  if (FUSION_INTENT_PATTERN.test(message)) {
    score += 4;
    reasons.push("explicit_planning_word");
  }
  if (currentDomains.length) {
    score += Math.min(4, currentDomains.length + 2);
    reasons.push(`current_domains:${currentDomains.join(",")}`);
  }
  if (uniqueList(contextDomains).length >= 2) {
    score += 3;
    reasons.push("cross_turn_domain_mix");
  }
  if (CONTEXT_PLANNING_PATTERN.test(message)) {
    score += 2;
    reasons.push("planning_context_language");
  }
  if (MULTI_STEP_PATTERN.test(contextText)) {
    score += 2;
    reasons.push("multi_step_context");
  }
  if (slotCount >= 2) {
    score += 2;
    reasons.push("enough_constraints");
  }
  if (skillContext && ["food-guide", "mobility-planner", "entertainment-scout"].includes(String(skillContext.skill || ""))) {
    score += 3;
    reasons.push(`skill:${skillContext.skill}`);
  }
  if (existingArtifact && UPDATE_PATTERN.test(message)) {
    score += 4;
    reasons.push("artifact_update_language");
  }
  if (existingArtifact && currentDomains.length) {
    score += 2;
    reasons.push("artifact_domain_update");
  }
  if (!currentDomains.length && LOW_CONTEXT_PATTERN.test(message) && score < 6) {
    score -= 3;
    reasons.push("low_planning_context");
  }

  const domains = uniqueList([...currentDomains, ...contextDomains]);
  return {
    score,
    reasons,
    domains,
    currentDomains: uniqueList(currentDomains),
    contextText,
    slotCount,
    shouldPlan: !!existingArtifact ? score >= 3 : score >= 5,
  };
}

function decisionFor(message, skillContext, existingArtifact, input = {}) {
  const text = String(message || "");
  if (CLOSE_PATTERN.test(text)) {
    return "close";
  }
  const assessment = assessFusionContext(Object.assign({}, input, {
    message,
    skillContext,
    existingArtifact,
  }));
  if (shouldContinueExistingPlan(text, assessment, existingArtifact)) {
    return "update";
  }
  if (assessment.shouldPlan) {
    return existingArtifact ? "update" : "create";
  }
  return "ignore";
}

function chatContent(response) {
  return response?.choices?.[0]?.message?.content || response?.choices?.[0]?.text || "";
}

function extractTitle(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return "App Fusion Plan";
  }
  return trimmed.slice(0, 24);
}

function focusGroupFor(type) {
  if (type === "risk") return "checks";
  if (type === "progress" || type === "result") return "status";
  if (["location", "price_compare"].includes(type)) return "options";
  if (["reservation", "queue", "schedule", "confirmation"].includes(type)) return "actions";
  return "primary";
}

function node(id, type, title, status, data = {}, actions = [], options = {}) {
  return {
    id,
    type,
    title,
    status,
    ports: {
      in: "Input",
      out: "Next",
      aux: "Context",
    },
    data,
    actions,
    group_id: options.group_id || focusGroupFor(type),
    focus_rank: Number.isFinite(Number(options.focus_rank)) ? Number(options.focus_rank) : 50,
    focus_default: options.focus_default !== false,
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

function edge(fromNode, toNode, relation = "then", label = "", options = {}) {
  return {
    id: `edge_${fromNode}_${toNode}_${relation}`,
    from: { node: fromNode, port: "out" },
    to: { node: toNode, port: "in" },
    relation,
    label,
    priority: Number.isFinite(Number(options.priority)) ? Number(options.priority) : relationPriority(relation),
    visible_default: options.visible_default !== false,
  };
}

function relationFor(fromType, toType, fallback = "then") {
  if (fromType === "overview" && ["location", "navigation", "price_compare", "reservation", "queue", "schedule", "risk"].includes(toType)) {
    return "depends_on";
  }
  if (toType === "risk") {
    return "data_source";
  }
  if (toType === "reservation" || toType === "queue" || toType === "schedule") {
    return "then";
  }
  return RELATION_TYPES.includes(fallback) ? fallback : "then";
}

function edgeBetween(nodes, fromNode, toNode, fallback = "then", label = "") {
  const fromType = nodes.find((item) => item.id === fromNode)?.type || fromNode;
  const toType = nodes.find((item) => item.id === toNode)?.type || toNode;
  const relation = relationFor(fromType, toType, fallback);
  return edge(fromNode, toNode, relation, label || (CAUSAL_RELATIONS.has(relation) ? "因果" : "下一步"), {
    priority: toType === "risk" ? 34 : relationPriority(relation),
    visible_default: toType !== "risk",
  });
}

function demoNotice(adapterResult) {
  if (!adapterResult) {
    return "";
  }
  if (adapterResult.source === "waiting_confirmation") {
    return "等待补充信息";
  }
  if (adapterResult.source === "error") {
    return "服务异常";
  }
  if (adapterResult.source === "unavailable") {
    return "服务未接入";
  }
  if (adapterResult.source === "live") {
    return "实时数据";
  }
  return compact(adapterResult.source, "实时数据");
}

function reservationAction(nodeId) {
  return {
    id: `action_${nodeId}_confirm`,
    type: "reservation",
    label: "确认预约",
    status: "waiting_confirmation",
    node_id: nodeId,
    requires_confirmation: true,
  };
}

function queueAction(nodeId) {
  return {
    id: `action_${nodeId}_queue`,
    type: "queue",
    label: "加入排队",
    status: "waiting_confirmation",
    node_id: nodeId,
    requires_confirmation: true,
  };
}

function scheduleAction(nodeId) {
  return {
    id: `action_${nodeId}_schedule`,
    type: "schedule_update",
    label: "加入日程",
    status: "waiting_confirmation",
    node_id: nodeId,
    requires_confirmation: true,
  };
}

function rideHailingAction(nodeId) {
  return {
    id: `action_${nodeId}_taxi`,
    type: "ride_hailing",
    label: "确认打车",
    status: "waiting_confirmation",
    node_id: nodeId,
    requires_confirmation: true,
  };
}

function structuredCandidateLocations(skillData) {
  if (Array.isArray(skillData.locations)) {
    return skillData.locations.slice(0, 5);
  }
  if (Array.isArray(skillData.restaurants)) {
    return skillData.restaurants.slice(0, 5);
  }
  if (Array.isArray(skillData.options)) {
    return skillData.options.slice(0, 5);
  }
  return [];
}

function cleanButlerCandidateName(line) {
  const value = String(line || "");
  const boldName = value.match(/\*\*([^*\n]+)\*\*/);
  if (boldName) {
    return compact(boldName[1]);
  }
  const cells = value
    .split("|")
    .map((cell) => cell.replace(/\*\*/g, "").trim())
    .filter(Boolean);
  const ratingIndex = cells.findIndex((cell) => /(?:⭐|★)?\s*\d(?:\.\d)?/.test(cell));
  const rawName = ratingIndex > 0
    ? cells.slice(0, ratingIndex).reverse().find((cell) => !/^#?$/.test(cell) && !/^\d+$/.test(cell))
    : value
      .replace(/^\s*(?:[-*]\s*)?(?:\d+|[一二三四五六七八九十]+)[.、]\s*/, "")
      .split(/(?:⭐|★)\s*\d/)[0];
  return compact(rawName)
    .replace(/^[|\s]+|[|\s]+$/g, "")
    .replace(/[（(][^）)]*[）)]\s*$/, "")
    .trim();
}

function butlerReplyCandidates(history = []) {
  const candidates = [];
  const seen = new Set();
  const messages = (Array.isArray(history) ? history : []).slice(-8).reverse();
  for (const message of messages) {
    if (!message || String(message.role || "") !== "assistant") {
      continue;
    }
    const lines = String(message.content || message.text || message.message || "").split(/\r?\n/);
    const replyCandidates = [];
    for (const line of lines) {
      const ratingMatch = line.match(/(?:⭐|★)\s*(\d(?:\.\d)?)/);
      const priceMatch = line.match(/(?:人均\s*)?[¥￥]\s*(\d+(?:\.\d+)?)/);
      if (!ratingMatch || !priceMatch || /^\s*\|?\s*:?-{2,}/.test(line)) {
        continue;
      }
      const name = cleanButlerCandidateName(line);
      if (!name || /^(餐厅|地点|名称|评分|人均|价格)$/.test(name)) {
        continue;
      }
      const reasonMatch = line.match(/[—–-]\s*([^|\n]+?)\s*\|?\s*$/);
      const categoryMatch = line.match(/\*\*[^*]+\*\*[（(]([^）)]+)[）)]/);
      replyCandidates.push({
        name,
        rating: Number(ratingMatch[1]),
        pricePerPerson: Number(priceMatch[1]),
        price: `人均 ¥${Number(priceMatch[1])}`,
        category: categoryMatch ? compact(categoryMatch[1]) : "",
        reason: reasonMatch ? compact(reasonMatch[1]) : "管家推荐",
        source: "管家回复",
      });
    }
    for (const candidate of replyCandidates) {
      const key = candidate.name.replace(/[\s·（）()]/g, "").toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push(candidate);
      }
      if (candidates.length >= 5) {
        return candidates;
      }
    }
  }
  return candidates;
}

function candidateLocations(skillData, history = []) {
  const structured = structuredCandidateLocations(skillData);
  return structured.length ? structured : butlerReplyCandidates(history);
}

function normalizeRoutePlace(value) {
  const trimChars = new Set([" ", "\t", "\n", "\r", ",", ".", "!", "?", ":", "：", "，", "。", "！", "？", "、"]);
  const raw = String(value || "");
  let start = 0;
  let end = raw.length;
  while (start < end && trimChars.has(raw[start])) {
    start += 1;
  }
  while (end > start && trimChars.has(raw[end - 1])) {
    end -= 1;
  }
  return raw.slice(start, end).trim();
}

function hasAlphaNumericOrCjk(text) {
  for (const char of String(text || "")) {
    const code = char.codePointAt(0);
    if (!Number.isFinite(code)) continue;
    if (
      (code >= 48 && code <= 57)
      || (code >= 65 && code <= 90)
      || (code >= 97 && code <= 122)
      || (code >= 0x4e00 && code <= 0x9fff)
    ) {
      return true;
    }
  }
  return false;
}

function isLikelyRoutePlace(value) {
  const text = normalizeRoutePlace(value);
  if (!text || ROUTE_PLACEHOLDERS.has(text)) {
    return false;
  }
  const upper = text.toUpperCase();
  if (ROUTE_ERROR_HINTS.some((hint) => upper.includes(hint))) {
    return false;
  }
  if (!hasAlphaNumericOrCjk(text)) {
    return false;
  }
  let allDigits = true;
  for (const char of text) {
    if (char < "0" || char > "9") {
      allDigits = false;
      break;
    }
  }
  return text.length >= 2 && !allDigits;
}

function usableRoutePlace(value) {
  const text = normalizeRoutePlace(value);
  return isLikelyRoutePlace(text) ? text : "";
}

function extractNavigationFromSkillData(skillData = {}) {
  const source = skillData && typeof skillData === "object" ? skillData : {};
  const route = source.route && typeof source.route === "object" ? source.route : source;
  const from = normalizeRoutePlace(route.from || route.origin || route.start || route.start_location || route.departure || "");
  const to = normalizeRoutePlace(route.to || route.destination || route.end || route.end_location || route.arrival || "");
  return {
    from: isLikelyRoutePlace(from) ? from : "",
    to: isLikelyRoutePlace(to) ? to : "",
  };
}

function parseRouteUpdateFlag(value) {
  if (value === true || value === 1 || value === "1") return true;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    return text === "true" || text === "yes" || text === "y";
  }
  return false;
}

function extractNavigationFromLlmPayload(payload) {
  const source = payload && typeof payload === "object" ? payload : {};
  const route = source.route && typeof source.route === "object" ? source.route : source;
  const from = normalizeRoutePlace(route.from || route.origin || route.start || "");
  const to = normalizeRoutePlace(route.to || route.destination || route.end || "");
  return {
    from: isLikelyRoutePlace(from) ? from : "",
    to: isLikelyRoutePlace(to) ? to : "",
    hasSignal: parseRouteUpdateFlag(
      source.has_route_update ?? source.has_update ?? source.route_changed ?? source.changed ?? source.should_update,
    ) || !!(from || to),
    reason: compact(source.reason || source.note || source.analysis || ""),
  };
}

function existingNavigationData(existingArtifact = null) {
  const node = (existingArtifact?.nodes || []).find(
    (item) => item && (item.type === "navigation" || item.id === "navigation"),
  );
  return node && node.data && typeof node.data === "object" ? node.data : {};
}

function defaultNavigationRoute(skillData, existingArtifact) {
  const skillRoute = extractNavigationFromSkillData(skillData);
  const existingData = existingNavigationData(existingArtifact);
  const existingFrom = normalizeRoutePlace(existingData.from || existingData.origin || existingData.start || "");
  const existingTo = normalizeRoutePlace(existingData.to || existingData.destination || existingData.end || "");
  return {
    from: isLikelyRoutePlace(existingFrom) ? existingFrom : skillRoute.from || "",
    to: isLikelyRoutePlace(existingTo) ? existingTo : skillRoute.to || "",
    hasMessageSignal: false,
    routeChanged: false,
    error: "",
    reason: "",
  };
}

function messageNavigationRoute(input = {}) {
  return navigationAdapter.parseRouteHint({
    text: input.message || "",
    message: input.message || "",
    query: input.message || "",
  });
}

function fusionAiTimeoutMs() {
  const configured = Number.parseInt(process.env.FUSION_AI_PLANNER_TIMEOUT_MS || "2500", 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 2500;
}

function fusionModelOptions(input, purpose, options) {
  if (input?.taskModelContext) {
    return applyTaskModelContext(options, input.taskModelContext, { purpose });
  }
  return {
    ...options,
    model: process.env.FUSION_AI_MODEL || `openclaw/${input?.runtimeAgentId || "main"}`,
    metadata: {
      ...(options.metadata || {}),
      agent: input?.runtimeAgentId || "main",
      task_model_id: process.env.FUSION_AI_MODEL || "agent-default",
    },
  };
}

async function fusionAiChatCompletions(input, purpose, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), fusionAiTimeoutMs());
  let streamedText = "";
  const onDelta = options.onDelta;
  try {
    const response = await openclawClient.chatCompletions(fusionModelOptions(input, purpose, Object.assign({}, options, {
      signal: controller.signal,
      onDelta(chunk, event) {
        streamedText += String(chunk || "");
        if (onDelta) {
          onDelta(chunk, event);
        }
      },
    })));
    if (!response && streamedText) {
      return {
        choices: [{ message: { content: streamedText } }],
      };
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveNavigationRoute(input, skillData, existingArtifact) {
  const existingData = existingNavigationData(existingArtifact);
  const skillRoute = extractNavigationFromSkillData(skillData);
  const messageRoute = messageNavigationRoute(input);
  const existingFrom = normalizeRoutePlace(existingData.from || existingData.origin || existingData.start || skillRoute.from || messageRoute.from || "");
  const existingTo = normalizeRoutePlace(existingData.to || existingData.destination || existingData.end || skillRoute.to || messageRoute.to || "");
  const fallbackFrom = isLikelyRoutePlace(existingFrom) ? existingFrom : (skillRoute.from || "");
  const fallbackTo = isLikelyRoutePlace(existingTo) ? existingTo : (skillRoute.to || "");
  try {
    let streamedText = "";
    const response = await fusionAiChatCompletions(input, "fusion_navigation_resolver", {
      stream: false,
      onDelta(chunk) {
        streamedText += String(chunk || "");
      },
      metadata: {
        user_id: input.userId || "",
        session_id: input.sessionId || "",
        conversation_id: input.conversationId || "",
        purpose: "fusion_navigation_resolver",
      },
      messages: [
        {
          role: "system",
          content:
            "You resolve App Fusion navigation endpoints from conversation context. Return JSON only: {\"from\":\"\",\"to\":\"\",\"has_route_update\":true|false,\"reason\":\"\"}. Use latest user intent. Keep empty string when unknown. Never output placeholders like '当前位置' or '目的地'.",
        },
        {
          role: "user",
          content: JSON.stringify({
            message: input.message || "",
            history: (input.history || []).slice(-10).map((item) => item?.content || item?.text || item?.message || "").filter(Boolean),
            existing_navigation: { from: fallbackFrom, to: fallbackTo },
            skill_navigation: skillRoute,
            active_context: input.activeContext || "",
          }),
        },
      ],
    });
    const parsed = firstJsonObject(chatContent(response) || streamedText);
    const extracted = extractNavigationFromLlmPayload(parsed);
    const resolvedFrom = extracted.from || fallbackFrom;
    const resolvedTo = extracted.to || fallbackTo;
    const routeChanged = (!!fallbackFrom && resolvedFrom !== fallbackFrom) || (!!fallbackTo && resolvedTo !== fallbackTo);
    return {
      from: resolvedFrom,
      to: resolvedTo,
      hasMessageSignal: extracted.hasSignal,
      routeChanged,
      error: parsed && parsed.error ? String(parsed.error) : "",
      reason: extracted.reason,
    };
  } catch (err) {
    return {
      from: fallbackFrom,
      to: fallbackTo,
      hasMessageSignal: !!(messageRoute.from || messageRoute.to),
      routeChanged: false,
      error: err && err.message ? err.message : "navigation_resolve_failed",
      reason: "",
    };
  }
}

function routeStatusFromResult(result, routeContext) {
  if (result?.ok) {
    return "ready";
  }
  if (routeNeedsPlaceConfirmation(result, routeContext)) {
    return "waiting_confirmation";
  }
  return routeContext?.from && routeContext?.to ? "failed" : "planning";
}

function routeErrorForDisplay(result, routeContext) {
  if (result?.ok) {
    return "";
  }
  if (routeNeedsPlaceConfirmation(result, routeContext)) {
    return compact(result?.error, "请补充起点和终点（例如：从 A 到 B）。");
  }
  return compact(result?.error || routeContext?.error, "高德路线请求失败，请稍后重试。");
}

function routeNeedsPlaceConfirmation(result, routeContext) {
  const resultFields = Array.isArray(result?.data?.missing_fields) ? result.data.missing_fields : [];
  const code = result?.error_code || result?.data?.error_code || "";
  return result?.source === "waiting_confirmation"
    || code === "route_places_missing"
    || resultFields.length > 0
    || !routeContext?.from
    || !routeContext?.to;
}

function waitingNavigationResult(routeContext) {
  return navigationAdapter.waitingNavigation({
    from: routeContext?.from || "",
    to: routeContext?.to || "",
  });
}

function routeNodeData(result, routeContext, skillData) {
  const ok = !!result?.ok;
  const transportOptions = Array.isArray(result?.data?.transport_options) ? result.data.transport_options : [];
  const modeErrors = result?.data?.mode_errors && typeof result.data.mode_errors === "object" ? result.data.mode_errors : {};
  const missingFields = Array.isArray(result?.data?.missing_fields)
    ? result.data.missing_fields.filter((field) => field === "from" || field === "to")
    : [];
  const errorCode = compact(result?.error_code || result?.data?.error_code, "");
  const data = {
    provider: result?.provider || "amap",
    source: demoNotice(result),
    from: compact(result?.data?.from, routeContext?.from || skillData?.from || ""),
    to: compact(result?.data?.to, routeContext?.to || skillData?.to || ""),
    distance: ok ? compact(result?.data?.distance || result?.data?.distance_km, "") : "",
    eta: ok ? compact(result?.data?.eta || result?.data?.eta_min, "") : "",
    taxi_price: ok ? compact(result?.data?.taxi_price || result?.data?.price, "") : "",
    strategy: ok ? compact(result?.data?.strategy, "") : "",
    status: ok ? "已获取实时路线" : "",
    map_provider: compact(result?.data?.map_provider || result?.provider, "amap"),
    map_preview_url: ok ? compact(result?.data?.map_preview_url, "") : "",
    amap_route_url: ok ? compact(result?.data?.amap_route_url, "") : "",
    origin_lnglat: ok ? compact(result?.data?.origin_lnglat, "") : "",
    destination_lnglat: ok ? compact(result?.data?.destination_lnglat, "") : "",
    route_polyline: ok ? compact(result?.data?.route_polyline, "") : "",
    primary_transport: ok ? compact(result?.data?.primary_transport, "") : "",
    transport_options: ok ? transportOptions : [],
    mode_errors: ok ? modeErrors : {},
    error: routeErrorForDisplay(result, routeContext),
  };
  if (missingFields.length) {
    data.missing_fields = missingFields;
  }
  if (errorCode) {
    data.error_code = errorCode;
  }
  if (!ok && routeNeedsPlaceConfirmation(result, routeContext)) {
    data.status = missingFields.length === 1 && missingFields[0] === "from"
      ? "等待补充起点"
      : missingFields.length === 1 && missingFields[0] === "to"
        ? "等待补充终点"
        : "等待补充起点和终点";
  }
  return data;
}

function extractTimeText(text) {
  const value = String(text || "");
  const match = value.match(TIME_PATTERN);
  if (match) {
    return cleanTimeText(match[0]);
  }
  const chineseMatch = value.match(CHINESE_TIME_PATTERN);
  return chineseMatch ? cleanTimeText(chineseMatch[0]) : "";
}

function cleanTimeText(value) {
  const text = String(value || "").trim();
  const anchor = text.match(/(今天|今晚|明天|明晚|后天|后晚|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}\s*[点:：]|[一二三四五六七八九十两]{1,3}\s*点)/i);
  if (anchor && anchor.index > 0) {
    return text.slice(anchor.index).trim();
  }
  return text;
}

function extractPeopleText(text) {
  const match = String(text || "").match(/(\d+)\s*(?:人|位|个人)/);
  return match ? `${match[1]} 人` : "";
}

function extractBudgetText(text) {
  const match = String(text || "").match(/(\d{2,5})\s*(?:元|块|rmb|cny)?/i);
  return match ? `${match[1]} 元` : "";
}

function extractSelectionText(text) {
  const value = String(text || "");
  for (let index = 0; index < ORDINAL_SELECTIONS.length; index += 1) {
    if (ORDINAL_SELECTIONS[index].some((item) => value.includes(item))) {
      return `第 ${index + 1} 个候选`;
    }
  }
  return "";
}

function extractPlaceUpdate(text) {
  const value = String(text || "");
  const match = value.match(/(?:换成|换到|改成|改去|去|排队(?:店铺|餐厅|店)?(?:换成|换到|改成)?)([^，。,.\n]{2,24})/);
  if (!match) {
    return "";
  }
  const candidate = normalizeRoutePlace(match[1]);
  if (!candidate || TIME_PATTERN.test(candidate) || CHINESE_TIME_PATTERN.test(candidate) || /^(第|这家|那家|一个|两个|三个)/.test(candidate)) {
    return "";
  }
  return candidate;
}

function inferContinuationDomains(text, existingArtifact, currentDomainSet) {
  const value = String(text || "");
  const existingTypes = existingNodeTypes(existingArtifact);
  const inferred = new Set();
  const addIfExisting = (type) => {
    if (existingTypes.has(type)) {
      inferred.add(type);
    }
  };
  currentDomainSet.forEach((domain) => inferred.add(domain));
  if (/(路线|导航|打车|公交|地铁|开车|高德|地图|从.+到)/i.test(value)) {
    inferred.add("navigation");
  }
  if (/(预算|人均|比价|价格|\d{2,5}\s*(元|块|rmb|cny)?)/i.test(value)) {
    inferred.add("price_compare");
  }
  if (/(预约|预定|订位|订座|订桌|人数|\d+\s*(人|位|个人))/i.test(value)) {
    inferred.add("reservation");
  }
  if (/(排队|取号|等位|排号|候位)/i.test(value)) {
    inferred.add("queue");
  }
  if (/(日程|提醒|日历|加到|安排到|别忘了)/i.test(value)) {
    inferred.add("schedule");
  }
  if (/(餐厅|饭店|吃饭|地点|候选|第一家|第二家|第三家|第\d+家|这家|那家|换.+家)/i.test(value)) {
    inferred.add("location");
  }
  if (extractTimeText(value)) {
    addIfExisting("reservation");
    addIfExisting("queue");
    addIfExisting("schedule");
  }
  if (extractSelectionText(value) || extractPlaceUpdate(value)) {
    addIfExisting("location");
    addIfExisting("reservation");
    addIfExisting("queue");
  }
  const activeType = activeExistingNode(existingArtifact)?.type || "";
  if (!inferred.size && activeType && !["overview", "progress", "result", "risk"].includes(activeType)) {
    inferred.add(activeType);
  }
  return Array.from(inferred);
}

function continuationNodeData(type, text, skillData = {}) {
  const value = String(text || "");
  const time = extractTimeText(value);
  const people = extractPeopleText(value);
  const budget = extractBudgetText(value);
  const selection = extractSelectionText(value);
  const targetPlace = extractPlaceUpdate(value);
  const data = {
    latest_instruction: compact(value).slice(0, 120),
  };
  if (type === "location") {
    if (selection) data.selected_option = selection;
    if (targetPlace) data.selected_place = targetPlace;
    if (selection || targetPlace) data.status = "已更新地点选择";
  }
  if (type === "price_compare") {
    if (budget) data.budget = budget;
    if (budget) data.status = "已更新预算";
  }
  if (type === "reservation") {
    if (people) data.people = people;
    if (time) data.time = time;
    if (targetPlace || selection) data.place = targetPlace || selection;
    if (people || time || targetPlace || selection) data.status = "待确认预约信息";
  }
  if (type === "queue") {
    if (time) {
      data.time = time;
      data.queue_time = time;
    }
    if (targetPlace || selection) data.place = targetPlace || selection;
    if (time || targetPlace || selection) data.queue_status = "待确认排队信息";
  }
  if (type === "schedule") {
    if (time) data.time = time;
    data.calendar_status = time ? "待确认写入日程" : compact(skillData.calendar_status, "待确认写入日程");
  }
  return data;
}

function navigationNodeActions(data, text) {
  const options = Array.isArray(data?.transport_options) ? data.transport_options : [];
  const hasTaxi = options.some((item) => String(item?.type || item?.id || "").toLowerCase() === "taxi")
    || /打车|叫车|出租|taxi/i.test(String(text || ""));
  if (hasTaxi && data?.from && data?.to) {
    return [rideHailingAction("navigation")];
  }
  return [];
}

function existingOverviewData(existingArtifact) {
  const overview = (existingArtifact?.nodes || []).find((item) => item.id === "overview" || item.type === "overview");
  return overview && overview.data && typeof overview.data === "object" ? overview.data : {};
}

function buildOverviewData(input, assessment, existingArtifact) {
  const text = compact(input.message).slice(0, 120);
  const previous = existingOverviewData(existingArtifact);
  const data = {
    persona: input.persona?.label || "",
    stage: existingArtifact ? "根据新约束更新中" : "正在收集关键约束",
    signals: assessment.reasons.slice(0, 3),
    updated_at: isoNow(),
  };
  const currentSlots = countConstraintSlots(text);
  const hasConcreteUpdate =
    !existingArtifact ||
    assessment.currentDomains.length > 0 ||
    currentSlots > 0 ||
    MULTI_STEP_PATTERN.test(text) ||
    CONCRETE_DECISION_PATTERN.test(text);

  if (hasConcreteUpdate) {
    data.request = existingArtifact && previous.request ? previous.request : text;
    if (existingArtifact) {
      data.latest_instruction = text;
    }
    if (CONCRETE_DECISION_PATTERN.test(text)) {
      data.decision = text;
    }
    return data;
  }

  data.latest_instruction = text;
  if (previous.request || previous.decision) {
    data.preserved_focus = previous.decision || previous.request;
  }
  return data;
}

function normalizeRelationEdges(nodes, proposedEdges) {
  const ids = new Set(nodes.map((item) => item.id));
  return (proposedEdges || [])
    .filter((item) => item && ids.has(item.from?.node) && ids.has(item.to?.node))
    .map((item, index) => {
      const relation = RELATION_TYPES.includes(item.relation) ? item.relation : "then";
      const label = item.label || (CAUSAL_RELATIONS.has(relation) ? "因果" : "下一步");
      return Object.assign({}, item, {
        id: item.id || `edge_${item.from.node}_${item.to.node}_${relation}_${index}`,
        relation,
        label,
      });
    });
}

async function inferRelationEdges(input, nodes, proposedEdges) {
  const fallback = normalizeRelationEdges(nodes, proposedEdges);
  if (process.env.FUSION_RELATION_AI_ENABLED !== "1" && process.env.FUSION_AI_PLANNER_ENABLED !== "1") {
    return fallback;
  }
  try {
    const response = await fusionAiChatCompletions(input, "fusion_relation_planner", {
      stream: false,
      metadata: {
        user_id: input.userId || "",
        session_id: input.sessionId || "",
        conversation_id: input.conversationId || "",
        purpose: "fusion_relation_planner",
      },
      messages: [
        {
          role: "system",
          content:
            "Return only JSON: {\"edges\":[...]}. Infer App Fusion node relationships from the user context. Use relation 'depends_on' or 'data_source' for cause/evidence relationships, 'then' or 'confirm_before' for temporal order, 'compare' for comparisons, 'parallel' for parallel work. For causal edges use label '因果'. For temporal edges use short Chinese labels like '下一步'. Keep only edges between given node ids.",
        },
        {
          role: "user",
          content: JSON.stringify({
            message: input.message || "",
            active_context: input.activeContext || "",
            nodes: nodes.map((item) => ({
              id: item.id,
              type: item.type,
              title: item.title,
              data: item.data,
            })),
            proposed_edges: fallback,
          }),
        },
      ],
    });
    const parsed = firstJsonObject(chatContent(response));
    const inferred = normalizeRelationEdges(nodes, parsed && Array.isArray(parsed.edges) ? parsed.edges : []);
    return inferred.length ? inferred : fallback;
  } catch (err) {
    console.error("fusion_relation_ai_failed", err && err.message ? err.message : err);
    return fallback;
  }
}

function nodeFocusRank(type, index) {
  const rank = {
    overview: 0,
    location: 12,
    navigation: 22,
    price_compare: 32,
    reservation: 44,
    queue: 46,
    schedule: 52,
    confirmation: 58,
    progress: 88,
    result: 92,
    generic: 64,
    risk: 900,
  }[type];
  return Number.isFinite(rank) ? rank + index / 100 : 70 + index;
}

function applyFocusMetadata(nodes, edges) {
  const byId = new Map((nodes || []).map((item) => [item.id, item]));
  (nodes || []).forEach((item, index) => {
    item.group_id = item.group_id || focusGroupFor(item.type);
    item.focus_rank = Number.isFinite(Number(item.focus_rank)) ? Number(item.focus_rank) : nodeFocusRank(item.type, index);
    item.focus_default = item.focus_default !== false && item.type !== "risk";
  });
  (edges || []).forEach((item) => {
    const toType = byId.get(item.to?.node)?.type || "";
    item.priority = Number.isFinite(Number(item.priority)) ? Number(item.priority) : relationPriority(item.relation);
    if (item.visible_default === undefined) {
      item.visible_default = toType !== "risk" && item.relation !== "data_source";
    }
  });
}

function pickActiveNodeId(nodes) {
  const ordered = (nodes || [])
    .filter((item) => item && !["overview", "risk", "progress", "result"].includes(item.type))
    .sort((a, b) => (Number(a.focus_rank) || 50) - (Number(b.focus_rank) || 50));
  const waiting = ordered.find((item) => item.status === "waiting_confirmation");
  return (waiting || ordered[0] || nodes.find((item) => item.type === "overview") || {}).id || "";
}

function pickPrimaryPath(nodes) {
  const list = (nodes || [])
    .filter((item) => item && !["risk", "result", "progress"].includes(item.type))
    .sort((a, b) => (Number(a.focus_rank) || 50) - (Number(b.focus_rank) || 50));
  const budget = Math.min(list.length, Math.max(3, Math.ceil(list.length * 0.2)));
  return list.slice(0, budget).map((item) => item.id).filter(Boolean);
}

function removeDomainFromStage(stagedDomains, domain) {
  let removed = 0;
  for (let index = stagedDomains.length - 1; index >= 0; index -= 1) {
    if (stagedDomains[index] === domain) {
      stagedDomains.splice(index, 1);
      removed += 1;
    }
  }
  return removed;
}

function stripLocationCandidatesForNavigationPatch(patch = {}) {
  const nodes = Array.isArray(patch.nodes) ? patch.nodes : [];
  if (!nodes.some((item) => item && item.type === "navigation")) {
    return patch;
  }
  const removedIds = new Set(
    nodes
      .filter((item) => item && (item.type === "location" || item.id === "location_candidates"))
      .map((item) => item.id)
      .filter(Boolean),
  );
  if (!removedIds.size) {
    return patch;
  }
  patch.nodes = nodes.filter((item) => item && !removedIds.has(item.id));
  patch.edges = (Array.isArray(patch.edges) ? patch.edges : [])
    .filter((edgeItem) => !removedIds.has(edgeItem?.from?.node) && !removedIds.has(edgeItem?.to?.node));
  patch.primary_path = (Array.isArray(patch.primary_path) ? patch.primary_path : [])
    .filter((nodeId) => !removedIds.has(String(nodeId || "")));
  if (removedIds.has(String(patch.active_node_id || ""))) {
    patch.active_node_id = (patch.nodes.find((item) => item.type === "navigation") || patch.nodes[0] || {}).id || "";
  }
  return patch;
}

async function buildComponentPlan(input = {}) {
  const text = String(input.message || "");
  const existingArtifact = input.existingArtifact || null;
  const assessment = assessFusionContext(input);
  const existingTypes = existingNodeTypes(existingArtifact);
  const currentDomainSet = new Set(assessment.currentDomains);
  const skillData = skillResultData(input.skillContext);
  const continuationUpdate = shouldContinueExistingPlan(text, assessment, existingArtifact);
  const inferredDomains = continuationUpdate
    ? inferContinuationDomains(text, existingArtifact, currentDomainSet)
    : [];
  const plannedDomains = uniqueList([...assessment.domains, ...inferredDomains]);
  const explicitNavigationCreate =
    !existingArtifact
    && currentDomainSet.has("navigation")
    && /(路线|导航|怎么去|打车|公交|地铁|开车|高德|地图|从.+到|出发|到达)/i.test(text);
  let routeContext = defaultNavigationRoute(skillData, existingArtifact);
  const stagedDomains = [];
  let newDomainCount = 0;
  const maxNewDomains = existingArtifact || explicitNavigationCreate ? 2 : 1;
  for (const domain of plannedDomains) {
    if (existingTypes.has(domain) && (currentDomainSet.has(domain) || inferredDomains.includes(domain))) {
      stagedDomains.push(domain);
    } else if (!existingTypes.has(domain) && newDomainCount < maxNewDomains) {
      stagedDomains.push(domain);
      newDomainCount += 1;
    }
  }
  if (
    explicitNavigationCreate
    && !stagedDomains.includes("navigation")
    && !existingTypes.has("navigation")
    && newDomainCount < maxNewDomains
  ) {
    stagedDomains.push("navigation");
    newDomainCount += 1;
  }
  const shouldResolveNavigation =
    stagedDomains.includes("navigation")
    || (
      existingTypes.has("navigation")
      && (currentDomainSet.has("navigation") || UPDATE_PATTERN.test(text))
    );
  if (shouldResolveNavigation) {
    routeContext = await resolveNavigationRoute(input, skillData, existingArtifact);
  }
  const shouldForceNavigationUpdate =
    existingTypes.has("navigation")
    && (
      currentDomainSet.has("navigation")
      || UPDATE_PATTERN.test(text)
      || routeContext.hasMessageSignal
      || routeContext.routeChanged
    );
  if (shouldForceNavigationUpdate && !stagedDomains.includes("navigation")) {
    stagedDomains.push("navigation");
  }
  if (continuationUpdate && !stagedDomains.length) {
    const activeType = activeExistingNode(existingArtifact)?.type || "";
    if (activeType && !["overview", "progress", "result", "risk"].includes(activeType)) {
      stagedDomains.push(activeType);
    }
  }
  if (stagedDomains.includes("navigation")) {
    const removedLocationStages = removeDomainFromStage(stagedDomains, "location");
    if (removedLocationStages && !existingTypes.has("location")) {
      newDomainCount = Math.max(0, newDomainCount - removedLocationStages);
    }
  }
  const shouldStage = (domain) => stagedDomains.includes(domain);
  const request = {
    text,
    message: text,
    history: input.history || [],
    now: input.now,
    existingArtifact,
    skillData,
    from: routeContext.from,
    to: routeContext.to,
  };
  const title = existingArtifact?.title || `${extractTitle(text)} 工作台`;
  const nodes = [
    node("overview", "overview", "计划总览", "planning", buildOverviewData(input, assessment, existingArtifact)),
  ];
  const edges = [];
  const adapterRequests = [];
  let previous = "overview";

  const locations = candidateLocations(skillData, input.history);
  if (shouldStage("location")) {
    const updateData = continuationUpdate ? continuationNodeData("location", text, skillData) : {};
    nodes.push(
      node("location_candidates", "location", "地点候选", "ready", {
        options: locations.length ? locations : [{ name: "待接入真实地点服务", reason: "当前会话暂无可用地点数据", source: "服务未接入" }],
        source: locations.length
          ? (locations.some((location) => location?.source === "管家回复") ? "管家回复" : "本地服务数据")
          : "服务未接入",
        ...updateData,
      }),
    );
    edges.push(edgeBetween(nodes, previous, "location_candidates", previous === "overview" ? "depends_on" : "then", previous === "overview" ? "因果" : "选择地点"));
    previous = "location_candidates";
  }

  if (shouldStage("navigation")) {
    const missingFields = navigationAdapter.missingRouteFields(routeContext);
    const result = missingFields.length
      ? waitingNavigationResult(routeContext)
      : await navigationAdapter.fetchNavigation(request);
    if (!missingFields.length) {
      adapterRequests.push({ type: "navigation", provider: result.provider, source: result.source, ok: result.ok });
    }
    const navData = routeNodeData(result, routeContext, skillData);
    nodes.push(
      node(
        "navigation",
        "navigation",
        "出行方案",
        routeStatusFromResult(result, routeContext),
        Object.assign(navData, continuationUpdate ? continuationNodeData("navigation", text, skillData) : {}),
        navigationNodeActions(navData, text),
      ),
    );
    edges.push(edgeBetween(nodes, previous, "navigation", previous === "overview" ? "depends_on" : "then", previous === "overview" ? "因果" : "路线"));
    previous = "navigation";
  }

  if (shouldStage("price_compare")) {
    const result = await priceAdapter.fetchPrices(request);
    adapterRequests.push({ type: "price_compare", provider: result.provider, source: result.source, ok: result.ok });
    const updateData = continuationUpdate ? continuationNodeData("price_compare", text, skillData) : {};
    nodes.push(
      node("price_compare", "price_compare", "价格比较", "ready", {
        provider: result.provider,
        source: demoNotice(result),
        budget: compact(result.data.budget, skillData.budget || "待确认"),
        options: result.data.options || [],
        status: result.data.status || result.error || "",
        best_price: result.data.best_price || null,
        query: result.data.query || "",
        ...updateData,
      }),
    );
    edges.push(edgeBetween(nodes, previous, "price_compare", "compare", "比价"));
    previous = "price_compare";
  }

  if (shouldStage("reservation")) {
    const result = await reservationAdapter.fetchReservation(request);
    adapterRequests.push({ type: "reservation", provider: result.provider, source: result.source, ok: result.ok });
    const updateData = continuationUpdate ? continuationNodeData("reservation", text, skillData) : {};
    nodes.push(
      node("reservation", "reservation", "预约确认", "waiting_confirmation", {
        provider: result.provider,
        source: demoNotice(result),
        people: compact(result.data.people, skillData.people || "待确认"),
        time: compact(result.data.time, skillData.time || "待确认"),
        availability: compact(result.data.availability, "待确认"),
        ...updateData,
      }, [reservationAction("reservation")]),
    );
    edges.push(edgeBetween(nodes, previous, "reservation", "confirm_before", "预约"));
    previous = "reservation";
  }

  if (shouldStage("queue")) {
    const result = await queueAdapter.fetchQueue(request);
    adapterRequests.push({ type: "queue", provider: result.provider, source: result.source, ok: result.ok });
    const updateData = continuationUpdate ? continuationNodeData("queue", text, skillData) : {};
    nodes.push(
      node("queue", "queue", "排队取号", "waiting_confirmation", {
        provider: result.provider,
        source: demoNotice(result),
        wait_time: compact(result.data.wait_time, "待确认"),
        queue_status: compact(result.data.queue_status, "待确认"),
        ...updateData,
      }, [queueAction("queue")]),
    );
    edges.push(edgeBetween(nodes, previous, "queue", "confirm_before", "排队"));
    previous = "queue";
  }

  if (shouldStage("schedule")) {
    const result = await scheduleAdapter.fetchSchedule(request);
    adapterRequests.push({ type: "schedule", provider: result.provider, source: result.source, ok: result.ok });
    const updateData = continuationUpdate ? continuationNodeData("schedule", text, skillData) : {};
    nodes.push(
      node("schedule", "schedule", "日程安排", "waiting_confirmation", {
        ...result.data,
        provider: result.provider,
        source: demoNotice(result),
        time: compact(result.data.time, skillData.time || "待确认"),
        calendar_status: compact(result.data.calendar_status, "待确认"),
        ...updateData,
      }, [scheduleAction("schedule")]),
    );
    edges.push(edgeBetween(nodes, previous, "schedule", "confirm_before", "日程"));
    previous = "schedule";
  }

  if (nodes.length === 1) {
    nodes.push(
      node("intake", "generic", "需求收集", "planning", {
        current: "正在理解规划上下文",
        known_constraints: assessment.slotCount,
        next: "等待时间、地点、预算、路线、预约或日程等具体信息",
      }),
    );
    edges.push(edgeBetween(nodes, "overview", "intake", "then", "收集信息"));
    previous = "intake";
  }

  nodes.push(
    node("progress", "progress", "任务进度", "ready", {
      current: "规划中",
      next: newDomainCount >= maxNewDomains
        ? "收到下一条有效约束后加载新组件"
        : "等待确认或下一条用户约束",
    }),
  );
  edges.push(edgeBetween(nodes, previous, "progress", "then", "下一步"));

  const relationEdges = await inferRelationEdges(input, nodes, edges);
  applyFocusMetadata(nodes, relationEdges);
  return {
    title,
    nodes,
    edges: relationEdges,
    active_node_id: pickActiveNodeId(nodes),
    primary_path: pickPrimaryPath(nodes),
    adapter_requests: adapterRequests,
  };
}

async function buildAiPatch(input = {}, artifactId) {
  if (process.env.FUSION_AI_PLANNER_ENABLED !== "1") {
    return null;
  }
  try {
    const response = await fusionAiChatCompletions(input, "fusion_planner", {
      stream: false,
      metadata: {
        user_id: input.userId || "",
        session_id: input.sessionId || "",
        conversation_id: input.conversationId || "",
        purpose: "fusion_planner",
      },
      messages: [
        {
          role: "system",
          content:
            "Return only JSON for an App Fusion patch. Use trusted node types only: overview, navigation, location, price_compare, reservation, queue, schedule, confirmation, progress, result, generic. Do not create risk nodes. Each node needs id, type, title, status, data, actions. Add group_id and focus_rank for focus-path rendering. Add primary_path with the small 20% critical path node ids. Each edge needs from, to, relation, priority, visible_default.",
        },
        {
          role: "user",
          content: JSON.stringify({
            message: input.message || "",
            history: (input.history || []).slice(-8),
            active_context: input.activeContext || "",
          }),
        },
      ],
    });
    const parsed = firstJsonObject(chatContent(response));
    if (!parsed || !Array.isArray(parsed.nodes)) {
      return null;
    }
    const patch = normalizePatch(Object.assign({}, parsed, {
      artifact_id: parsed.artifact_id || artifactId,
      conversation_id: input.conversationId || "",
      task_id: input.taskId || "",
      auto_open: parsed.auto_open !== false,
    }));
    stripLocationCandidatesForNavigationPatch(patch);
    await enrichAiNavigationPatch(input, patch);
    await enrichAiSchedulePatch(input, patch);
    return patch.nodes.length ? patch : null;
  } catch (err) {
    console.error("fusion_ai_planner_failed", err && err.message ? err.message : err);
    return null;
  }
}

async function enrichAiNavigationPatch(input = {}, patch = {}) {
  const nodes = Array.isArray(patch.nodes) ? patch.nodes : [];
  const navigationNodes = nodes.filter((item) => item && item.type === "navigation");
  if (!navigationNodes.length) {
    return patch;
  }
  const skillData = skillResultData(input.skillContext);
  const resolvedRoute = await resolveNavigationRoute(input, skillData, input.existingArtifact || null);
  await Promise.all(navigationNodes.map(async (navigationNode) => {
    const data = navigationNode.data && typeof navigationNode.data === "object" ? navigationNode.data : {};
    const routeContext = {
      from: resolvedRoute.from || usableRoutePlace(data.from || data.origin || data.start || ""),
      to: resolvedRoute.to || usableRoutePlace(data.to || data.destination || data.end || ""),
      error: resolvedRoute.error || "",
    };
    const missingFields = navigationAdapter.missingRouteFields(routeContext);
    const result = missingFields.length
      ? waitingNavigationResult(routeContext)
      : await navigationAdapter.fetchNavigation({
          text: input.message || "",
          message: input.message || "",
          history: input.history || [],
          skillData,
          from: routeContext.from,
          to: routeContext.to,
        });
    const navData = routeNodeData(result, routeContext, skillData);
    navigationNode.status = routeStatusFromResult(result, routeContext);
    navigationNode.data = Object.assign({}, data, navData);
    if (!Array.isArray(navigationNode.actions) || !navigationNode.actions.length) {
      navigationNode.actions = navigationNodeActions(navData, input.message || "");
    }
    if (!missingFields.length) {
      patch.adapter_requests = [
        ...(Array.isArray(patch.adapter_requests) ? patch.adapter_requests : []),
        { type: "navigation", provider: result.provider, source: result.source, ok: result.ok },
      ];
    }
  }));
  return patch;
}

async function enrichAiSchedulePatch(input = {}, patch = {}) {
  const nodes = Array.isArray(patch.nodes) ? patch.nodes : [];
  const scheduleNodes = nodes.filter((item) => item && item.type === "schedule");
  if (!scheduleNodes.length) {
    return patch;
  }
  const result = await scheduleAdapter.fetchSchedule({
    text: input.message || "",
    message: input.message || "",
    history: input.history || [],
    now: input.now,
    existingArtifact: input.existingArtifact || null,
  });
  scheduleNodes.forEach((scheduleNode) => {
    const data = scheduleNode.data && typeof scheduleNode.data === "object" ? scheduleNode.data : {};
    const hasAiCalendar = Array.isArray(data.calendar_days) && data.calendar_days.length > 0;
    scheduleNode.data = result.has_explicit_date || !hasAiCalendar
      ? Object.assign({}, data, result.data, {
          provider: result.provider,
          source: demoNotice(result),
        })
      : data;
    if (!Array.isArray(scheduleNode.actions) || !scheduleNode.actions.length) {
      scheduleNode.actions = [scheduleAction(scheduleNode.id)];
    }
  });
  patch.adapter_requests = [
    ...(Array.isArray(patch.adapter_requests) ? patch.adapter_requests : []),
    { type: "schedule", provider: result.provider, source: result.source, ok: result.ok },
  ];
  return patch;
}

async function buildFusionPatch(input = {}) {
  const decision = decisionFor(input.message, input.skillContext, input.existingArtifact, input);
  if (decision === "ignore") {
    return null;
  }

  const existingArtifact = input.existingArtifact || null;
  const artifactId =
    existingArtifact?.artifact_id ||
    stableId("fusion", `${input.userId || ""}:${input.conversationId || ""}:${stableHash(input.message || "")}`);

  if (decision === "close") {
    return {
      type: "fusion.patch",
      payload: {
        artifact_id: artifactId,
        conversation_id: input.conversationId || "",
        task_id: input.taskId || "",
        title: existingArtifact?.title || "App Fusion",
        status: "closed",
        auto_open: false,
        operations: [{ op: "set_artifact_status", status: "closed" }],
      },
      decision,
    };
  }

  const aiPatch = await buildAiPatch(input, artifactId);
  if (aiPatch) {
    return {
      type: "fusion.patch",
      payload: aiPatch,
      decision,
    };
  }

  const plan = await buildComponentPlan(input);
  return {
    type: "fusion.patch",
    payload: {
      artifact_id: artifactId,
      conversation_id: input.conversationId || "",
      task_id: input.taskId || "",
      title: plan.title,
      status: plan.nodes.some((item) => item.status === "waiting_confirmation") ? "waiting_confirmation" : "planning",
      auto_open: true,
      active_node_id: plan.active_node_id,
      primary_path: plan.primary_path,
      nodes: plan.nodes,
      edges: plan.edges,
      adapter_requests: plan.adapter_requests,
    },
    decision,
  };
}

function shouldTriggerFusion(message, skillContext, existingArtifact = null) {
  return decisionFor(message, skillContext, existingArtifact, { message, skillContext, existingArtifact }) !== "ignore";
}

module.exports = {
  assessFusionContext,
  buildFusionPatch,
  shouldTriggerFusion,
};
