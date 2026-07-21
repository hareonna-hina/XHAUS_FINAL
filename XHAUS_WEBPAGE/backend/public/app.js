const state = {
  started: false,
  session: null,
  messages: [],
  messageStickToBottom: true,
  currentConversationId: "",
  conversations: [],
  conversationTitle: "管家对话",
  currentTaskId: "",
  currentGuiTaskId: "",
  chatSubmitting: false,
  chatCancelling: false,
  lastSeq: 0,
  assistantIndex: -1,
  polling: null,
  runtimeTimer: null,
  statusTimer: null,
  satelliteTimer: null,
  xhausActivating: false,
  xhausAutoReconnectAt: 0,
  satelliteNoticeKey: "",
  satelliteStatus: null,
  satelliteRunPending: false,
  satelliteDecisionPending: false,
  personaChoices: [],
  personaChoicesSignature: "",
  memoryDocs: [],
  memoryTab: "mine",
  personaRefreshInFlight: false,
  pendingPersonaValue: "",
  pendingPersonaSentKey: "",
  pendingAgentRenderKey: "",
  confirmedPersonaValue: "",
  customEditorAutoOpenKey: "",
  personaSelectionConfirmed: false,
  activeAgent: {
    id: "main",
    label: "默认管家",
  },
  currentPrompt: {
    type: "idle",
    allow_empty: true,
  },
  autoWsSentKey: "",
  autoAgentNameSentKey: "",
  autoAgentModeSentKey: "",
  autoApiKeySentKey: "",
  editor: null,
  profileDraft: null,
  profileEditorOpening: false,
  personaGallery: [],
  avatarCrop: null,
  identity: null,
  fusionOpen: false,
  fusionUserClosed: false,
  fusionLoading: false,
  fusionError: "",
  fusionZoom: 1,
  activeFusionId: "",
  fusionFocusNodeId: "",
  fusionExpandedDetailNodeId: "",
  fusionExpandedGroups: {},
  fusionVisibleEdgeKeys: {},
  fusionHiddenNodeIds: {},
  fusionOrder: [],
  fusionArtifacts: {},
  models: [],
  selectedModel: "",
  guiModels: [],
  selectedGuiModel: "",
};

const SESSION_KEY = "xhaus_web_session";
const IDENTITY_KEY = "xhaus_identity";
const WS_HISTORY_KEY = "xhaus_ws_history";
const CONVERSATIONS_KEY = "xhaus_web_conversations";
const CURRENT_CONVERSATION_KEY = "xhaus_web_current_conversation";
const WINDOW_CONVERSATION_KEY = "xhaus_web_window_conversation";
const CLOUD_CONVERSATION_SYNC_DELAY = 500;
const BGM_ENABLED_KEY = "xhaus_bgm_enabled";
const MODEL_SELECTION_KEY = "xhaus_chat_model";
const GUI_MODEL_SELECTION_KEY = "xhaus_gui_model";
const HELP_URL = "https://qcnobfwm0cyc.feishu.cn/wiki/C7LVwNjOuiUMO7kZ1vCclzXknbb?from=from_copylink";
const DEFAULT_ASSISTANT_ID = "main";
const DEFAULT_ASSISTANT_LABEL = "默认管家";
const AVATAR_CROP_SIZE = 220;
const AVATAR_OUTPUT_SIZE = 384;
const INITIAL_MESSAGE =
  "XHAUS 已接入前端控制台。我可以帮你安排出行、餐饮、娱乐和日程，也可以继续沉淀你的偏好与自我认知。";
const FUSION_EVENT_PREFIX = "__XHAUS_FUSION_EVENT__";
const FUSION_EVENT_SUFFIX = "__END_XHAUS_FUSION_EVENT__";
const FUSION_ZOOM_MIN = 0.55;
const FUSION_ZOOM_MAX = 1.9;
const FUSION_ZOOM_STEP = 0.1;
const FUSION_FOCUS_MIN_NODES = 3;
const FUSION_FOCUS_MAX_NODES = 5;
const FUSION_FOCUS_RATIO = 0.2;
const FUSION_ROUTER_MARGIN = 12;
const FUSION_ROUTER_STUB = 22;
const FUSION_PORT_NORMALS = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
const FUSION_PORT_ALIASES = {
  in: "left",
  out: "right",
  aux: "bottom",
  top: "top",
  right: "right",
  bottom: "bottom",
  left: "left",
};
const FUSION_TRANSIENT_TYPES = new Set([
  "navigation",
  "location",
  "price_compare",
  "reservation",
  "queue",
  "schedule",
  "confirmation",
]);
const FUSION_HIDDEN_DATA_KEYS = new Set([
  "map_preview_url",
  "amap_route_url",
  "route_polyline",
  "origin_lnglat",
  "destination_lnglat",
  "transport_options",
  "mode_errors",
]);
const fusionAmapInstances = new Map();
const controlPortalAnchors = new WeakMap();
let fusionAmapConfigPromise = null;
let fusionAmapLoadPromise = null;
const FUSION_GROUP_META = {
  primary: { label: "主线", order: 0 },
  options: { label: "候选与比价", order: 20 },
  actions: { label: "确认操作", order: 30 },
  status: { label: "状态进度", order: 40 },
  checks: { label: "风险检查", order: 80 },
  context: { label: "补充信息", order: 90 },
};
const $ = (selector) => document.querySelector(selector);

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("is-show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("is-show"), 3000);
}

function bgmPreferredEnabled() {
  return localStorage.getItem(BGM_ENABLED_KEY) !== "0";
}

function saveBgmPreference(enabled) {
  localStorage.setItem(BGM_ENABLED_KEY, enabled ? "1" : "0");
}

function updateBgmButton() {
  const button = $("#bgmToggleBtn");
  const audio = $("#bgmAudio");
  if (!button || !audio) {
    return;
  }
  const muted = audio.paused || audio.muted || !bgmPreferredEnabled();
  button.classList.toggle("is-muted", muted);
  button.setAttribute("aria-pressed", muted ? "false" : "true");
  button.setAttribute("aria-label", muted ? "播放背景音乐" : "暂停背景音乐");
  button.title = muted ? "播放背景音乐" : "暂停背景音乐";
  button.textContent = "🔔";
}

function prepareBgmAudio() {
  const audio = $("#bgmAudio");
  if (!audio) {
    return null;
  }
  audio.loop = true;
  audio.volume = 0.34;
  audio.muted = false;
  audio.preload = "auto";
  return audio;
}

async function playBgm(options = {}) {
  const audio = prepareBgmAudio();
  if (!audio || !bgmPreferredEnabled()) {
    updateBgmButton();
    return false;
  }
  try {
    await audio.play();
    updateBgmButton();
    return true;
  } catch (err) {
    if (options.showToast) {
      toast("浏览器拦截了自动播放，请点右上角铃铛开启背景音乐");
    }
    updateBgmButton();
    return false;
  }
}

function pauseBgm() {
  const audio = $("#bgmAudio");
  if (audio) {
    audio.pause();
  }
  updateBgmButton();
}

function toggleBgm() {
  const audio = prepareBgmAudio();
  if (!audio) {
    return;
  }
  if (!audio.paused && bgmPreferredEnabled()) {
    saveBgmPreference(false);
    pauseBgm();
    return;
  }
  saveBgmPreference(true);
  playBgm({ showToast: true });
}

function initBgm() {
  const audio = prepareBgmAudio();
  const button = $("#bgmToggleBtn");
  if (!audio || !button) {
    return;
  }
  audio.addEventListener("play", updateBgmButton);
  audio.addEventListener("pause", updateBgmButton);
  audio.addEventListener("ended", updateBgmButton);
  button.addEventListener("click", toggleBgm);
  updateBgmButton();
}

function readableError(err, fallback = "请求失败") {
  if (!err) {
    return fallback;
  }
  if (typeof err === "string") {
    return err;
  }
  if (err.message) {
    const missing = err.data && Array.isArray(err.data.missing)
      ? err.data.missing.filter(Boolean)
      : [];
    if (["model_not_configured", "gui_model_not_configured"].includes(err.message) && missing.length) {
      return `所选模型缺少服务端配置：${missing.join("、")}`;
    }
    const modelMessages = {
      invalid_model: "所选模型无效，请重新选择。",
      model_disabled: "所选模型已被管理员停用。",
      model_not_configured: "所选模型尚未完成服务端配置，请切换其他模型。",
      invalid_gui_model: "所选 GUI 模型无效，请重新选择。",
      gui_model_disabled: "所选 GUI 模型已被管理员停用。",
      gui_model_not_configured: "所选 GUI 模型尚未完成服务端配置。",
      missing_gui_instruction: "请先输入要在 MobileGym 中执行的任务。",
      gui_task_not_found: "GUI 任务不存在或服务已经重启。",
      gui_task_already_running: "当前会话已有一个 GUI 任务正在执行。",
    };
    return modelMessages[err.message] || err.message;
  }
  if (err.data && err.data.message) {
    return err.data.message;
  }
  return fallback;
}

function loadStoredModel() {
  return String(localStorage.getItem(MODEL_SELECTION_KEY) || "").trim();
}

function loadStoredGuiModel() {
  return String(localStorage.getItem(GUI_MODEL_SELECTION_KEY) || "").trim();
}

function isChatBusy() {
  return state.chatSubmitting || Boolean(state.currentTaskId) || Boolean(state.currentGuiTaskId);
}

function updateChatControls() {
  const busy = isChatBusy();
  const hasCancellableTask = Boolean(state.currentTaskId || state.currentGuiTaskId);
  const input = $("#messageInput");
  const select = $("#modelSelect");
  const guiSelect = $("#guiModelSelect");
  const guiTaskButton = $("#guiTaskBtn");
  const send = document.querySelector("#chatForm .send-button");
  if (input) input.disabled = busy;
  if (select) {
    const hasAvailableModel = state.models.some((model) => model.available);
    select.disabled = busy || !hasAvailableModel;
  }
  if (guiSelect) {
    const hasAvailableGuiModel = state.guiModels.some((model) => model.available);
    guiSelect.disabled = busy || !hasAvailableGuiModel;
  }
  if (guiTaskButton) {
    guiTaskButton.disabled = busy || !state.selectedGuiModel;
  }
  if (send) {
    send.disabled = state.chatSubmitting || state.chatCancelling;
    send.type = hasCancellableTask ? "button" : "submit";
    send.classList.toggle("is-generating", hasCancellableTask);
    send.classList.toggle("is-cancelling", state.chatCancelling);
    const icon = send.querySelector("span");
    if (icon) {
      icon.textContent = hasCancellableTask ? "■" : "➤";
    }
    send.setAttribute("aria-label", state.chatCancelling ? "正在停止生成" : hasCancellableTask ? "停止生成" : "发送");
    send.setAttribute("title", state.chatCancelling ? "正在停止生成" : hasCancellableTask ? "停止生成" : "发送");
  }
}

function modelOptionLabel(model) {
  if (model.available) return model.display_name;
  if (model.unavailable_reason === "disabled_by_configuration") {
    return `${model.display_name}（已停用）`;
  }
  const missing = Array.isArray(model.missing) ? model.missing.filter(Boolean) : [];
  return `${model.display_name}${missing.length ? `（缺少 ${missing.join("、")}）` : "（未配置）"}`;
}

function selectAvailableModel(models, storedId, defaultId) {
  const available = (Array.isArray(models) ? models : []).filter((model) => model.available);
  return (
    available.find((model) => model.id === storedId) ||
    available.find((model) => model.id === defaultId) ||
    available.find((model) => model.recommended) ||
    available[0] ||
    null
  );
}

function renderModelSelect(catalog = {}) {
  const select = $("#modelSelect");
  if (!select) return;
  state.models = Array.isArray(catalog.models) ? catalog.models : [];
  const stored = loadStoredModel();
  const selected = selectAvailableModel(state.models, stored, catalog.default_model);

  select.textContent = "";
  for (const model of state.models) {
    const option = document.createElement("option");
    option.value = model.id;
    option.disabled = !model.available;
    option.textContent = modelOptionLabel(model);
    select.appendChild(option);
  }
  if (!selected) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "模型暂未配置";
    option.selected = true;
    select.prepend(option);
    state.selectedModel = "";
  } else {
    state.selectedModel = selected.id;
    select.value = selected.id;
    localStorage.setItem(MODEL_SELECTION_KEY, selected.id);
  }
  updateChatControls();
}

async function loadModelCatalog() {
  try {
    renderModelSelect(await api("/api/models"));
  } catch (err) {
    state.models = [];
    state.selectedModel = "";
    renderModelSelect({ models: [] });
    toast(readableError(err, "模型列表加载失败"));
  }
}

function renderGuiModelSelect(catalog = {}) {
  const select = $("#guiModelSelect");
  if (!select) return;
  state.guiModels = Array.isArray(catalog.models) ? catalog.models : [];
  const stored = loadStoredGuiModel();
  const selected = selectAvailableModel(state.guiModels, stored, catalog.default_model);

  select.textContent = "";
  for (const model of state.guiModels) {
    const option = document.createElement("option");
    option.value = model.id;
    option.disabled = !model.available;
    option.textContent = modelOptionLabel(model);
    select.appendChild(option);
  }
  if (!selected) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "GUI 模型暂未配置";
    option.selected = true;
    select.prepend(option);
    state.selectedGuiModel = "";
  } else {
    state.selectedGuiModel = selected.id;
    select.value = selected.id;
    localStorage.setItem(GUI_MODEL_SELECTION_KEY, selected.id);
  }
  updateChatControls();
}

async function loadGuiModelCatalog() {
  try {
    renderGuiModelSelect(await api("/api/gui/models"));
  } catch (err) {
    state.guiModels = [];
    state.selectedGuiModel = "";
    renderGuiModelSelect({ models: [] });
    toast(readableError(err, "GUI 模型列表加载失败"));
  }
}

function isAuthProtectedApiPath(path) {
  const target = String(path || "");
  if (target.startsWith("/api/chat") || target.startsWith("/api/fusion") || target.startsWith("/api/gui/tasks")) {
    return true;
  }
  return target.startsWith("/api/xhaus/") && !target.startsWith("/api/xhaus/web-session");
}

function isAuthRecoverableError(err) {
  const code = Number(err && err.code);
  return (
    code === 40101 ||
    code === 40102 ||
    code === 40103 ||
    code === 40401 ||
    (err && ["missing_token", "session_not_found", "invalid_token", "token_mismatch"].includes(err.message))
  );
}

function isIdentityProofError(err) {
  return Number(err && err.code) === 40161 || (err && err.message === "identity_proof_required");
}

async function api(path, options = {}) {
  const protectedPath = isAuthProtectedApiPath(path);
  if (protectedPath && !options.skipAuthInit && !options.authRetry && !(state.session && state.session.token)) {
    await ensureSession(false);
  }

  const identity = state.identity || loadStoredIdentity();
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
  if (!options.skipIdentityHeader && identity && identity.user_id) {
    headers["x-user-id"] = identity.user_id;
  }
  if (!options.skipIdentityHeader && identity && identity.bind_code) {
    headers["x-bind-code"] = identity.bind_code;
  }
  if (!options.skipIdentityHeader && state.session && state.session.user_id && (!headers["x-user-id"] || protectedPath)) {
    headers["x-user-id"] = state.session.user_id;
  }
  if (state.session && state.session.token && (!headers.Authorization || protectedPath)) {
    headers.Authorization = `Bearer ${state.session.token}`;
  }
  if (state.session && state.session.session_id && (!headers["x-session-id"] || protectedPath)) {
    headers["x-session-id"] = state.session.session_id;
  }
  const { skipAuthInit, authRetry, skipIdentityHeader, ...fetchOptions } = options;
  const response = await fetch(path, {
    ...fetchOptions,
    headers,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.code !== 0) {
    if (protectedPath && !skipAuthInit && !authRetry && isAuthRecoverableError(data)) {
      await ensureSession(true);
      return api(path, Object.assign({}, options, { authRetry: true }));
    }
    throw data;
  }
  return data.data;
}

function loadStoredIdentity() {
  try {
    return JSON.parse(localStorage.getItem(IDENTITY_KEY) || "null");
  } catch (err) {
    return null;
  }
}

function saveIdentity(identity) {
  state.identity = {
    user_id: identity.user_id,
    bind_code: identity.bind_code || "",
  };
  localStorage.setItem(IDENTITY_KEY, JSON.stringify(state.identity));
}

function clearStoredIdentity() {
  state.identity = null;
  state.session = null;
  localStorage.removeItem(IDENTITY_KEY);
  localStorage.removeItem(SESSION_KEY);
  const conversation = currentConversation();
  if (conversation) {
    conversation.session = null;
    persistConversation();
  }
}

function loadStoredSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch (err) {
    return null;
  }
}

async function ensureIdentity() {
  const cached = loadStoredIdentity();
  if (cached && cached.user_id && cached.bind_code) {
    state.identity = cached;
    return cached;
  }
  if (cached && cached.user_id && !cached.bind_code) {
    clearStoredIdentity();
  }
  const identity = await api("/api/identity/create", { method: "POST", body: "{}", skipIdentityHeader: true });
  saveIdentity(identity);
  toast(`恢复码：${identity.bind_code}`);
  return state.identity;
}

async function showIdentityDialog() {
  await ensureIdentity();
  const current = state.identity || {};
  const text = window.prompt(`当前恢复码：${current.bind_code || "未生成"}\n\n换设备时输入这个码即可恢复同一份记忆。要恢复其他身份，请输入恢复码；留空则只查看。`, "");
  const code = String(text || "").trim();
  if (!code) {
    return;
  }
  const identity = await api("/api/identity/restore", {
    method: "POST",
    body: JSON.stringify({ bind_code: code }),
  });
  saveIdentity(identity);
  localStorage.removeItem(SESSION_KEY);
  state.session = null;
  state.conversations = [];
  state.currentConversationId = "";
  setWindowConversationId("");
  await restoreAccountConversations({ migrateLocal: false });
  toast(`已恢复身份：${identity.bind_code}`);
}

function setStatus(id, label, kind) {
  const el = $(id);
  if (!el) {
    return;
  }
  el.classList.toggle("is-ok", kind === "ok");
  el.classList.toggle("is-bad", kind === "bad");
  el.classList.toggle("is-warn", kind === "warn");
  el.querySelector("span:last-child").textContent = label;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeHttpUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw, window.location.href);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function initialMessages() {
  return [{ role: "assistant", text: INITIAL_MESSAGE }];
}

function newConversation(title = "管家对话") {
  const now = Date.now();
  return {
    id: `conv_${crypto.randomUUID ? crypto.randomUUID() : `${now}_${Math.random().toString(16).slice(2)}`}`,
    title,
    customTitle: false,
    messages: initialMessages(),
    fusion: null,
    session: null,
    createdAt: now,
    updatedAt: now,
  };
}

function loadConversationStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONVERSATIONS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch (err) {
    return [];
  }
}

function saveConversationStore() {
  localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(state.conversations.slice(0, 30)));
  if (state.currentConversationId) {
    localStorage.setItem(CURRENT_CONVERSATION_KEY, state.currentConversationId);
  }
}

function windowConversationId() {
  try {
    return sessionStorage.getItem(WINDOW_CONVERSATION_KEY) || "";
  } catch (err) {
    return "";
  }
}

function setWindowConversationId(id) {
  try {
    if (id) {
      sessionStorage.setItem(WINDOW_CONVERSATION_KEY, id);
    } else {
      sessionStorage.removeItem(WINDOW_CONVERSATION_KEY);
    }
  } catch (err) {
    // Some privacy modes disable sessionStorage; local history still works.
  }
}

function currentConversation() {
  return state.conversations.find((item) => item.id === state.currentConversationId) || null;
}

function hydrateConversation(conversation) {
  state.currentConversationId = conversation.id;
  setWindowConversationId(conversation.id);
  state.conversationTitle = conversation.title || "管家对话";
  state.messages = Array.isArray(conversation.messages) && conversation.messages.length
    ? conversation.messages
    : initialMessages();
  restoreFusionState(conversation.fusion);
  state.session = conversation.session || null;
  state.messageStickToBottom = true;
  localStorage.setItem(CURRENT_CONVERSATION_KEY, conversation.id);
  localStorage.setItem(SESSION_KEY, JSON.stringify(state.session || null));
  updateConversationTitle();
  renderMessages();
  renderFusionPanel();
  renderConversationHistory();
  if (state.started) {
    playBgm();
  }
}

function initConversations() {
  // Each page entry begins in a separate chat. Previous chats remain in
  // history, but are never restored as the active conversation on launch.
  setWindowConversationId("");
  startFreshConversationOnLaunch();
}

function startFreshConversationOnLaunch() {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(CURRENT_CONVERSATION_KEY);
  state.session = null;
  state.conversations = loadConversationStore();
  const conversation = newConversation();
  state.conversations.unshift(conversation);
  hydrateConversation(conversation);
  saveConversationStore();
}

function persistConversation() {
  const conversation = currentConversation();
  if (!conversation) {
    return;
  }
  conversation.messages = state.messages;
  conversation.fusion = serializeFusionState();
  conversation.session = state.session;
  conversation.title = state.conversationTitle || conversation.title || "管家对话";
  conversation.updatedAt = Date.now();
  state.conversations = [
    conversation,
    ...state.conversations.filter((item) => item.id !== conversation.id),
  ];
  saveConversationStore();
  renderConversationHistory();
  scheduleCloudConversationSync(conversation);
}

function hasConversationContent(conversation) {
  return Boolean(conversation && Array.isArray(conversation.messages) && conversation.messages.some((message) => message && message.role === "user" && String(message.text || message.content || "").trim()));
}

function cloudConversationPayload(conversation) {
  return { title: conversation.title || "Butler chat", custom_title: Boolean(conversation.customTitle), messages: (conversation.messages || []).map((message) => ({ role: message.role, text: String(message.text || message.content || "") })), created_at: conversation.createdAt || Date.now(), updated_at: conversation.updatedAt || Date.now() };
}

async function saveCloudConversation(conversation) {
  if (!conversation || conversation.readOnly || !hasConversationContent(conversation) || !state.session?.token) return null;
  const data = await api(`/api/xhaus/conversations/${encodeURIComponent(conversation.id)}`, { method: "PUT", body: JSON.stringify(cloudConversationPayload(conversation)) });
  conversation.remote = true;
  return data && data.conversation ? data.conversation : null;
}

function scheduleCloudConversationSync(conversation) {
  if (!conversation || conversation.readOnly || !hasConversationContent(conversation) || !state.session?.token) return;
  clearTimeout(scheduleCloudConversationSync.timer);
  scheduleCloudConversationSync.timer = setTimeout(() => saveCloudConversation(conversation).catch(() => null), CLOUD_CONVERSATION_SYNC_DELAY);
}

function remoteConversationSummary(item) {
  return { id: item.id, title: item.title || "Butler chat", customTitle: Boolean(item.custom_title), messages: [], fusion: null, session: null, createdAt: item.created_at || Date.now(), updatedAt: item.updated_at || Date.now(), messageCount: item.message_count || 0, remote: true, readOnly: Boolean(item.read_only), source: item.source || "cloud" };
}

async function loadCloudConversation(id, { activate = true } = {}) {
  const summary = state.conversations.find((item) => item.id === id);
  if (!summary || !summary.remote) return null;
  state.currentConversationId = id;
  setWindowConversationId(id);
  await ensureSession(true);
  const data = await api(`/api/xhaus/conversations/${encodeURIComponent(id)}`);
  if (!data || !data.conversation) return null;
  const conversation = Object.assign(remoteConversationSummary(data.conversation), { messages: (data.conversation.messages || []).map((message) => ({ role: message.role, text: message.text || "" })), session: state.session });
  state.conversations = [conversation, ...state.conversations.filter((item) => item.id !== id)];
  if (activate) hydrateConversation(conversation);
  return conversation;
}

async function restoreAccountConversations({ migrateLocal = false } = {}) {
  if (!state.session?.token) await ensureSession(true);
  const local = migrateLocal ? state.conversations.slice() : [];
  for (const conversation of local) await saveCloudConversation(conversation);
  const data = await api("/api/xhaus/conversations");
  const remote = Array.isArray(data && data.conversations) ? data.conversations.map(remoteConversationSummary) : [];
  state.conversations = remote;
  if (!remote.length) {
    const fresh = newConversation();
    state.conversations = [fresh];
    hydrateConversation(fresh);
    saveConversationStore();
    return false;
  }
  await loadCloudConversation(remote[0].id);
  saveConversationStore();
  return true;
}

function updateConversationTitle() {
  const el = $("#conversationTitle");
  if (el) {
    el.textContent = state.conversationTitle || "管家对话";
  }
}

function maybeAutoTitle(text) {
  const conversation = currentConversation();
  if (!conversation || conversation.customTitle) {
    return;
  }
  const title = String(text || "").trim().slice(0, 24);
  if (!title) {
    return;
  }
  conversation.title = title;
  state.conversationTitle = title;
  updateConversationTitle();
}

function renderConversationHistory() {
  const root = $("#conversationHistory");
  if (!root) {
    return;
  }
  const list = state.conversations.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  root.innerHTML = list.length
    ? list
        .map((item) => {
          const active = item.id === state.currentConversationId ? " \u00b7 \u5f53\u524d" : "";
          const time = item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "";
          return `<div class="history-item">
            <div class="history-main" data-id="${escapeHtml(item.id)}">
              <span class="history-title">${escapeHtml(item.title || "\u7ba1\u5bb6\u5bf9\u8bdd")}${active}</span>
              <span class="history-meta">${escapeHtml(time)} \u00b7 ${item.messageCount || (item.messages || []).length} \u6761\u6d88\u606f</span>
            </div>
            <button class="small-button danger history-delete" type="button" data-id="${escapeHtml(item.id)}" data-title="${escapeHtml(item.title || "\u7ba1\u5bb6\u5bf9\u8bdd")}">\u5220\u9664</button>
          </div>`;
        })
        .join("")
    : '<div class="doc-item is-empty">\u6682\u65e0\u5386\u53f2\u5bf9\u8bdd</div>';
  root.querySelectorAll(".history-main").forEach((item) => {
    item.addEventListener("click", () => switchConversation(item.dataset.id).catch((err) => toast(readableError(err, "History load failed"))));
  });
  root.querySelectorAll(".history-delete").forEach((button) => {
    button.addEventListener("click", () => deleteConversation(button.dataset.id, button.dataset.title));
  });
}

function createMessageElement(role, assistantAvatar) {
  const isAssistant = role === "assistant";
  const el = document.createElement("div");
  el.className = role === "user" ? "message is-user" : "message";
  el.dataset.role = role;
  if (isAssistant) {
    const avatar = document.createElement("span");
    avatar.className = "message-avatar";
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.loading = "eager";
    setImageSrcIfChanged(img, assistantAvatar);
    avatar.appendChild(img);
    el.appendChild(avatar);
  }
  const bubble = document.createElement("div");
  bubble.className = isAssistant ? "bubble markdown" : "bubble";
  el.appendChild(bubble);
  return el;
}

function ensureMessageElement(root, index, role, assistantAvatar) {
  const existing = root.children[index] || null;
  if (!existing || existing.dataset.role !== role) {
    const next = createMessageElement(role, assistantAvatar);
    if (existing) {
      root.replaceChild(next, existing);
    } else {
      root.appendChild(next);
    }
    return next;
  }
  existing.className = role === "user" ? "message is-user" : "message";
  if (role === "assistant") {
    const img = existing.querySelector(".message-avatar img");
    if (!img) {
      const next = createMessageElement(role, assistantAvatar);
      root.replaceChild(next, existing);
      return next;
    }
    setImageSrcIfChanged(img, assistantAvatar);
  }
  return existing;
}

function updateMessageElement(el, message, assistantAvatar) {
  const role = message.role === "user" ? "user" : "assistant";
  const bubble = el.querySelector(".bubble");
  if (!bubble) {
    return;
  }
  const text = String(message.text || "");
  if (role === "assistant") {
    const img = el.querySelector(".message-avatar img");
    setImageSrcIfChanged(img, assistantAvatar);
    const pendingText = String(message.pendingText || currentAssistantPendingText()).trim();
    const liveUrl = safeHttpUrl(message.liveUrl);
    const renderKey = text || `__pending:${pendingText}:${liveUrl}`;
    if (el.__xhausRenderedText !== renderKey || el.__xhausRenderedRole !== role) {
      if (!text && pendingText) {
        bubble.className = "bubble markdown is-pending";
        const liveLink = liveUrl
          ? `<a class="gui-live-link" href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener noreferrer">打开实时执行画面 ↗</a>`
          : "";
        setHtmlIfChanged(bubble, `<span class="reply-pending">${escapeHtml(pendingText)}</span>${liveLink}`);
      } else {
        bubble.className = "bubble markdown";
        setHtmlIfChanged(bubble, renderMarkdown(text));
      }
      el.__xhausRenderedText = renderKey;
      el.__xhausRenderedRole = role;
    }
  } else if (el.__xhausRenderedText !== text || el.__xhausRenderedRole !== role) {
    bubble.className = "bubble";
    bubble.textContent = text;
    el.__xhausRenderedText = text;
    el.__xhausRenderedRole = role;
  }
}

function renderMessages() {
  const root = $("#messages");
  if (!root) {
    return;
  }
  const assistantAvatar = currentAssistantAvatar();
  const previousScrollTop = root.scrollTop;
  const distanceFromBottom = root.scrollHeight - root.scrollTop - root.clientHeight;
  const shouldStickToBottom = state.messageStickToBottom && distanceFromBottom < 160;
  while (root.children.length > state.messages.length) {
    root.removeChild(root.lastElementChild);
  }
  state.messages.forEach((message, index) => {
    const role = message.role === "user" ? "user" : "assistant";
    const el = ensureMessageElement(root, index, role, assistantAvatar);
    updateMessageElement(el, Object.assign({}, message, { role }), assistantAvatar);
  });
  if (shouldStickToBottom) {
    root.scrollTop = root.scrollHeight;
  } else {
    root.scrollTop = Math.min(previousScrollTop, Math.max(0, root.scrollHeight - root.clientHeight));
  }
}

function serializeFusionState() {
  const artifacts = Object.fromEntries(
    Object.entries(state.fusionArtifacts || {}).map(([id, artifact]) => [
      id,
      Object.assign({}, artifact, {
        nodes: (artifact.nodes || []).map((node) => {
          const { __fresh, ...rest } = node;
          return rest;
        }),
      }),
    ]),
  );
  return {
    open: state.fusionOpen,
    userClosed: state.fusionUserClosed,
    zoom: state.fusionZoom,
    activeId: state.activeFusionId,
    focusNodeId: state.fusionFocusNodeId,
    expandedDetailNodeId: state.fusionExpandedDetailNodeId,
    expandedGroups: state.fusionExpandedGroups,
    hiddenNodeIds: state.fusionHiddenNodeIds,
    order: state.fusionOrder,
    artifacts,
  };
}

function restoreFusionState(fusion) {
  const source = fusion && typeof fusion === "object" ? fusion : {};
  state.fusionOpen = !!source.open;
  state.fusionUserClosed = !!source.userClosed;
  state.fusionLoading = false;
  state.fusionError = "";
  state.fusionZoom = clampFusionZoom(source.zoom);
  state.activeFusionId = String(source.activeId || "");
  state.fusionFocusNodeId = String(source.focusNodeId || "");
  state.fusionExpandedDetailNodeId = String(source.expandedDetailNodeId || "");
  state.fusionExpandedGroups = source.expandedGroups && typeof source.expandedGroups === "object" ? source.expandedGroups : {};
  state.fusionHiddenNodeIds = source.hiddenNodeIds && typeof source.hiddenNodeIds === "object" ? source.hiddenNodeIds : {};
  state.fusionVisibleEdgeKeys = {};
  state.fusionOrder = Array.isArray(source.order) ? source.order.slice(0, 20) : [];
  state.fusionArtifacts = source.artifacts && typeof source.artifacts === "object"
    ? Object.fromEntries(Object.entries(source.artifacts).map(([id, artifact]) => [
        id,
        Object.assign({}, artifact, {
          nodes: (artifact.nodes || []).map((node) => Object.assign({}, node, { __fresh: false })),
        }),
      ]))
    : {};
}

function fusionArtifact() {
  return state.fusionArtifacts[state.activeFusionId] || null;
}

let fusionEdgeUpdateRaf = 0;

function scheduleFusionEdgeUpdate() {
  if (fusionEdgeUpdateRaf) {
    return;
  }
  fusionEdgeUpdateRaf = requestAnimationFrame(() => {
    fusionEdgeUpdateRaf = 0;
    updateFusionEdges();
  });
}

function ensureFusionShell() {
  if (!$("#fusionCanvasStyle")) {
    const style = document.createElement("style");
    style.id = "fusionCanvasStyle";
    style.textContent = `
      .fusion-canvas {
        position: fixed;
        top: var(--fusion-canvas-top, 88px);
        left: var(--fusion-canvas-left, auto);
        right: var(--fusion-canvas-right, 24px);
        bottom: auto;
        width: var(--fusion-canvas-width, min(560px, 44vw));
        height: var(--fusion-canvas-height, calc(100dvh - 112px));
        min-width: 360px;
        max-height: calc(100dvh - 24px);
        background:
          radial-gradient(circle at 12% -6%, rgba(255, 255, 255, 0.88), transparent 34%),
          radial-gradient(circle at 90% 112%, rgba(234, 198, 162, 0.28), transparent 32%),
          linear-gradient(165deg, rgba(255, 253, 249, 0.52), rgba(249, 228, 206, 0.36));
        border: 1px solid rgba(255, 255, 255, 0.62);
        border-radius: 28px;
        box-shadow:
          0 28px 58px rgba(126, 82, 50, 0.22),
          0 8px 24px rgba(255, 247, 238, 0.42),
          inset 0 1px 0 rgba(255, 255, 255, 0.9);
        backdrop-filter: blur(42px) saturate(1.2);
        -webkit-backdrop-filter: blur(42px) saturate(1.2);
        z-index: 48;
        display: flex;
        flex-direction: column;
        isolation: isolate;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
        transform: translateX(calc(100% + 28px));
        transition: transform 220ms ease, opacity 220ms ease;
      }
      .fusion-canvas::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        border: 1px solid rgba(255, 255, 255, 0.44);
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0));
        pointer-events: none;
        z-index: 0;
      }
      .fusion-canvas.is-open {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(0);
      }
      .fusion-canvas-header {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        padding: 18px 20px 14px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.32), rgba(250, 236, 219, 0.16));
      }
      .fusion-canvas-title {
        min-width: 0;
        display: grid;
        gap: 6px;
      }
      .fusion-canvas-title .fusion-title-main {
        display: inline-flex;
        align-items: flex-end;
        gap: 8px;
        width: fit-content;
        position: relative;
        color: #4b3421;
        font-size: 16px;
        line-height: 1.25;
        font-weight: 800;
        letter-spacing: 0.01em;
        padding-bottom: 6px;
      }
      .fusion-canvas-title .fusion-title-main::before {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        border-radius: 999px;
        background: linear-gradient(90deg, rgba(131, 94, 53, 0.44), rgba(131, 94, 53, 0.12));
      }
      .fusion-canvas-title #fusionTitle {
        position: relative;
        z-index: 1;
      }
      .fusion-canvas-title #fusionSubtitle {
        display: block;
        color: rgba(86, 60, 27, 0.62);
        font-size: 12px;
        font-weight: 700;
        margin-top: 1px;
      }
      .fusion-canvas-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
      }
      .fusion-zoom-label {
        min-width: 60px;
        padding: 8px 12px;
        border-radius: 999px;
        color: rgba(67, 47, 20, 0.84);
        font-size: 11px;
        font-weight: 800;
        text-align: center;
        background: #f4e7d8;
        box-shadow: inset 3px 3px 8px rgba(209, 178, 146, 0.38), inset -3px -3px 8px rgba(255, 255, 255, 0.92);
      }
      .fusion-icon-button,
      .fusion-launcher {
        border: 0;
        cursor: pointer;
        color: #5a4222;
        background: #f4e7d8;
        box-shadow:
          6px 7px 14px rgba(176, 136, 95, 0.24),
          -5px -5px 12px rgba(255, 255, 255, 0.92);
      }
      .fusion-icon-button {
        width: 34px;
        height: 34px;
        border-radius: 999px;
        font-size: 17px;
        font-weight: 700;
        line-height: 1;
      }
      .fusion-icon-button[data-fusion-action="zoom-reset"] {
        width: 50px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
      }
      .fusion-graph {
        position: relative;
        flex: 1;
        overflow: auto;
        padding: 18px 20px 28px;
        border-radius: 0 0 28px 28px;
        background:
          radial-gradient(circle at 14% 10%, rgba(255, 255, 255, 0.4), transparent 34%),
          linear-gradient(180deg, rgba(252, 244, 236, 0.36), rgba(244, 227, 209, 0.24));
        z-index: 1;
      }
      .fusion-visibility-bar {
        position: sticky;
        top: 0;
        z-index: 5;
        display: flex;
        gap: 10px;
        margin: -2px 0 12px;
        padding: 8px 2px 12px;
        overflow-x: auto;
      }
      .fusion-visibility-chip {
        border: 0;
        border-radius: 999px;
        padding: 8px 14px;
        font-size: 12px;
        font-weight: 800;
        white-space: nowrap;
        cursor: pointer;
        max-width: 156px;
      }
      .fusion-visibility-chip-label {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .fusion-visibility-chip.is-on {
        color: #fff;
        background: #2b2620;
        box-shadow: 0 8px 16px rgba(64, 45, 22, 0.28);
      }
      .fusion-visibility-chip.is-off {
        color: rgba(78, 58, 30, 0.56);
        background: #f4e7d8;
        box-shadow: inset 3px 3px 8px rgba(209, 178, 146, 0.38), inset -3px -3px 8px rgba(255, 255, 255, 0.92);
      }
      .fusion-visibility-chip.is-reset {
        color: rgba(63, 44, 14, 0.8);
        background: #efe0ce;
        box-shadow: inset 0 0 0 1px rgba(125, 85, 29, 0.16), 0 5px 10px rgba(150, 112, 73, 0.16);
      }
      .fusion-stage {
        position: relative;
        width: calc(var(--fusion-graph-width, 520px) * var(--fusion-zoom, 1));
        height: calc(var(--fusion-graph-height, 520px) * var(--fusion-zoom, 1));
        min-width: 100%;
        border-radius: 24px;
        box-shadow: inset 0 0 0 1px rgba(154, 120, 80, 0.08);
        background: linear-gradient(180deg, rgba(249, 240, 230, 0.74), rgba(243, 229, 212, 0.6));
      }
      .fusion-edge-layer {
        position: absolute;
        top: 0;
        left: 0;
        width: var(--fusion-graph-width, 520px);
        height: var(--fusion-graph-height, 520px);
        pointer-events: none;
        overflow: visible;
        transform-origin: top left;
        transform: scale(var(--fusion-zoom, 1));
      }
      .fusion-nodes {
        position: absolute;
        top: 0;
        left: 0;
        width: var(--fusion-graph-width, 520px);
        min-height: var(--fusion-graph-height, 520px);
        transform-origin: top left;
        transform: scale(var(--fusion-zoom, 1));
        z-index: 1;
        filter: drop-shadow(0 8px 14px rgba(131, 99, 68, 0.08));
      }
      .fusion-node {
        position: absolute;
        left: var(--fusion-node-x, 0px);
        top: var(--fusion-node-y, 0px);
        width: var(--fusion-node-width, 220px);
        border-radius: 24px;
        padding: 14px 14px 12px;
        background: linear-gradient(165deg, #f8f1e8, #f4e5d4 68%, #efddc9);
        border: 1px solid rgba(154, 119, 78, 0.16);
        box-shadow:
          12px 14px 24px rgba(150, 111, 72, 0.22),
          -8px -8px 18px rgba(255, 252, 247, 0.86),
          inset 1px 1px 0 rgba(255, 255, 255, 0.45);
        transform-origin: 22px 22px;
        transition: transform 260ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease, box-shadow 220ms ease;
        will-change: transform, opacity;
        cursor: grab;
        user-select: none;
        touch-action: none;
      }
      .fusion-node button {
        cursor: pointer;
      }
      .fusion-node.is-dragging {
        cursor: grabbing;
        box-shadow:
          14px 18px 30px rgba(138, 101, 61, 0.3),
          -6px -6px 14px rgba(255, 255, 255, 0.72);
        z-index: 4;
      }
      .fusion-node.is-new {
        animation: fusionNodeGrow 360ms cubic-bezier(.18,.88,.22,1.18) both;
      }
      @keyframes fusionNodeGrow {
        0% {
          opacity: 0;
          transform: translateY(14px) scale(.72);
          box-shadow: 0 2px 10px rgba(70, 51, 8, 0.03);
        }
        72% {
          opacity: 1;
          transform: translateY(-2px) scale(1.025);
        }
        100% {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }
      .fusion-node.is-type-navigation {
        background: linear-gradient(160deg, #ebf2ff, #dbe9ff 62%, #d1e2ff);
        border-color: rgba(83, 126, 192, 0.24);
      }
      .fusion-node:not(.is-type-navigation) {
        background: linear-gradient(165deg, #f8f1e8, #f4e5d4 68%, #efddc9);
        border-color: rgba(154, 119, 78, 0.16);
      }
      .fusion-node-head {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        color: #3f2f1e;
        font-weight: 700;
        font-size: 13px;
        line-height: 1.28;
      }
      .fusion-node-icon {
        width: 30px;
        height: 30px;
        border-radius: 11px;
        display: grid;
        place-items: center;
        color: #6c4b2c;
        background: #f4e7d8;
        box-shadow: inset 2px 2px 4px rgba(206, 172, 139, 0.34), inset -2px -2px 4px rgba(255, 255, 255, 0.88);
        font-size: 13px;
      }
      .fusion-node-title-row {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: 100%;
      }
      .fusion-node-title-text {
        display: inline-block;
        max-width: 100%;
      }
      .fusion-node-kind {
        color: rgba(78, 58, 34, 0.56);
        font-size: 11px;
        margin-top: 4px;
      }
      .fusion-node-status {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border-radius: 999px;
        padding: 5px 10px;
        color: #5a3e1f;
        background: #efe1cf;
        box-shadow: inset 2px 2px 6px rgba(198, 164, 131, 0.4), inset -2px -2px 6px rgba(255, 255, 255, 0.86);
        font-size: 11px;
        font-weight: 800;
        white-space: nowrap;
      }
      .fusion-node-data {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
        gap: 8px;
        margin-top: 12px;
      }
      .fusion-kv {
        border-radius: 12px;
        padding: 7px 8px;
        background: rgba(255, 250, 243, 0.86);
        box-shadow: inset 1px 1px 0 rgba(255, 255, 255, 0.8), inset -1px -1px 0 rgba(213, 181, 148, 0.18);
      }
      .fusion-kv span {
        display: block;
        color: rgba(84, 61, 34, 0.58);
        font-size: 11px;
      }
      .fusion-kv strong {
        display: -webkit-box;
        color: #4d3822;
        font-size: 12px;
        margin-top: 3px;
        overflow-wrap: anywhere;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
      }
      .fusion-progress-block {
        margin-top: 10px;
        padding: 8px 9px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.56);
      }
      .fusion-progress-track {
        position: relative;
        height: 8px;
        border-radius: 999px;
        background: rgba(117, 95, 31, 0.16);
        overflow: hidden;
      }
      .fusion-progress-fill {
        position: absolute;
        top: 0;
        left: 0;
        bottom: 0;
        width: 0%;
        border-radius: inherit;
        background: linear-gradient(90deg, #f0a35d, #ff7f73);
        box-shadow: 0 4px 12px rgba(241, 129, 97, 0.24);
      }
      .fusion-progress-meta {
        margin-top: 6px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        color: rgba(55, 45, 19, 0.72);
        font-size: 11px;
        font-weight: 700;
      }
      .fusion-route-map {
        position: relative;
        margin-top: 10px;
        height: 112px;
        border-radius: 16px;
        border: 1px solid rgba(127, 159, 193, 0.28);
        overflow: hidden;
        background:
          linear-gradient(180deg, rgba(232, 244, 255, 0.84), rgba(212, 229, 246, 0.82));
        box-shadow: inset 2px 2px 6px rgba(142, 173, 206, 0.26), inset -2px -2px 6px rgba(255, 255, 255, 0.88);
      }
      .fusion-route-map::before {
        content: "";
        position: absolute;
        inset: 0;
        background:
          linear-gradient(90deg, rgba(255, 255, 255, 0.46) 1px, transparent 1px),
          linear-gradient(0deg, rgba(255, 255, 255, 0.46) 1px, transparent 1px);
        background-size: 18px 18px;
        opacity: 0.54;
      }
      .fusion-route-map.is-live::before {
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.24), rgba(255, 255, 255, 0));
        opacity: 1;
      }
      .fusion-route-map svg {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: 2;
      }
      .fusion-route-map img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        z-index: 1;
      }
      .fusion-route-empty {
        position: absolute;
        inset: 0;
        z-index: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 10px;
        text-align: center;
        color: rgba(86, 71, 54, 0.72);
        font-size: 11px;
        font-weight: 700;
      }
      .fusion-route-path {
        fill: none;
        stroke: rgba(70, 123, 173, 0.86);
        stroke-width: 3.4;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .fusion-route-pin {
        position: absolute;
        z-index: 3;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        border: 2px solid rgba(255, 255, 255, 0.88);
        color: #fff;
        font-size: 11px;
        font-weight: 800;
        box-shadow: 0 6px 14px rgba(56, 72, 92, 0.24);
      }
      .fusion-route-pin.start {
        left: 10px;
        bottom: 16px;
        background: #2d9c6f;
      }
      .fusion-route-pin.end {
        right: 10px;
        top: 12px;
        background: #ff7f73;
      }
      .fusion-route-labels {
        margin-top: 7px;
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 8px;
      }
      .fusion-route-labels span {
        display: block;
        min-width: 0;
        padding: 5px 7px;
        border-radius: 10px;
        background: rgba(251, 246, 239, 0.86);
        color: rgba(71, 53, 29, 0.82);
        font-size: 11px;
        font-weight: 800;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
      }
      .fusion-route-actions {
        margin-top: 7px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .fusion-route-provider {
        display: inline-flex;
        align-items: center;
        border-radius: 999px;
        padding: 4px 9px;
        background: rgba(255, 248, 240, 0.84);
        color: rgba(107, 73, 47, 0.74);
        font-size: 10px;
        font-weight: 800;
      }
      .fusion-route-link {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 999px;
        padding: 5px 10px;
        color: #87563d;
        text-decoration: none;
        background: rgba(255, 246, 237, 0.9);
        box-shadow: inset 0 0 0 1px rgba(214, 163, 126, 0.24);
        font-size: 10px;
        font-weight: 900;
      }
      .fusion-route-link:hover {
        color: #6b3f2c;
      }
      .fusion-route-error {
        display: inline-flex;
        align-items: center;
        border-radius: 999px;
        padding: 4px 9px;
        background: rgba(255, 241, 233, 0.92);
        color: #9a5b45;
        font-size: 10px;
        font-weight: 800;
      }
      .fusion-line-flower {
        position: relative;
        display: inline-block;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        border: 1px solid rgba(126, 91, 54, 0.55);
      }
      .fusion-line-flower::before,
      .fusion-line-flower::after {
        content: "";
        position: absolute;
        border-radius: 50%;
        border: 1px solid rgba(126, 91, 54, 0.55);
      }
      .fusion-line-flower::before {
        width: 7px;
        height: 7px;
        top: -4px;
        left: 2px;
        background: transparent;
      }
      .fusion-line-flower::after {
        width: 1px;
        height: 7px;
        border: 0;
        border-radius: 999px;
        background: rgba(126, 91, 54, 0.48);
        left: 5px;
        top: 11px;
      }
      .fusion-line-flower.is-inline {
        width: 10px;
        height: 10px;
      }
      .fusion-status-adorn {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        margin-left: 2px;
      }
      .fusion-status-heart {
        font-size: 12px;
        line-height: 1;
        color: rgba(160, 92, 84, 0.92);
      }
      .fusion-port {
        position: absolute;
        width: 10px;
        height: 10px;
        border: 1px solid rgba(255, 255, 255, 0.85);
        border-radius: 50%;
        background: #b08a62;
        box-shadow: 0 0 0 1px rgba(126, 91, 54, 0.2);
      }
      .fusion-port[data-port="top"] { left: 50%; top: -6px; transform: translateX(-50%); }
      .fusion-port[data-port="right"] { right: -6px; top: 50%; transform: translateY(-50%); }
      .fusion-port[data-port="bottom"] { left: 50%; bottom: -6px; transform: translateX(-50%); }
      .fusion-port[data-port="left"] { left: -6px; top: 50%; transform: translateY(-50%); }
      .fusion-empty {
        border: 1px dashed rgba(98, 75, 14, 0.28);
        border-radius: 22px;
        padding: 20px;
        color: rgba(69, 52, 26, 0.72);
        background: rgba(248, 238, 225, 0.72);
      }
      .fusion-edge-layer path {
        animation: fusionEdgeDraw 280ms ease both;
      }
      .fusion-edge-layer .fusion-edge-sequence {
        stroke: rgba(133, 96, 57, 0.78);
        stroke-width: 3;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .fusion-edge-layer .fusion-edge-causal {
        stroke: rgba(92, 78, 60, 0.72);
        stroke-width: 2.8;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .fusion-edge-layer .fusion-edge-compare {
        stroke: rgba(148, 114, 74, 0.66);
        stroke-width: 2.6;
        stroke-linecap: round;
        stroke-dasharray: 6 5;
      }
      .fusion-edge-label {
        fill: #fff8df;
        stroke: rgba(73, 46, 8, 0.52);
        stroke-width: 2px;
        paint-order: stroke fill;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 1px;
        pointer-events: none;
      }
      .fusion-progress-footer {
        flex-shrink: 0;
        padding: 11px 18px 14px;
        border-top: 1px solid rgba(127, 99, 18, 0.14);
        border-radius: 0 0 18px 18px;
        background: rgba(255, 244, 225, 0.9);
      }
      .fusion-progress-footer[hidden] {
        display: none;
      }
      .fusion-progress-footer-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 7px;
        color: rgba(63, 45, 11, 0.78);
        font-size: 12px;
        font-weight: 800;
      }
      .fusion-progress-footer-track {
        position: relative;
        height: 9px;
        border-radius: 999px;
        background: rgba(117, 88, 23, 0.16);
        overflow: hidden;
      }
      .fusion-progress-footer-fill {
        position: absolute;
        inset: 0 auto 0 0;
        width: 0%;
        border-radius: inherit;
        background: linear-gradient(90deg, #f0a35d, #ffcf5d);
        box-shadow: 0 6px 14px rgba(205, 125, 38, 0.26);
        transition: width 280ms ease;
      }
      .fusion-progress-footer-next {
        margin-top: 6px;
        color: rgba(63, 45, 11, 0.6);
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      @keyframes fusionEdgeDraw {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .fusion-launcher {
        position: fixed;
        right: var(--fusion-launcher-right, 18px);
        left: var(--fusion-launcher-left, auto);
        top: var(--fusion-launcher-top, 50%);
        z-index: 47;
        border-radius: 999px;
        padding: 10px 13px;
        font-size: 13px;
        opacity: 0;
        pointer-events: none;
        transform: translateY(-50%) translateX(10px);
        transition: opacity 180ms ease, transform 180ms ease;
      }
      .fusion-launcher.is-show {
        opacity: 1;
        pointer-events: auto;
        transform: translateY(-50%) translateX(0);
      }
      body.fusion-open .xhaus-chat-home .lower-control-row {
        opacity: 0 !important;
        pointer-events: none !important;
        visibility: hidden !important;
        transition: opacity 180ms ease, visibility 0s linear 180ms !important;
      }
      body.fusion-open .control-backdrop:not([hidden]) {
        display: none !important;
      }
      .fusion-canvas.is-linear {
        border-radius: 30px;
        background:
          radial-gradient(circle at 12% -6%, rgba(255, 255, 255, 0.88), transparent 34%),
          radial-gradient(circle at 90% 112%, rgba(234, 198, 162, 0.28), transparent 32%),
          linear-gradient(165deg, rgba(255, 253, 249, 0.52), rgba(249, 228, 206, 0.36));
        border: 1px solid rgba(255, 255, 255, 0.62);
        box-shadow:
          0 28px 58px rgba(126, 82, 50, 0.22),
          0 8px 24px rgba(255, 247, 238, 0.42),
          inset 0 1px 0 rgba(255, 255, 255, 0.9);
        backdrop-filter: blur(42px) saturate(1.2);
        -webkit-backdrop-filter: blur(42px) saturate(1.2);
      }
      .fusion-canvas.is-linear .fusion-canvas-header {
        padding: 14px 16px 10px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.32), rgba(250, 236, 219, 0.16));
      }
      .fusion-canvas.is-linear .fusion-canvas-title .fusion-title-main {
        color: #79513a;
        font-size: 15px;
      }
      .fusion-canvas.is-linear .fusion-canvas-title #fusionSubtitle {
        color: rgba(124, 84, 57, 0.72);
      }
      .fusion-canvas.is-linear .fusion-zoom-label {
        min-width: 0;
        padding: 7px 10px;
        color: #9a644e;
        background: rgba(255, 252, 248, 0.62);
        box-shadow: inset 0 0 0 1px rgba(228, 182, 148, 0.22);
      }
      .fusion-canvas.is-linear .fusion-icon-button {
        width: 32px;
        height: 32px;
        color: #9b614c;
        background: rgba(255, 252, 248, 0.66);
        box-shadow: inset 0 0 0 1px rgba(218, 165, 128, 0.22), 0 8px 18px rgba(164, 98, 54, 0.12);
      }
      .fusion-canvas.is-linear .fusion-graph {
        padding: 10px 14px 16px;
        background:
          radial-gradient(circle at 88% 4%, rgba(255, 255, 255, 0.42), transparent 30%),
          linear-gradient(180deg, rgba(252, 244, 236, 0.36), rgba(244, 227, 209, 0.24));
      }
      .fusion-workflow {
        display: grid;
        gap: 10px;
        padding: 0 1px 8px;
      }
      .fusion-workflow-card {
        position: relative;
        display: grid;
        gap: 9px;
        border-radius: 20px;
        padding: 10px 11px;
        border: 1px solid rgba(229, 196, 166, 0.34);
        background:
          linear-gradient(145deg, rgba(255, 255, 255, 0.66), rgba(255, 245, 233, 0.42)),
          rgba(255, 250, 244, 0.5);
        box-shadow:
          0 10px 20px rgba(150, 92, 48, 0.12),
          inset 0 1px 0 rgba(255, 255, 255, 0.78);
        transition: transform 260ms ease, box-shadow 260ms ease, opacity 220ms ease;
        overflow: hidden;
      }
      .fusion-workflow-card.is-completed {
        padding: 8px 10px;
        border-color: rgba(177, 213, 182, 0.38);
        background: linear-gradient(145deg, rgba(248, 255, 247, 0.7), rgba(248, 242, 228, 0.44));
        animation: fusionCardCollapse 240ms ease both;
      }
      .fusion-workflow-card.is-active {
        padding: 12px;
        border-color: rgba(255, 130, 110, 0.58);
        background:
          radial-gradient(circle at 0% 0%, rgba(255, 255, 255, 0.72), transparent 40%),
          linear-gradient(150deg, rgba(255, 248, 241, 0.78), rgba(255, 228, 212, 0.58));
        box-shadow:
          0 16px 30px rgba(237, 99, 79, 0.22),
          inset 0 0 0 1px rgba(255, 255, 255, 0.56);
        animation: fusionCardExpand 280ms ease both;
      }
      .fusion-workflow-card.is-pending {
        opacity: 0.86;
      }
      @keyframes fusionCardExpand {
        from {
          transform: translateY(6px) scale(0.985);
          opacity: 0.76;
        }
        to {
          transform: translateY(0) scale(1);
          opacity: 1;
        }
      }
      @keyframes fusionCardCollapse {
        from {
          transform: translateY(-2px) scale(1.01);
          opacity: 1;
        }
        to {
          transform: translateY(0) scale(1);
          opacity: 0.92;
        }
      }
      .fusion-workflow-card-head {
        display: grid;
        grid-template-columns: auto auto minmax(0, 1fr) auto auto;
        align-items: center;
        gap: 9px;
      }
      .fusion-step-index {
        display: grid;
        width: 24px;
        height: 24px;
        place-items: center;
        border-radius: 999px;
        color: #8e6045;
        background: rgba(255, 251, 246, 0.82);
        box-shadow: inset 0 0 0 1px rgba(210, 157, 118, 0.24);
        font-size: 11px;
        font-weight: 900;
      }
      .fusion-workflow-card.is-completed .fusion-step-index {
        color: #4c9c5c;
        background: rgba(231, 249, 231, 0.78);
      }
      .fusion-workflow-card.is-active .fusion-step-index {
        color: #fff;
        background: linear-gradient(135deg, #ff8a7a, #ff6e65);
        box-shadow: 0 9px 18px rgba(245, 100, 82, 0.24);
      }
      .fusion-step-icon {
        display: grid;
        width: 28px;
        height: 28px;
        place-items: center;
        border-radius: 10px;
        color: #b36f50;
        background: rgba(255, 238, 223, 0.78);
        font-size: 12px;
        font-weight: 900;
      }
      .fusion-workflow-card.is-completed .fusion-step-icon {
        color: #4da35d;
        background: rgba(224, 246, 225, 0.78);
      }
      .fusion-workflow-card.is-active .fusion-step-icon {
        color: #ff6d63;
        background: rgba(255, 225, 216, 0.9);
      }
      .fusion-step-title {
        min-width: 0;
        display: grid;
        gap: 2px;
      }
      .fusion-step-title strong {
        display: block;
        overflow: hidden;
        color: #6c432f;
        font-size: 13px;
        font-weight: 900;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-step-title span {
        overflow: hidden;
        color: rgba(134, 91, 62, 0.62);
        font-size: 10px;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-step-state {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border-radius: 999px;
        padding: 5px 8px;
        color: #a06a51;
        background: rgba(255, 249, 243, 0.76);
        font-size: 10px;
        font-weight: 900;
        white-space: nowrap;
      }
      .fusion-workflow-card.is-completed .fusion-step-state {
        color: #58a965;
      }
      .fusion-workflow-card.is-active .fusion-step-state {
        color: #ff695f;
      }
      .fusion-step-done {
        display: grid;
        width: 15px;
        height: 15px;
        place-items: center;
        border-radius: 999px;
        color: #fff;
        background: #5dbc6a;
        font-size: 10px;
        line-height: 1;
      }
      .fusion-step-pulse {
        display: inline-grid;
        grid-auto-flow: column;
        align-items: end;
        gap: 2px;
      }
      .fusion-step-pulse i {
        display: block;
        width: 3px;
        border-radius: 999px;
        background: #ff7468;
      }
      .fusion-step-pulse i:nth-child(1) { height: 6px; opacity: .55; }
      .fusion-step-pulse i:nth-child(2) { height: 10px; opacity: .82; }
      .fusion-step-pulse i:nth-child(3) { height: 7px; opacity: .66; }
      .fusion-overview-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        min-width: 0;
      }
      .fusion-overview-chip,
      .fusion-detail-chip {
        min-width: 0;
        border-radius: 10px;
        padding: 5px 7px;
        color: rgba(111, 72, 47, 0.82);
        background: rgba(255, 251, 246, 0.7);
        box-shadow: inset 0 0 0 1px rgba(218, 165, 128, 0.12);
        font-size: 10px;
        font-weight: 800;
      }
      .fusion-overview-chip {
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-active-body {
        display: grid;
        gap: 10px;
        animation: fusionActiveBodyExpand 280ms ease both;
      }
      @keyframes fusionActiveBodyExpand {
        from {
          opacity: 0;
          transform: translateY(-6px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }
      .fusion-detail-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 7px;
      }
      .fusion-detail-chip span {
        display: block;
        color: rgba(139, 91, 61, 0.56);
        font-size: 9px;
      }
      .fusion-detail-chip strong {
        display: -webkit-box;
        margin-top: 2px;
        overflow: hidden;
        color: #6d4531;
        font-size: 11px;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
      }
      .fusion-active-route {
        display: grid;
        grid-template-columns: minmax(160px, 1fr) minmax(160px, 1fr);
        gap: 10px;
        align-items: stretch;
      }
      .fusion-active-route .fusion-route-map {
        height: 150px;
        margin-top: 0;
      }
      .fusion-route-meta {
        display: grid;
        gap: 7px;
      }
      .fusion-transport-list {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        margin-top: 10px;
      }
      .fusion-transport-card {
        display: flex;
        flex-direction: column;
        min-width: 0;
        border-radius: 12px;
        padding: 9px 10px;
        background: rgba(255, 251, 246, 0.74);
        box-shadow: inset 0 0 0 1px rgba(220, 164, 122, 0.14);
      }
      .fusion-transport-card.is-transit {
        background: rgba(241, 250, 244, 0.78);
        box-shadow: inset 0 0 0 1px rgba(107, 181, 128, 0.18);
      }
      .fusion-transport-card.is-taxi {
        background: rgba(246, 250, 255, 0.78);
        box-shadow: inset 0 0 0 1px rgba(103, 151, 200, 0.18);
      }
      .fusion-transport-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .fusion-transport-head strong {
        min-width: 0;
        color: #59402e;
        font-size: 12px;
        font-weight: 950;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-transport-badge {
        flex: 0 0 auto;
        border-radius: 999px;
        padding: 3px 7px;
        color: rgba(90, 65, 45, 0.68);
        background: rgba(255, 255, 255, 0.66);
        font-size: 9px;
        font-weight: 900;
      }
      .fusion-transport-metrics {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 5px;
        margin-top: 8px;
      }
      .fusion-transport-metrics span {
        min-width: 0;
        border-radius: 8px;
        padding: 5px 6px;
        color: rgba(84, 61, 43, 0.78);
        background: rgba(255, 255, 255, 0.58);
        font-size: 10px;
        font-weight: 850;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-transport-strategy,
      .fusion-transport-lines {
        margin-top: 7px;
        color: rgba(92, 68, 50, 0.68);
        font-size: 10px;
        font-weight: 780;
        line-height: 1.35;
        overflow-wrap: anywhere;
      }
      .fusion-transport-lines {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .fusion-transport-line {
        max-width: 100%;
        border-radius: 999px;
        padding: 3px 7px;
        color: rgba(72, 93, 76, 0.82);
        background: rgba(255, 255, 255, 0.62);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-transport-link {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-top: 8px;
        border-radius: 999px;
        padding: 5px 9px;
        color: #75533d;
        text-decoration: none;
        background: rgba(255, 255, 255, 0.72);
        box-shadow: inset 0 0 0 1px rgba(199, 147, 107, 0.18);
        font-size: 10px;
        font-weight: 900;
      }
      .fusion-card-confirm {
        align-self: flex-start;
        margin-top: auto;
        padding: 7px 11px;
        font-size: 10px;
      }
      .fusion-queue-hero {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        border-radius: 16px;
        padding: 12px;
        background: rgba(255, 247, 239, 0.7);
        box-shadow: inset 0 0 0 1px rgba(224, 164, 123, 0.16);
      }
      .fusion-queue-number {
        color: #ff6e65;
        font-size: 30px;
        font-weight: 950;
        line-height: 1;
      }
      .fusion-queue-hero span {
        color: rgba(119, 76, 50, 0.68);
        font-size: 11px;
        font-weight: 800;
      }
      .fusion-options-list {
        display: grid;
        gap: 7px;
      }
      .fusion-option-item {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
        border-radius: 12px;
        padding: 8px 9px;
        color: #6d4632;
        background: rgba(255, 251, 246, 0.7);
        box-shadow: inset 0 0 0 1px rgba(220, 164, 122, 0.12);
        font-size: 11px;
        font-weight: 800;
      }
      .fusion-option-item span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fusion-node-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-start;
        gap: 8px;
        margin-top: 10px;
      }
      .fusion-action-btn {
        border: 0;
        border-radius: 999px;
        padding: 8px 12px;
        color: #fff;
        background: linear-gradient(135deg, #ff8a7a, #ff6f63);
        box-shadow: 0 12px 22px rgba(242, 102, 84, 0.22);
        font-size: 11px;
        font-weight: 900;
        cursor: pointer;
      }
      .fusion-stage-done {
        min-width: 62px;
        color: #8e5e45;
        background: rgba(255, 251, 246, 0.82);
        box-shadow: inset 0 0 0 1px rgba(222, 171, 134, 0.22);
      }
      .fusion-workflow-card.is-active .fusion-stage-done {
        color: #fff;
        background: linear-gradient(135deg, #ff8a7a, #ff6f63);
        box-shadow: 0 12px 22px rgba(242, 102, 84, 0.22);
      }
      .fusion-workflow-card.is-completed .fusion-stage-done {
        color: #4f9f5f;
        background: rgba(232, 249, 234, 0.86);
        box-shadow: inset 0 0 0 1px rgba(146, 206, 154, 0.28);
      }
      .fusion-action-btn:disabled {
        opacity: .64;
        cursor: default;
      }
      @media (max-width: 900px) {
        .fusion-canvas {
          top: auto;
          left: 12px;
          right: 12px;
          bottom: 12px;
          width: auto;
          min-width: 0;
          height: min(72vh, 640px);
        }
        .fusion-active-route {
          grid-template-columns: 1fr;
        }
        .fusion-transport-list {
          grid-template-columns: 1fr;
        }
      }
    `;
    document.head.appendChild(style);
  }

  if (!$("#fusionCanvas")) {
    const canvas = document.createElement("aside");
    canvas.id = "fusionCanvas";
    canvas.className = "fusion-canvas is-linear";
    canvas.setAttribute("aria-label", "App Fusion");
    canvas.innerHTML = `
      <div class="fusion-canvas-header">
        <div class="fusion-canvas-title">
          <strong class="fusion-title-main"><span id="fusionTitle">APP Fusion 工作台</span><span class="fusion-line-flower" aria-hidden="true"></span></strong>
          <span id="fusionSubtitle">线性工作流列表</span>
        </div>
        <div class="fusion-canvas-actions">
          <span id="fusionZoomLabel" class="fusion-zoom-label">Workflow</span>
          <button class="fusion-icon-button" type="button" data-fusion-action="close" title="关闭">×</button>
        </div>
      </div>
      <div id="fusionGraph" class="fusion-graph"></div>
      <div id="fusionProgressFooter" class="fusion-progress-footer" hidden></div>
    `;
    document.body.appendChild(canvas);
    const graph = canvas.querySelector("#fusionGraph");
    graph.addEventListener("scroll", scheduleFusionEdgeUpdate, { passive: true });
    graph.addEventListener("wheel", (event) => {
      if (canvas.classList.contains("is-linear")) {
        return;
      }
      if (!(event.ctrlKey || event.metaKey || event.altKey)) {
        return;
      }
      event.preventDefault();
      adjustFusionZoom(event.deltaY < 0 ? FUSION_ZOOM_STEP : -FUSION_ZOOM_STEP);
    }, { passive: false });
    canvas.querySelector('[data-fusion-action="zoom-in"]')?.addEventListener("click", () => {
      adjustFusionZoom(FUSION_ZOOM_STEP);
    });
    canvas.querySelector('[data-fusion-action="zoom-out"]')?.addEventListener("click", () => {
      adjustFusionZoom(-FUSION_ZOOM_STEP);
    });
    canvas.querySelector('[data-fusion-action="zoom-reset"]')?.addEventListener("click", () => {
      setFusionZoom(1);
    });
    canvas.querySelector('[data-fusion-action="minimize"]')?.addEventListener("click", () => {
      state.fusionOpen = false;
      renderFusionPanel();
      persistConversation();
    });
    canvas.querySelector('[data-fusion-action="close"]').addEventListener("click", () => {
      state.fusionOpen = false;
      state.fusionUserClosed = true;
      renderFusionPanel();
      persistConversation();
    });
  }

  if (!$("#fusionLauncher")) {
    const launcher = document.createElement("button");
    launcher.id = "fusionLauncher";
    launcher.className = "fusion-launcher";
    launcher.type = "button";
    launcher.textContent = "App Fusion";
    launcher.addEventListener("click", () => {
      state.fusionOpen = true;
      state.fusionUserClosed = false;
      renderFusionPanel();
      persistConversation();
    });
    document.body.appendChild(launcher);
  }

  syncFusionCanvasPlacement();
  updateFusionZoomLabel();
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clampFusionZoom(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 1;
  }
  return clampNumber(Number(numeric.toFixed(2)), FUSION_ZOOM_MIN, FUSION_ZOOM_MAX);
}

function updateFusionZoomLabel() {
  const label = $("#fusionZoomLabel");
  if (!label) {
    return;
  }
  const canvas = $("#fusionCanvas");
  if (canvas && canvas.classList.contains("is-linear")) {
    label.textContent = "线性工作流";
    return;
  }
  label.textContent = `${Math.round(state.fusionZoom * 100)}%`;
}

function setFusionZoom(nextZoom, options = {}) {
  const target = clampFusionZoom(nextZoom);
  const changed = Math.abs(target - state.fusionZoom) > 0.001;
  state.fusionZoom = target;
  updateFusionZoomLabel();
  if (changed) {
    renderFusionPanel();
    if (options.persist !== false) {
      persistConversation();
    }
  }
}

function adjustFusionZoom(delta, options = {}) {
  setFusionZoom(state.fusionZoom + delta, options);
}

function normalizeFusionPosition(position) {
  if (!position || typeof position !== "object") {
    return null;
  }
  const x = Number(position.x);
  const y = Number(position.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return {
    x: Math.max(0, Math.round(x)),
    y: Math.max(0, Math.round(y)),
  };
}

function syncFusionCanvasPlacement() {
  const canvas = $("#fusionCanvas");
  const launcher = $("#fusionLauncher");
  if (!canvas || !launcher) {
    return;
  }
  if (window.innerWidth <= 900) {
    canvas.style.removeProperty("--fusion-canvas-left");
    canvas.style.removeProperty("--fusion-canvas-right");
    canvas.style.removeProperty("--fusion-canvas-top");
    canvas.style.removeProperty("--fusion-canvas-width");
    canvas.style.removeProperty("--fusion-canvas-height");
    launcher.style.removeProperty("--fusion-launcher-left");
    launcher.style.removeProperty("--fusion-launcher-right");
    launcher.style.removeProperty("--fusion-launcher-top");
    return;
  }

  const board = document.querySelector("#appShell.xhaus-chat-home .sample-board");
  const chat = document.querySelector("#appShell.xhaus-chat-home .chat");
  if (!board || !chat) {
    return;
  }
  const boardRect = board.getBoundingClientRect();
  const chatRect = chat.getBoundingClientRect();

  if (canvas.classList.contains("is-linear")) {
    const butlerPanel = document.querySelector("#appShell.xhaus-chat-home .runtime-panel.butlers");
    if (butlerPanel) {
      const butlerRect = butlerPanel.getBoundingClientRect();
      const top = Math.max(12, Math.round(butlerRect.bottom + 10));
      const minLeft = Math.round(chatRect.right + 12);
      const preferredLeft = Math.round(butlerRect.left + 6);
      const left = Math.max(minLeft, preferredLeft);
      const maxWidth = Math.max(360, Math.round(boardRect.right - left - 10));
      const width = clampNumber(Math.round(butlerRect.width - 8), 390, Math.min(540, maxWidth));
      const maxBottom = Math.min(Math.round(boardRect.bottom - 10), window.innerHeight - 12);
      const height = Math.max(320, Math.round(maxBottom - top));
      canvas.style.setProperty("--fusion-canvas-top", `${top}px`);
      canvas.style.setProperty("--fusion-canvas-left", `${left}px`);
      canvas.style.setProperty("--fusion-canvas-right", "auto");
      canvas.style.setProperty("--fusion-canvas-width", `${width}px`);
      canvas.style.setProperty("--fusion-canvas-height", `${height}px`);
      launcher.style.setProperty("--fusion-launcher-top", `${Math.round(top + height / 2)}px`);
      launcher.style.setProperty("--fusion-launcher-left", `${Math.round(left + width - 14)}px`);
      launcher.style.setProperty("--fusion-launcher-right", "auto");
      return;
    }
  }

  const componentRects = Array.from(document.querySelectorAll(
    "#appShell.xhaus-chat-home .lower-control-row > .skill-card, " +
    "#appShell.xhaus-chat-home .lower-control-row > .memory-card, " +
    "#appShell.xhaus-chat-home .lower-control-row > .satellite-card",
  ))
    .map((el) => el.getBoundingClientRect())
    .filter((rect) => rect.width > 24 && rect.height > 24);
  if (componentRects.length) {
    const bounds = componentRects.reduce((acc, rect) => ({
      left: Math.min(acc.left, rect.left),
      top: Math.min(acc.top, rect.top),
      right: Math.max(acc.right, rect.right),
      bottom: Math.max(acc.bottom, rect.bottom),
    }), {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: 0,
      bottom: 0,
    });
    const margin = 2;
    const left = Math.max(12, Math.round(bounds.left - margin));
    const top = Math.max(12, Math.round(bounds.top - margin));
    const width = clampNumber(Math.round(bounds.right - bounds.left + margin * 2), 340, Math.max(340, window.innerWidth - left - 12));
    const height = clampNumber(Math.round(bounds.bottom - bounds.top + margin * 2), 360, Math.max(360, window.innerHeight - top - 12));
    canvas.style.setProperty("--fusion-canvas-top", `${top}px`);
    canvas.style.setProperty("--fusion-canvas-left", `${left}px`);
    canvas.style.setProperty("--fusion-canvas-right", "auto");
    canvas.style.setProperty("--fusion-canvas-width", `${width}px`);
    canvas.style.setProperty("--fusion-canvas-height", `${height}px`);
    launcher.style.setProperty("--fusion-launcher-top", `${Math.round(top + height / 2)}px`);
    launcher.style.setProperty("--fusion-launcher-left", `${Math.round(left + width - 14)}px`);
    launcher.style.setProperty("--fusion-launcher-right", "auto");
    return;
  }

  const availableWidth = Math.max(0, boardRect.right - chatRect.right - 26);
  const top = Math.max(12, Math.round(chatRect.top));
  const height = Math.max(360, Math.round(chatRect.height));

  if (availableWidth < 320) {
    canvas.style.setProperty("--fusion-canvas-left", "auto");
    canvas.style.setProperty("--fusion-canvas-right", "14px");
    canvas.style.setProperty("--fusion-canvas-top", `${top}px`);
    canvas.style.setProperty("--fusion-canvas-width", "min(560px, 44vw)");
    canvas.style.setProperty("--fusion-canvas-height", `${height}px`);
    launcher.style.removeProperty("--fusion-launcher-left");
    launcher.style.setProperty("--fusion-launcher-right", "14px");
    launcher.style.setProperty("--fusion-launcher-top", "50%");
    return;
  }

  const width = clampNumber(Math.round(availableWidth - 18), 320, 548);
  const leftBase = chatRect.right + (availableWidth - width) / 2;
  const left = clampNumber(
    Math.round(leftBase),
    Math.round(chatRect.right + 12),
    Math.round(boardRect.right - width - 8),
  );
  canvas.style.setProperty("--fusion-canvas-top", `${top}px`);
  canvas.style.setProperty("--fusion-canvas-left", `${left}px`);
  canvas.style.setProperty("--fusion-canvas-right", "auto");
  canvas.style.setProperty("--fusion-canvas-width", `${width}px`);
  canvas.style.setProperty("--fusion-canvas-height", `${height}px`);
  launcher.style.setProperty("--fusion-launcher-top", `${Math.round(top + height / 2)}px`);
  launcher.style.setProperty("--fusion-launcher-left", `${Math.round(left + width - 14)}px`);
  launcher.style.setProperty("--fusion-launcher-right", "auto");
}

function fusionNodeIcon(type) {
  const icons = {
    overview: "◎",
    navigation: "→",
    location: "⌖",
    price_compare: "¥",
    reservation: "#",
    queue: "Q",
    schedule: "T",
    confirmation: "!",
    progress: "↻",
    risk: "!",
    result: "✓",
    generic: "•",
  };
  return icons[type] || "•";
}

function fusionNodeKind(type) {
  const labels = {
    overview: "计划总览",
    navigation: "导航组件",
    location: "地点候选",
    price_compare: "比价组件",
    reservation: "预约组件",
    queue: "排队组件",
    schedule: "日程组件",
    confirmation: "待确认操作",
    progress: "任务进度",
    risk: "风险提示",
    result: "结果总结",
    generic: "通用组件",
  };
  return labels[type] || "模块组件";
}

function formatFusionValue(value) {
  if (Array.isArray(value)) {
    if (!value.length) {
      return "";
    }
    return value
      .slice(0, 4)
      .map((item) => {
        if (item && typeof item === "object") {
          return item.name || item.title || Object.values(item).filter(Boolean).slice(0, 3).join(" / ");
        }
        return String(item);
      })
      .join(" · ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .slice(0, 4)
      .map(([key, item]) => `${key}: ${item}`)
      .join(" · ");
  }
  const text = String(value);
  const valueMap = {
    "live data": "实时数据",
    unavailable: "服务未接入",
    "service unavailable": "服务未接入",
    mock: "服务未接入",
    pending: "待确认",
    planning: "规划中",
    ready: "已就绪",
    completed: "已完成",
    failed: "失败",
    "to confirm": "待确认",
    "understanding the planning context": "正在理解规划上下文",
    "waiting for more location details": "等待更多地点信息",
    "Check live availability before committing.": "确认前请检查实时可用性。",
  };
  return valueMap[text] || text;
}

function fusionDisplayTitle(node) {
  const title = String((node && node.title) || "");
  const type = fusionResolvedNodeType(node);
  const titleMap = {
    "Plan Overview": "计划总览",
    "Candidate Places": "地点候选",
    "Route And Ride": "路线与打车",
    "Price Compare": "价格比较",
    Reservation: "预约确认",
    Queue: "排队取号",
    Schedule: "日程安排",
    "Requirement Intake": "需求收集",
    "Task Progress": "任务进度",
    "Risks And Checks": "风险检查",
  };
  if (titleMap[title]) {
    return titleMap[title];
  }
  return title || fusionNodeKind(type);
}

function fusionDisplayActionLabel(action) {
  const label = String((action && (action.label || action.title)) || "Confirm");
  const labelMap = {
    Confirm: "确认预约",
    "Join queue": "加入排队",
    "Add to schedule": "加入日程",
    "Confirm ride": "确认打车",
  };
  return labelMap[label] || label;
}

function fusionDataEntries(data, limit = 8) {
  return Object.entries(data || {})
    .filter(([key, value]) =>
      !FUSION_HIDDEN_DATA_KEYS.has(key) &&
      value !== undefined &&
      value !== null &&
      String(value) !== "",
    )
    .slice(0, limit)
    .map(([key, value]) => {
      const labelMap = {
        request: "需求",
        provider: "来源",
        source: "数据",
        from: "出发",
        to: "到达",
        distance: "距离",
        distance_km: "距离",
        eta: "耗时",
        eta_min: "耗时",
        taxi_price: "打车价",
        strategy: "策略",
        map_provider: "地图",
        primary_transport: "主方案",
        budget: "预算",
        people: "人数",
        status: "状态",
        time: "时间",
        options: "候选",
        note: "备注",
        items: "提示",
        current: "当前",
        next: "下一步",
        action_status: "操作",
        action_result: "结果",
        wait_time: "等待",
        queue_status: "排队",
        availability: "可用性",
        calendar_status: "日历",
        latest_instruction: "最新指令",
        preserved_focus: "保留焦点",
        signals: "判断依据",
        stage: "阶段",
        updated_at: "更新",
      };
      const label = labelMap[key] || key;
      const display = formatFusionValue(value);
      return `<div class="fusion-kv"><span>${escapeHtml(label)}</span><strong>${escapeHtml(display)}</strong></div>`;
    })
    .join("");
}

function renderFusionActions(node) {
  const pending = fusionPendingActions(node);
  if (!pending.length) {
    return "";
  }
  return `<div class="fusion-node-actions">${pending
    .map((action) => fusionActionButton(action, node.id || ""))
    .join("")}</div>`;
}

function fusionVisibleEntryCount(node, limit = 8) {
  return Object.entries((node && node.data) || {})
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== "")
    .slice(0, limit)
    .length;
}

function fusionResolvedNodeType(node) {
  const safeNode = node || {};
  const baseType = safeNode.type || "generic";
  if (/^nav|navigation|route|ride|路线|导航/i.test(baseType)) {
    return "navigation";
  }
  if (/progress|进度/i.test(baseType)) {
    return "progress";
  }
  if (baseType === "generic" && /route|ride|路线|导航/i.test(String(safeNode.title || ""))) {
    return "navigation";
  }
  if (baseType === "generic" && /progress|进度/i.test(String(safeNode.title || ""))) {
    return "progress";
  }
  return baseType;
}

function fusionGroupId(node) {
  const explicit = String((node && (node.group_id || node.groupId)) || "").trim();
  if (explicit) {
    return explicit;
  }
  const type = fusionResolvedNodeType(node);
  if (type === "overview" || type === "navigation") return "primary";
  if (type === "location" || type === "price_compare") return "options";
  if (type === "reservation" || type === "queue" || type === "schedule" || type === "confirmation") return "actions";
  if (type === "progress" || type === "result") return "status";
  if (type === "risk") return "checks";
  return "context";
}

function fusionGroupMeta(groupId) {
  const key = String(groupId || "context");
  return FUSION_GROUP_META[key] || { label: key.replace(/[_-]+/g, " "), order: 100 };
}

function fusionGroupLabel(groupId) {
  return fusionGroupMeta(groupId).label;
}

function fusionNodeFocusRank(node, index = 0) {
  const explicit = Number(node && node.focus_rank);
  if (Number.isFinite(explicit)) {
    return explicit;
  }
  const type = fusionResolvedNodeType(node);
  const rank = {
    overview: 0,
    location: 12,
    navigation: 22,
    price_compare: 32,
    reservation: 44,
    queue: 46,
    schedule: 52,
    confirmation: 58,
    generic: 64,
    progress: 88,
    result: 92,
    risk: 900,
  }[type];
  return (Number.isFinite(rank) ? rank : 70) + index / 100;
}

function fusionEdgePriority(edge) {
  const explicit = Number(edge && edge.priority);
  if (Number.isFinite(explicit)) {
    return explicit;
  }
  const relation = edge && edge.relation;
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

function fusionEdgeKey(edge) {
  const safe = edge || {};
  const from = safe.from || {};
  const to = safe.to || {};
  return safe.id || `${from.node || ""}:${from.port || "right"}->${to.node || ""}:${to.port || "left"}:${safe.relation || "then"}`;
}

function fusionFocusBudget(total) {
  if (total <= FUSION_FOCUS_MIN_NODES + 1) {
    return total;
  }
  return clampNumber(
    Math.ceil(total * FUSION_FOCUS_RATIO),
    FUSION_FOCUS_MIN_NODES,
    Math.min(FUSION_FOCUS_MAX_NODES, total),
  );
}

function fusionExpandedGroupSet(artifactId) {
  const groups = state.fusionExpandedGroups && state.fusionExpandedGroups[artifactId];
  return new Set(Array.isArray(groups) ? groups.map(String) : []);
}

function setFusionExpandedGroup(artifactId, groupId, expanded) {
  const current = fusionExpandedGroupSet(artifactId);
  if (expanded) {
    current.add(groupId);
  } else {
    current.delete(groupId);
  }
  state.fusionExpandedGroups = Object.assign({}, state.fusionExpandedGroups, {
    [artifactId]: Array.from(current),
  });
}

function fusionEdgeTouchesNode(edge, nodeId) {
  const id = String(nodeId || "");
  return !!id && (String(edge?.from?.node || "") === id || String(edge?.to?.node || "") === id);
}

function fusionActiveFocusId(artifact, nodes) {
  const ids = new Set((nodes || []).map((node) => String(node.id || "")));
  if (state.fusionFocusNodeId && ids.has(String(state.fusionFocusNodeId))) {
    return String(state.fusionFocusNodeId);
  }
  if (artifact?.active_node_id && ids.has(String(artifact.active_node_id))) {
    return String(artifact.active_node_id);
  }
  const waiting = (nodes || []).find((node) => node.status === "waiting_confirmation");
  if (waiting) {
    return String(waiting.id);
  }
  const primary = (nodes || []).find((node) => !["overview", "risk", "progress", "result"].includes(fusionResolvedNodeType(node)));
  return primary ? String(primary.id) : String((nodes || [])[0]?.id || "");
}

function fusionFocusPathIds(artifact, nodes, activeId) {
  const ids = new Set((nodes || []).map((node) => String(node.id || "")));
  const rawPath = Array.isArray(artifact?.primary_path)
    ? artifact.primary_path
    : Array.isArray(artifact?.primary_path_ids)
      ? artifact.primary_path_ids
      : [];
  return rawPath.map(String).filter((id) => ids.has(id)).concat(activeId ? [activeId] : []);
}

function fusionNodeCanRenderInCanvas(node) {
  if (!node || !node.id || node.hidden === true) {
    return false;
  }
  const type = fusionResolvedNodeType(node);
  return type !== "progress" && type !== "risk";
}

function fusionHiddenNodeSet(artifactId) {
  const source = state.fusionHiddenNodeIds && state.fusionHiddenNodeIds[artifactId];
  return new Set(Array.isArray(source) ? source.map(String) : []);
}

function setFusionNodeVisible(artifactId, nodeId, visible) {
  const safeArtifactId = String(artifactId || "");
  const safeNodeId = String(nodeId || "");
  if (!safeArtifactId || !safeNodeId) {
    return;
  }
  const hidden = fusionHiddenNodeSet(safeArtifactId);
  if (visible) {
    hidden.delete(safeNodeId);
  } else {
    hidden.add(safeNodeId);
  }
  state.fusionHiddenNodeIds = Object.assign({}, state.fusionHiddenNodeIds, {
    [safeArtifactId]: Array.from(hidden),
  });
}

function resetFusionNodeVisibility(artifactId) {
  const safeArtifactId = String(artifactId || "");
  if (!safeArtifactId) {
    return;
  }
  state.fusionHiddenNodeIds = Object.assign({}, state.fusionHiddenNodeIds, {
    [safeArtifactId]: [],
  });
}

function buildFusionFocusView(artifact) {
  const artifactId = String(artifact?.artifact_id || "");
  const allNodes = (Array.isArray(artifact?.nodes) ? artifact.nodes : [])
    .filter((node) => fusionNodeCanRenderInCanvas(node));
  const hiddenSet = fusionHiddenNodeSet(artifactId);
  const nodes = allNodes.filter((node) => !hiddenSet.has(String(node.id || "")));
  const visibleNodeIds = new Set(nodes.map((node) => String(node.id || "")));
  const edges = (Array.isArray(artifact?.edges) ? artifact.edges : [])
    .filter((edge) => visibleNodeIds.has(String(edge?.from?.node || "")) && visibleNodeIds.has(String(edge?.to?.node || "")));
  const toggleItems = allNodes.map((node) => {
    const id = String(node.id || "");
    return {
      id,
      label: fusionDisplayTitle(node),
      visible: !hiddenSet.has(id),
    };
  });
  return {
    artifactId,
    activeId: fusionActiveFocusId(artifact, nodes.length ? nodes : allNodes),
    nodes,
    edges,
    edgeKeys: new Set(edges.map((edge) => fusionEdgeKey(edge))),
    groups: [],
    toggleItems,
    totalNodes: allNodes.length,
    visibleCount: nodes.length,
    hiddenCount: Math.max(0, allNodes.length - nodes.length),
  };
}

function renderFusionFocusSummary(view) {
  return "";
}

function renderFusionVisibilityBar(view) {
  const items = Array.isArray(view?.toggleItems) ? view.toggleItems : [];
  if (!items.length) {
    return "";
  }
  const chips = items
    .map((item) => `<button
      class="fusion-visibility-chip ${item.visible ? "is-on" : "is-off"}"
      type="button"
      aria-pressed="${item.visible ? "true" : "false"}"
      data-fusion-visibility-toggle="${escapeHtml(item.id)}"
      title="${escapeHtml(item.label || item.id)}"
    ><span class="fusion-visibility-chip-label">${escapeHtml(item.label || item.id)}</span></button>`)
    .join("");
  return `<div class="fusion-visibility-bar">
    <button class="fusion-visibility-chip is-reset" type="button" data-fusion-visibility-reset><span class="fusion-visibility-chip-label">全部显示</span></button>
    ${chips}
  </div>`;
}

function fusionArtifactProgress(artifact) {
  const nodes = Array.isArray(artifact?.nodes) ? artifact.nodes : [];
  const progressNode = nodes.find((node) => fusionResolvedNodeType(node) === "progress");
  const overview = nodes.find((node) => fusionResolvedNodeType(node) === "overview") || {};
  const overviewData = overview.data || {};
  if (progressNode) {
    const data = progressNode.data || {};
    return {
      percent: Math.round(fusionProgressPercent(progressNode)),
      current: formatFusionValue(data.current || overviewData.current || "规划中"),
      next: formatFusionValue(data.next || overviewData.next || "等待下一步"),
    };
  }
  const visibleNodes = nodes.filter((node) => !["overview", "risk", "progress"].includes(fusionResolvedNodeType(node)));
  const total = Math.max(1, visibleNodes.length);
  const completed = visibleNodes.filter((node) => ["completed", "skipped"].includes(node.status)).length;
  const executing = visibleNodes.some((node) => ["executing", "waiting_confirmation", "ready"].includes(node.status));
  const basePercent = completed ? (completed / total) * 100 : executing ? 42 : 18;
  return {
    percent: Math.round(clampNumber(basePercent, 0, 100)),
    current: formatFusionValue(overviewData.current || artifact?.status || "规划中"),
    next: formatFusionValue(overviewData.next || "等待下一步"),
  };
}

function renderFusionProgressFooter(artifact) {
  const progress = fusionArtifactProgress(artifact);
  return `<div class="fusion-progress-footer-head">
    <span>任务进度</span>
    <span>${progress.percent}%</span>
  </div>
  <div class="fusion-progress-footer-track" aria-hidden="true">
    <div class="fusion-progress-footer-fill" style="width:${progress.percent}%"></div>
  </div>
  <div class="fusion-progress-footer-next">${escapeHtml(progress.current)} · ${escapeHtml(progress.next)}</div>`;
}

function fusionNodeWidth(node, graphWidth) {
  const type = fusionResolvedNodeType(node);
  const entries = fusionVisibleEntryCount(node);
  const maxWidth = Math.max(178, Math.min(280, graphWidth - 8));
  const preferred = {
    overview: 254,
    location: 246,
    navigation: 232,
    price_compare: 230,
    reservation: 224,
    queue: 204,
    schedule: 210,
    progress: 196,
    risk: 202,
    generic: 214,
  }[type] || 214;
  return Math.min(maxWidth, Math.max(178, preferred + Math.min(entries, 4) * 5));
}

function fusionNodeHeightEstimate(node, width) {
  const type = fusionResolvedNodeType(node);
  const entries = fusionVisibleEntryCount(node);
  const columns = width >= 232 ? 2 : 1;
  const rows = Math.ceil(entries / columns);
  const actions = Array.isArray(node.actions) && node.actions.length ? 34 : 0;
  const visualAddon = type === "navigation"
    ? 138
    : type === "progress"
      ? 52
      : 0;
  return 56 + rows * 42 + actions + visualAddon;
}

function fusionGraphLayers(nodes, edges) {
  const list = Array.isArray(nodes) ? nodes : [];
  const ids = list.map((node) => String((node && node.id) || "")).filter(Boolean);
  const idSet = new Set(ids);
  const outgoing = new Map();
  const indegree = new Map();
  ids.forEach((id) => {
    outgoing.set(id, []);
    indegree.set(id, 0);
  });
  const validEdges = (Array.isArray(edges) ? edges : [])
    .map((edge) => ({
      from: String(edge && edge.from && edge.from.node ? edge.from.node : ""),
      to: String(edge && edge.to && edge.to.node ? edge.to.node : ""),
    }))
    .filter((edge) => edge.from && edge.to && edge.from !== edge.to && idSet.has(edge.from) && idSet.has(edge.to));
  validEdges.forEach((edge) => {
    outgoing.get(edge.from).push(edge.to);
    indegree.set(edge.to, (indegree.get(edge.to) || 0) + 1);
  });
  const levels = new Map();
  const queue = [];
  list.forEach((node) => {
    const id = String((node && node.id) || "");
    if (!id) {
      return;
    }
    if ((indegree.get(id) || 0) === 0) {
      levels.set(id, 0);
      queue.push(id);
    }
  });
  let cursor = 0;
  while (cursor < queue.length) {
    const id = queue[cursor++];
    const nextLevel = (levels.get(id) || 0) + 1;
    (outgoing.get(id) || []).forEach((to) => {
      if (nextLevel > (levels.get(to) || 0)) {
        levels.set(to, nextLevel);
      }
      const rest = (indegree.get(to) || 1) - 1;
      indegree.set(to, rest);
      if (rest === 0) {
        queue.push(to);
      }
    });
  }
  ids.forEach((id) => {
    if (!levels.has(id)) {
      levels.set(id, 0);
    }
  });
  let uniqueLevelCount = new Set(Array.from(levels.values())).size;
  if (uniqueLevelCount <= 1 && list.length > 2) {
    const columns = clampNumber(Math.round(Math.sqrt(list.length)), 2, 4);
    list.forEach((node, index) => {
      const id = String((node && node.id) || "");
      if (id) {
        levels.set(id, index % columns);
      }
    });
  }
  uniqueLevelCount = new Set(Array.from(levels.values())).size;
  if (uniqueLevelCount <= 2 && list.length >= 6) {
    const gridColumns = clampNumber(Math.round(Math.sqrt(list.length)), 3, 5);
    const ordered = list
      .slice()
      .sort((a, b) => {
        const aId = String((a && a.id) || "");
        const bId = String((b && b.id) || "");
        const aLevel = levels.get(aId) || 0;
        const bLevel = levels.get(bId) || 0;
        if (aLevel !== bLevel) {
          return aLevel - bLevel;
        }
        return aId.localeCompare(bId);
      });
    ordered.forEach((node, index) => {
      const id = String((node && node.id) || "");
      if (id) {
        levels.set(id, index % gridColumns);
      }
    });
  }
  return levels;
}

function layoutFusionNodes(nodes, edges, graphWidth) {
  const list = Array.isArray(nodes) ? nodes : [];
  const widthHint = Math.max(320, Number(graphWidth) || 560);
  if (!list.length) {
    return {
      nodes: [],
      width: widthHint,
      height: 280,
    };
  }

  const marginX = 14;
  const marginY = 16;
  const gapX = 76;
  const gapY = 28;
  const metrics = new Map();
  list.forEach((node) => {
    const id = String((node && node.id) || "");
    if (!id) {
      return;
    }
    const nodeWidth = fusionNodeWidth(node, Math.max(220, widthHint - marginX * 2));
    const nodeHeight = fusionNodeHeightEstimate(node, nodeWidth);
    metrics.set(id, { width: nodeWidth, height: nodeHeight });
  });

  const levels = fusionGraphLayers(list, edges);
  const columns = new Map();
  list.forEach((node) => {
    const id = String((node && node.id) || "");
    if (!id) {
      return;
    }
    const level = levels.get(id) || 0;
    if (!columns.has(level)) {
      columns.set(level, []);
    }
    columns.get(level).push(id);
  });
  const sortedLevels = Array.from(columns.keys()).sort((a, b) => a - b);
  const columnWidths = new Map();
  const columnHeights = new Map();
  sortedLevels.forEach((level) => {
    const ids = columns.get(level) || [];
    const maxWidth = ids.reduce((max, id) => Math.max(max, (metrics.get(id) || {}).width || 220), 220);
    const totalHeight = ids.reduce((sum, id) => sum + ((metrics.get(id) || {}).height || 140), 0);
    columnWidths.set(level, maxWidth);
    columnHeights.set(level, totalHeight + Math.max(0, ids.length - 1) * gapY);
  });
  const maxColumnHeight = sortedLevels.reduce((max, level) => Math.max(max, columnHeights.get(level) || 0), 0);
  const columnX = new Map();
  const columnCursorY = new Map();
  let xCursor = marginX;
  sortedLevels.forEach((level) => {
    const levelHeight = columnHeights.get(level) || 0;
    const verticalCenterOffset = Math.max(0, (maxColumnHeight - levelHeight) / 2);
    const stagger = level % 2 === 0 ? 0 : 9;
    columnX.set(level, xCursor);
    columnCursorY.set(level, marginY + verticalCenterOffset + stagger);
    xCursor += (columnWidths.get(level) || 220) + gapX;
  });

  const autoPositioned = list.map((node) => {
    const id = String((node && node.id) || "");
    const level = levels.get(id) || 0;
    const size = metrics.get(id) || { width: 220, height: 140 };
    const x = columnX.get(level) || marginX;
    const y = columnCursorY.get(level) || marginY;
    columnCursorY.set(level, y + size.height + gapY);
    return Object.assign({}, node, {
      __layout: {
        x,
        y,
        width: size.width,
        height: size.height,
      },
    });
  });

  const positioned = autoPositioned.map((node) => {
    const pinned = normalizeFusionPosition(node.position);
    if (!pinned) {
      return node;
    }
    const layout = node.__layout || {};
    return Object.assign({}, node, {
      __layout: Object.assign({}, layout, {
        x: Math.max(0, pinned.x),
        y: Math.max(0, pinned.y),
      }),
    });
  });
  const bounds = positioned.reduce((acc, node) => {
    const layout = node.__layout || {};
    return {
      right: Math.max(acc.right, (Number(layout.x) || 0) + (Number(layout.width) || 0)),
      bottom: Math.max(acc.bottom, (Number(layout.y) || 0) + (Number(layout.height) || 0)),
    };
  }, { right: 0, bottom: 0 });
  return {
    nodes: positioned,
    width: Math.max(widthHint, bounds.right + marginX + 10),
    height: Math.max(280, bounds.bottom + marginY + 24),
  };
}

function parseFusionPercent(value) {
  if (value === undefined || value === null || value === "") {
    return NaN;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return NaN;
    }
    return value <= 1 ? value * 100 : value;
  }
  const text = String(value).trim();
  const percentMatch = text.match(/(-?\d+(?:\.\d+)?)\s*%/);
  if (percentMatch) {
    return Number(percentMatch[1]);
  }
  const num = Number(text);
  if (Number.isFinite(num)) {
    return num <= 1 ? num * 100 : num;
  }
  return NaN;
}

function fusionProgressPercent(node) {
  const data = (node && node.data) || {};
  const candidates = [data.progress, data.percent, data.ratio, data.completion, data.current_progress];
  for (const value of candidates) {
    const parsed = parseFusionPercent(value);
    if (Number.isFinite(parsed)) {
      return clampNumber(parsed, 0, 100);
    }
  }
  const statusText = String(data.status || data.current || node.status || "").toLowerCase();
  const statusPercent = parseFusionPercent(statusText);
  if (Number.isFinite(statusPercent)) {
    return clampNumber(statusPercent, 0, 100);
  }
  if (/完成|done|completed|success/.test(statusText)) {
    return 100;
  }
  if (/进行|running|progress|active|working/.test(statusText)) {
    return 64;
  }
  if (/规划|planning|collecting|draft/.test(statusText)) {
    return 32;
  }
  return 18;
}

function renderFusionProgressPreview(node) {
  const data = (node && node.data) || {};
  const percent = Math.round(fusionProgressPercent(node));
  const current = formatFusionValue(data.current || data.stage || data.status || "执行中");
  const next = formatFusionValue(data.next || data.pending || data.todo || "");
  return `<div class="fusion-progress-block">
    <div class="fusion-progress-track"><div class="fusion-progress-fill" style="width:${percent}%"></div></div>
    <div class="fusion-progress-meta"><span>${percent}%</span><span>${escapeHtml(next || current)}</span></div>
  </div>`;
}

function fusionWorkflowDataLabel(key) {
  const labelMap = {
    request: "需求",
    provider: "来源",
    source: "数据",
    from: "起点",
    origin: "起点",
    start: "起点",
    to: "终点",
    destination: "终点",
    end: "终点",
    distance: "距离",
    distance_km: "距离",
    eta: "预计时间",
    eta_min: "预计时间",
    taxi_price: "打车价",
    strategy: "路线策略",
    map_provider: "地图来源",
    primary_transport: "主方案",
    budget: "预算",
    people: "人数",
    status: "状态",
    time: "时间",
    options: "候选",
    candidates: "候选",
    note: "备注",
    items: "提示",
    current: "当前",
    next: "下一步",
    action_status: "操作",
    action_result: "结果",
    wait_time: "等待时间",
    waiting_tables: "等候桌数",
    queue_count: "等候桌数",
    queue_status: "排队",
    availability: "可用性",
    calendar_status: "日历",
    latest_instruction: "最新指令",
    preserved_focus: "保留焦点",
    signals: "判断依据",
    stage: "阶段",
    updated_at: "更新",
  };
  return labelMap[key] || key;
}

function fusionWorkflowDataItems(data, limit = 4, preferredKeys = []) {
  const source = data && typeof data === "object" ? data : {};
  const entries = [];
  const used = new Set();
  preferredKeys.forEach((key) => {
    if (FUSION_HIDDEN_DATA_KEYS.has(key)) {
      return;
    }
    if (source[key] === undefined || source[key] === null || String(source[key]) === "") {
      return;
    }
    entries.push([key, source[key]]);
    used.add(key);
  });
  Object.entries(source).forEach(([key, value]) => {
    if (used.has(key) || FUSION_HIDDEN_DATA_KEYS.has(key) || value === undefined || value === null || String(value) === "") {
      return;
    }
    entries.push([key, value]);
  });
  return entries.slice(0, limit).map(([key, value]) => ({
    key,
    label: fusionWorkflowDataLabel(key),
    value: formatFusionValue(value),
  }));
}

function renderFusionWorkflowChips(items, className = "fusion-detail-grid") {
  if (!items.length) {
    return "";
  }
  return `<div class="${className}">${items
    .map((item) => `<div class="fusion-detail-chip"><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>`)
    .join("")}</div>`;
}

function renderFusionScheduleCalendar(data) {
  const source = data && typeof data === "object" ? data : {};
  const days = Array.isArray(source.calendar_days) && source.calendar_days.length
    ? source.calendar_days
    : [
        {
          date: source.today_date || "",
          label: "今天",
          is_today: true,
          is_plan_day: source.today_date && source.today_date === source.target_date,
          items: [],
        },
        {
          date: source.target_date || "",
          label: source.target_label || "计划日",
          is_today: false,
          is_plan_day: true,
          items: source.event_summary ? [source.event_summary] : [],
        },
      ].filter((item) => item.date);
  if (!days.length) {
    return `<div class="fusion-schedule-calendar"><div class="fusion-route-empty">请补充计划日期。</div></div>`;
  }
  return `<div class="fusion-schedule-calendar">${days.map((item) => {
    const classes = [
      "fusion-schedule-day",
      item.is_today ? "is-today" : "",
      item.is_plan_day ? "is-plan-day" : "",
    ].filter(Boolean).join(" ");
    const items = Array.isArray(item.items) ? item.items.filter(Boolean) : [];
    const dateParts = String(item.date || "").split("-");
    const dayNumber = dateParts[2] || item.date || "";
    return `<article class="${classes}">
      <div class="fusion-schedule-day-head">
        <span>${escapeHtml(formatFusionValue(item.label || ""))}</span>
        <strong>${escapeHtml(dayNumber)}</strong>
      </div>
      <div class="fusion-schedule-day-date">${escapeHtml(item.date || "")}</div>
      ${items.length
        ? `<div class="fusion-schedule-items">${items.map((entry) => `<span>${escapeHtml(formatFusionValue(entry))}</span>`).join("")}</div>`
        : `<div class="fusion-schedule-items is-empty"><span>${item.is_today ? "当前日期" : "等待计划"}</span></div>`}
    </article>`;
  }).join("")}</div>`;
}

function fusionWorkflowStatusText(status) {
  const text = String(status || "").trim();
  const statusMap = {
    pending: "未开始",
    planning: "规划中",
    ready: "已就绪",
    executing: "进行中",
    running: "进行中",
    completed: "已完成",
    done: "已完成",
    success: "已完成",
    skipped: "已跳过",
    failed: "失败",
    waiting_confirmation: "待确认",
  };
  return statusMap[text] || formatFusionValue(text || "未开始");
}

function fusionWorkflowStatusBucket(status) {
  const text = String(status || "").trim().toLowerCase();
  if (/completed|done|success|skipped|已完成|完成|成功|已跳过/.test(text)) {
    return "completed";
  }
  if (/failed|error|失败|异常/.test(text)) {
    return "failed";
  }
  if (/executing|running|in_progress|active|waiting_confirmation|进行|执行|待确认/.test(text)) {
    return "active";
  }
  return "pending";
}

function fusionNavigationMissingFields(node) {
  const data = node && node.data && typeof node.data === "object" ? node.data : {};
  const declared = Array.isArray(data.missing_fields)
    ? data.missing_fields.map((field) => String(field || "")).filter(Boolean)
    : [];
  const hasMissingRouteMarker = declared.length > 0 || data.error_code === "route_places_missing";
  if (!hasMissingRouteMarker) {
    return [];
  }
  const fields = new Set(declared);
  if (!formatFusionValue(data.from || data.origin || data.start || "")) {
    fields.add("from");
  }
  if (!formatFusionValue(data.to || data.destination || data.end || "")) {
    fields.add("to");
  }
  return Array.from(fields).filter((field) => field === "from" || field === "to");
}

function fusionNavigationNeedsPlaceInput(node) {
  return fusionResolvedNodeType(node) === "navigation" && fusionNavigationMissingFields(node).length > 0;
}

function fusionNavigationPlacePrompt(fields = []) {
  const missing = new Set(fields);
  if (missing.has("from") && missing.has("to")) {
    return "请在对话里补一句“从 A 到 B”，我会继续更新实时路线。";
  }
  if (missing.has("from")) {
    return "请补充起点，例如“从 A 到 B”。";
  }
  if (missing.has("to")) {
    return "请补充终点，例如“从 A 到 B”。";
  }
  return "";
}

function fusionWorkflowNodeCanRender(node) {
  if (!node || !node.id || node.hidden === true) {
    return false;
  }
  return fusionResolvedNodeType(node) !== "progress";
}

function fusionWorkflowTopologicalOrder(artifact, nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  const ids = list.map((node) => String(node.id || "")).filter(Boolean);
  const idSet = new Set(ids);
  const orderById = new Map(list.map((node, index) => [String(node.id || ""), index]));
  const outgoing = new Map(ids.map((id) => [id, []]));
  const indegree = new Map(ids.map((id) => [id, 0]));
  (Array.isArray(artifact?.edges) ? artifact.edges : []).forEach((edge) => {
    const from = String(edge?.from?.node || "");
    const to = String(edge?.to?.node || "");
    if (!from || !to || from === to || !idSet.has(from) || !idSet.has(to)) {
      return;
    }
    outgoing.get(from).push({ to, priority: fusionEdgePriority(edge) });
    indegree.set(to, (indegree.get(to) || 0) + 1);
  });
  const compareIds = (a, b) => {
    const nodeA = list[orderById.get(a)] || {};
    const nodeB = list[orderById.get(b)] || {};
    const rankDiff = fusionNodeFocusRank(nodeA, orderById.get(a) || 0) - fusionNodeFocusRank(nodeB, orderById.get(b) || 0);
    return rankDiff || ((orderById.get(a) || 0) - (orderById.get(b) || 0));
  };
  const queue = ids.filter((id) => (indegree.get(id) || 0) === 0).sort(compareIds);
  const ordered = [];
  while (queue.length) {
    const id = queue.shift();
    ordered.push(id);
    (outgoing.get(id) || [])
      .sort((a, b) => b.priority - a.priority || compareIds(a.to, b.to))
      .forEach((edge) => {
        indegree.set(edge.to, (indegree.get(edge.to) || 1) - 1);
        if ((indegree.get(edge.to) || 0) === 0) {
          queue.push(edge.to);
          queue.sort(compareIds);
        }
      });
  }
  ids.forEach((id) => {
    if (!ordered.includes(id)) {
      ordered.push(id);
    }
  });
  return new Map(ordered.map((id, index) => [id, index]));
}

function fusionWorkflowOrderedNodes(artifact) {
  const nodes = (Array.isArray(artifact?.nodes) ? artifact.nodes : [])
    .filter((node) => fusionWorkflowNodeCanRender(node));
  const primaryPath = Array.isArray(artifact?.primary_path) ? artifact.primary_path.map(String) : [];
  const primaryIndex = new Map(primaryPath.map((id, index) => [id, index]));
  const topoIndex = fusionWorkflowTopologicalOrder(artifact, nodes);
  return nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => {
      const aId = String(a.node.id || "");
      const bId = String(b.node.id || "");
      const aPrimary = primaryIndex.has(aId) ? primaryIndex.get(aId) : Number.POSITIVE_INFINITY;
      const bPrimary = primaryIndex.has(bId) ? primaryIndex.get(bId) : Number.POSITIVE_INFINITY;
      if (aPrimary !== bPrimary) {
        return aPrimary - bPrimary;
      }
      const aTopo = topoIndex.has(aId) ? topoIndex.get(aId) : Number.POSITIVE_INFINITY;
      const bTopo = topoIndex.has(bId) ? topoIndex.get(bId) : Number.POSITIVE_INFINITY;
      if (aTopo !== bTopo) {
        return aTopo - bTopo;
      }
      const rankDiff = fusionNodeFocusRank(a.node, a.index) - fusionNodeFocusRank(b.node, b.index);
      return rankDiff || a.index - b.index;
    })
    .map((entry) => entry.node);
}

function fusionWorkflowActiveNodeId(artifact, nodes) {
  const ids = new Set((nodes || []).map((node) => String(node.id || "")));
  const explicit = String(artifact?.active_node_id || "");
  if (explicit && ids.has(explicit)) {
    const explicitNode = (nodes || []).find((node) => String(node.id || "") === explicit);
    if (fusionWorkflowStatusBucket(explicitNode?.status || explicitNode?.data?.status) !== "completed") {
      return explicit;
    }
  }
  const active = (nodes || []).find((node) => fusionWorkflowStatusBucket(node.status || node.data?.status) === "active");
  if (active) {
    return String(active.id || "");
  }
  const next = (nodes || []).find((node) => fusionWorkflowStatusBucket(node.status || node.data?.status) !== "completed");
  return next ? String(next.id || "") : "";
}

function fusionWorkflowPhase(node, index, activeIndex) {
  const bucket = fusionWorkflowStatusBucket(node.status || node.data?.status);
  if (bucket === "completed") {
    return "completed";
  }
  if (bucket === "failed") {
    return "pending";
  }
  if (activeIndex >= 0) {
    if (index < activeIndex) {
      return "completed";
    }
    if (index === activeIndex) {
      return "active";
    }
  }
  return "pending";
}

function renderFusionWorkflowState(phase, node) {
  if (phase === "completed") {
    return `<span class="fusion-step-state">已完成 <span class="fusion-step-done">✓</span></span>`;
  }
  if (phase === "active") {
    const rawStatus = String(node.status || node.data?.status || "");
    const label = /waiting_confirmation|待确认/i.test(rawStatus) ? "待确认" : "进行中";
    return `<span class="fusion-step-state">${escapeHtml(label)} <span class="fusion-step-pulse"><i></i><i></i><i></i></span></span>`;
  }
  return `<span class="fusion-step-state">未开始</span>`;
}

function renderFusionWorkflowSummary(node, phase) {
  const preferred = phase === "completed"
    ? ["status", "current", "next", "result", "note", "from", "to", "time"]
    : ["current", "next", "status", "from", "to", "time", "wait_time", "people"];
  const items = fusionWorkflowDataItems(node.data, phase === "active" ? 4 : 2, preferred);
  if (!items.length) {
    return "";
  }
  return `<div class="fusion-overview-row">${items
    .map((item) => `<span class="fusion-overview-chip">${escapeHtml(item.label)}：${escapeHtml(item.value)}</span>`)
    .join("")}</div>`;
}

function fusionQueueCount(data) {
  const source = data || {};
  const keys = ["waiting_tables", "queue_count", "tables_before", "ahead", "waiting", "before", "count"];
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && String(value) !== "") {
      return formatFusionValue(value);
    }
  }
  return "";
}

function renderFusionOptionsList(data) {
  const source = data || {};
  const options = Array.isArray(source.options)
    ? source.options
    : Array.isArray(source.candidates)
      ? source.candidates
      : Array.isArray(source.items)
        ? source.items
        : [];
  if (!options.length) {
    return "";
  }
  return `<div class="fusion-options-list">${options.slice(0, 5).map((item, index) => {
    if (item && typeof item === "object") {
      const title = item.name || item.title || item.label || `候选 ${index + 1}`;
      const meta = item.price || item.cost || item.time || item.distance || item.score || item.rating || "";
      return `<div class="fusion-option-item"><span>${escapeHtml(formatFusionValue(title))}</span><strong>${escapeHtml(formatFusionValue(meta))}</strong></div>`;
    }
    return `<div class="fusion-option-item"><span>${escapeHtml(formatFusionValue(item))}</span><strong>${index + 1}</strong></div>`;
  }).join("")}</div>`;
}

function fusionPendingActions(node) {
  return (Array.isArray(node?.actions) ? node.actions : [])
    .filter((action) => action && action.status !== "completed" && action.status !== "cancelled");
}

function fusionActionButton(action, nodeId, extraClass = "") {
  return `<button class="fusion-action-btn${extraClass ? ` ${escapeHtml(extraClass)}` : ""}" type="button"
    data-fusion-node-action="${escapeHtml(action.id || "")}"
    data-fusion-node-id="${escapeHtml(nodeId || "")}"
    data-fusion-action-type="${escapeHtml(action.type || "generic")}"
    data-fusion-action-label="${escapeHtml(fusionDisplayActionLabel(action))}">${escapeHtml(fusionDisplayActionLabel(action))}</button>`;
}

function renderFusionTransportOptions(data, node) {
  const source = data || {};
  const options = Array.isArray(source.transport_options) ? source.transport_options.slice(0, 3) : [];
  const modeErrors = source.mode_errors && typeof source.mode_errors === "object" ? source.mode_errors : {};
  const optionTypes = new Set(options.map((option) => String(option?.type || option?.id || "").toLowerCase()));
  const pendingActions = fusionPendingActions(node);
  const hasTaxiAction = pendingActions.some((action) => action.type === "ride_hailing" || /打车|叫车|taxi/i.test(fusionDisplayActionLabel(action)));
  if (modeErrors.transit && !optionTypes.has("transit")) {
    options.push({
      id: "transit",
      type: "transit",
      label: "公交地铁",
      eta: "暂无方案",
      strategy: modeErrors.transit,
      map_provider: "amap",
    });
  }
  if (modeErrors.taxi && !optionTypes.has("taxi")) {
    options.push({
      id: "taxi",
      type: "taxi",
      label: "打车",
      eta: "暂无方案",
      strategy: modeErrors.taxi,
      map_provider: "amap",
    });
  }
  if (hasTaxiAction && !optionTypes.has("taxi")) {
    options.push({
      id: "taxi",
      type: "taxi",
      label: "打车",
      eta: "待确认",
      strategy: "等待用户确认是否打车",
      map_provider: "amap",
    });
  }
  if (!options.length) {
    return "";
  }
  return `<div class="fusion-transport-list">${options.slice(0, 3).map((option) => {
    const safeOption = option && typeof option === "object" ? option : {};
    const type = String(safeOption.type || safeOption.id || "").toLowerCase();
    const typeClass = type === "transit" ? "is-transit" : type === "taxi" ? "is-taxi" : "";
    const label = formatFusionValue(safeOption.label || safeOption.transport || (type === "transit" ? "公交地铁" : "打车"));
    const badge = formatFusionValue(safeOption.map_provider || "amap");
    const metrics = [
      safeOption.eta || safeOption.duration,
      safeOption.distance,
      safeOption.price || safeOption.cost || (type === "taxi" ? source.taxi_price : ""),
    ].map(formatFusionValue).filter(Boolean);
    const lines = Array.isArray(safeOption.lines) ? safeOption.lines.slice(0, 4) : [];
    const lineHtml = lines.length
      ? `<div class="fusion-transport-lines">${lines.map((line) => {
        const lineName = formatFusionValue(line && typeof line === "object" ? line.name || line.label : line);
        return lineName ? `<span class="fusion-transport-line">${escapeHtml(lineName)}</span>` : "";
      }).join("")}</div>`
      : "";
    const strategy = formatFusionValue(safeOption.strategy || safeOption.summary || "");
    const routeUrl = fusionSafeAmapRouteUrl(safeOption.amap_route_url);
    const routeLink = routeUrl
      ? `<a class="fusion-transport-link" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener noreferrer">打开高德</a>`
      : "";
    const cardAction = type === "taxi"
      ? pendingActions.find((action) => action.type === "ride_hailing" || /打车|叫车|taxi/i.test(fusionDisplayActionLabel(action)))
      : null;
    return `<article class="fusion-transport-card ${escapeHtml(typeClass)}">
      <div class="fusion-transport-head"><strong>${escapeHtml(label)}</strong><span class="fusion-transport-badge">${escapeHtml(badge)}</span></div>
      ${metrics.length ? `<div class="fusion-transport-metrics">${metrics.slice(0, 3).map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>` : ""}
      ${strategy ? `<div class="fusion-transport-strategy">${escapeHtml(strategy)}</div>` : ""}
      ${lineHtml}
      ${routeLink}
      ${cardAction ? fusionActionButton(cardAction, node?.id || "navigation", "fusion-card-confirm") : ""}
    </article>`;
  }).join("")}</div>`;
}

function renderFusionWorkflowDetails(node) {
  const type = fusionResolvedNodeType(node);
  const data = node.data || {};
  if (type === "navigation") {
    const detailItems = fusionWorkflowDataItems(
      data,
      6,
      ["from", "to", "source", "status", "primary_transport", "distance", "eta", "eta_min", "taxi_price", "strategy", "map_provider", "time"],
    );
    return `<div class="fusion-active-route">
      <div>${renderFusionRoutePreview(node)}</div>
      <div class="fusion-route-meta">${renderFusionWorkflowChips(detailItems, "fusion-detail-grid")}</div>
    </div>${renderFusionTransportOptions(data, node)}`;
  }
  if (type === "queue") {
    const count = fusionQueueCount(data);
    const wait = formatFusionValue(data.wait_time || data.queue_status || data.status || "等待实时回传");
    const details = fusionWorkflowDataItems(data, 4, ["wait_time", "queue_status", "time", "people"]);
    return `<div class="fusion-queue-hero">
      <div><div class="fusion-queue-number">${escapeHtml(count || "--")}</div><span>等候桌数</span></div>
      <span>${escapeHtml(wait)}</span>
    </div>${renderFusionWorkflowChips(details)}${renderFusionActions(node)}`;
  }
  if (type === "price_compare" || type === "location") {
    const details = fusionWorkflowDataItems(data, 4, ["budget", "options", "candidates", "distance", "status"]);
    return `${renderFusionOptionsList(data)}${renderFusionWorkflowChips(details)}${renderFusionActions(node)}`;
  }
  if (type === "reservation") {
    const details = fusionWorkflowDataItems(data, 6, ["people", "time", "availability", "status", "action_status", "action_result"]);
    return `${renderFusionWorkflowChips(details)}${renderFusionActions(node)}`;
  }
  if (type === "schedule") {
    return `${renderFusionScheduleCalendar(data)}${renderFusionActions(node)}`;
  }
  const details = fusionWorkflowDataItems(data, 6, ["request", "current", "next", "status", "note"]);
  return `${renderFusionWorkflowChips(details)}${renderFusionActions(node)}`;
}

function renderFusionNodeDetail(node) {
  if (!node) {
    return "暂无节点详情";
  }
  const lines = [
    `标题：${fusionDisplayTitle(node)}`,
    `类型：${fusionNodeKind(fusionResolvedNodeType(node))}`,
    `状态：${fusionWorkflowStatusText(node.status || node.data?.status || "")}`,
  ];
  const data = node.data && typeof node.data === "object" ? node.data : {};
  const items = fusionWorkflowDataItems(data, 32, [
    "request",
    "from",
    "to",
    "primary_transport",
    "distance",
    "eta",
    "taxi_price",
    "time",
    "today_date",
    "target_date",
    "event_summary",
    "status",
    "action_result",
  ]);
  if (items.length) {
    lines.push("", "数据：");
    items.forEach((item) => {
      lines.push(`- ${item.label}：${item.value}`);
    });
  }
  const actions = Array.isArray(node.actions) ? node.actions : [];
  if (actions.length) {
    lines.push("", "动作：");
    actions.forEach((action) => {
      lines.push(`- ${fusionDisplayActionLabel(action)}：${fusionWorkflowStatusText(action.status || "")}`);
    });
  }
  return lines.join("\n");
}

function openFusionNodeDetail(nodeId) {
  const node = fusionFindNode(fusionArtifact()?.nodes, nodeId);
  const overlay = $("#detailOverlay");
  if (!overlay) {
    return;
  }
  $("#detailTitle").textContent = node ? fusionDisplayTitle(node) : "节点详情";
  $("#detailContent").textContent = renderFusionNodeDetail(node);
  overlay.hidden = false;
  document.body.classList.add("detail-open");
  $("#closeDetailBtn").focus();
}

function toggleFusionCompletedDetail(nodeId) {
  const targetId = String(nodeId || "");
  const artifact = fusionArtifact();
  const nodes = fusionWorkflowOrderedNodes(artifact);
  const nodeIndex = nodes.findIndex((item) => String(item.id || "") === targetId);
  const node = nodeIndex >= 0 ? nodes[nodeIndex] : null;
  const activeId = fusionWorkflowActiveNodeId(artifact, nodes);
  const activeIndex = activeId ? nodes.findIndex((item) => String(item.id || "") === activeId) : -1;
  if (!node || fusionWorkflowPhase(node, nodeIndex, activeIndex) !== "completed") {
    state.fusionExpandedDetailNodeId = "";
    renderFusionPanel();
    return;
  }
  state.fusionExpandedDetailNodeId = state.fusionExpandedDetailNodeId === targetId ? "" : targetId;
  renderFusionPanel();
  persistConversation();
}

function renderFusionWorkflowCard(node, index, activeIndex) {
  const phase = fusionWorkflowPhase(node, index, activeIndex);
  const type = fusionResolvedNodeType(node);
  const expandedDetail = phase === "completed" && state.fusionExpandedDetailNodeId === String(node.id || "");
  const summary = renderFusionWorkflowSummary(node, phase);
  const details = phase === "active" || expandedDetail
    ? `<div class="fusion-active-body${expandedDetail ? " is-history-detail" : ""}">${renderFusionWorkflowDetails(node)}</div>`
    : "";
  const hideStageDone = phase !== "completed" && fusionNavigationNeedsPlaceInput(node);
  const stageButton = phase === "completed"
    ? `<button
        class="fusion-action-btn fusion-stage-detail${expandedDetail ? " is-open" : ""}"
        type="button"
        data-fusion-node-detail="${escapeHtml(node.id || "")}"
        aria-expanded="${expandedDetail ? "true" : "false"}"
      >${expandedDetail ? "Close" : "Detail"}</button>`
    : hideStageDone
      ? ""
    : `<button
        class="fusion-action-btn fusion-stage-done"
        type="button"
        data-fusion-stage-done="${escapeHtml(node.id || "")}"
      >Done</button>`;
  return `<article class="fusion-workflow-card is-${phase} is-type-${escapeHtml(type)}" data-fusion-node="${escapeHtml(node.id || "")}">
    <div class="fusion-workflow-card-head">
      <span class="fusion-step-index">${index + 1}</span>
      <span class="fusion-step-icon">${escapeHtml(fusionNodeIcon(type))}</span>
      <div class="fusion-step-title">
        <strong>${escapeHtml(fusionDisplayTitle(node))}</strong>
        <span>${escapeHtml(fusionNodeKind(type))}</span>
      </div>
      ${renderFusionWorkflowState(phase, node)}
      ${stageButton}
    </div>
    ${summary}
    ${details}
  </article>`;
}

function buildFusionWorkflowView(artifact) {
  const nodes = fusionWorkflowOrderedNodes(artifact);
  const activeId = fusionWorkflowActiveNodeId(artifact, nodes);
  const activeIndex = activeId ? nodes.findIndex((node) => String(node.id || "") === activeId) : -1;
  return { nodes, activeId, activeIndex };
}

function renderFusionWorkflowList(artifact) {
  const view = buildFusionWorkflowView(artifact);
  if (!view.nodes.length) {
    return `<div class="fusion-empty">当前 Fusion 计划暂无可展示组件。</div>`;
  }
  return `<div class="fusion-workflow">${view.nodes
    .map((node, index) => renderFusionWorkflowCard(node, index, view.activeIndex))
    .join("")}</div>`;
}

function fusionFirstPendingAction(node) {
  const actions = Array.isArray(node?.actions) ? node.actions : [];
  return actions.find((action) => action && action.id && action.status !== "completed" && action.status !== "cancelled") || null;
}

function fusionNextPendingNodeId(artifact, currentNodeId = "") {
  const ordered = fusionWorkflowOrderedNodes(artifact);
  const currentId = String(currentNodeId || "");
  const isPending = (node) => fusionWorkflowStatusBucket(node.status || node.data?.status) !== "completed";
  const currentIndex = ordered.findIndex((node) => String(node.id || "") === currentId);
  if (currentIndex >= 0) {
    const next = ordered.slice(currentIndex + 1).find(isPending);
    if (next) {
      return String(next.id || "");
    }
  }
  const fallback = ordered.find((node) => String(node.id || "") !== currentId && isPending(node));
  return fallback ? String(fallback.id || "") : "";
}

function applyLocalFusionDone(nodeId) {
  const artifact = fusionArtifact();
  const targetNode = fusionFindNode(artifact?.nodes, nodeId);
  if (!artifact || !targetNode) {
    return;
  }
  const previousActiveId = String(artifact.active_node_id || "");
  targetNode.status = "completed";
  targetNode.data = Object.assign({}, targetNode.data || {}, {
    status: "completed",
    action_status: "completed",
    action_result: targetNode.data?.action_result || "人工点击 Done 已完成该阶段。",
  });
  if (Array.isArray(targetNode.actions) && targetNode.actions.length) {
    const now = new Date().toISOString();
    targetNode.actions = targetNode.actions.map((action) => Object.assign({}, action, {
      status: "completed",
      updated_at: now,
    }));
  }
  const nextActiveId = fusionNextPendingNodeId(artifact, nodeId);
  artifact.active_node_id = nextActiveId;
  artifact.status = nextActiveId ? "planning" : "ready";
  artifact.revision = Number(artifact.revision || 0) + 1;
  artifact.updatedAt = Date.now();
  prunePreviousTransientNode(artifact, previousActiveId, nextActiveId);
  syncFusionOverviewNode(artifact, previousActiveId);
  renderFusionPanel();
  persistConversation();
}

async function executeFusionDone(button) {
  const artifact = fusionArtifact();
  if (!artifact || !button || button.disabled) {
    return;
  }
  const nodeId = String(button.dataset.fusionStageDone || "");
  if (!nodeId) {
    return;
  }
  const node = fusionFindNode(artifact.nodes, nodeId);
  if (!node) {
    return;
  }
  const pendingAction = fusionFirstPendingAction(node);
  const originText = button.textContent;
  button.disabled = true;
  button.textContent = "执行中";
  try {
    if (state.session) {
      const action = pendingAction || {
        id: `manual_done_${nodeId}`,
        type: "generic",
        label: "Done",
      };
      await executeFusionAction({
        disabled: false,
        textContent: fusionDisplayActionLabel(action),
        dataset: {
          fusionNodeAction: action.id || "",
          fusionNodeId: nodeId,
          fusionActionType: action.type || "generic",
          fusionActionLabel: fusionDisplayActionLabel(action),
        },
      });
    } else {
      applyLocalFusionDone(nodeId);
    }
  } finally {
    button.disabled = false;
    button.textContent = originText;
  }
}

function fusionRouteSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function fusionRoutePath(from, to) {
  const seed = fusionRouteSeed(`${from}->${to}`);
  const c1x = 48 + (seed % 36);
  const c1y = 14 + ((seed >> 6) % 30);
  const c2x = 128 + ((seed >> 12) % 44);
  const c2y = 72 - ((seed >> 17) % 28);
  return `M 20 90 C ${c1x} ${c1y}, ${c2x} ${c2y}, 190 24`;
}

function fusionSafeMapPreviewUrl(value) {
  const text = String(value || "").trim();
  if (!/^https:\/\/restapi\.amap\.com\/v3\/staticmap\?/i.test(text)) {
    return "";
  }
  return text;
}

function fusionSafeAmapRouteUrl(value) {
  const text = String(value || "").trim();
  if (!/^https:\/\/uri\.amap\.com\//i.test(text)) {
    return "";
  }
  return text;
}

function fusionRouteDataAttr(name, value) {
  return `data-${name}="${escapeHtml(String(value || ""))}"`;
}

function parseFusionLngLat(value) {
  const parts = String(value || "").split(",");
  if (parts.length !== 2) {
    return null;
  }
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }
  return [lng, lat];
}

function parseFusionPolyline(value) {
  return String(value || "")
    .split(";")
    .map(parseFusionLngLat)
    .filter(Boolean);
}

function destroyFusionMaps() {
  fusionAmapInstances.forEach((map, container) => {
    try {
      if (map && typeof map.destroy === "function") {
        map.destroy();
      }
    } catch (err) {
      console.warn("fusion_amap_destroy_failed", err);
    }
    if (container) {
      delete container.dataset.fusionAmapInit;
      container.closest(".fusion-route-map")?.classList.remove("is-map-ready");
    }
  });
  fusionAmapInstances.clear();
}

async function fetchFusionAmapConfig() {
  if (!fusionAmapConfigPromise) {
    fusionAmapConfigPromise = api("/api/fusion/map-config", {
      headers: authHeaders(),
    }).catch((err) => {
      fusionAmapConfigPromise = null;
      throw err;
    });
  }
  return fusionAmapConfigPromise;
}

async function loadFusionAmap() {
  const config = await fetchFusionAmapConfig();
  if (!config || !config.enabled || !config.js_api_key) {
    return null;
  }
  if (window.AMap && window.AMap.Map) {
    return window.AMap;
  }
  if (!fusionAmapLoadPromise) {
    if (config.security_code) {
      window._AMapSecurityConfig = { securityJsCode: config.security_code };
    }
    fusionAmapLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector("script[data-fusion-amap-js]");
      if (existing) {
        existing.addEventListener("load", () => resolve(window.AMap), { once: true });
        existing.addEventListener("error", () => reject(new Error("amap_js_load_failed")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.js_api_key)}&plugin=AMap.ToolBar,AMap.Scale`;
      script.async = true;
      script.defer = true;
      script.dataset.fusionAmapJs = "1";
      script.onload = () => resolve(window.AMap);
      script.onerror = () => reject(new Error("amap_js_load_failed"));
      document.head.appendChild(script);
    });
  }
  return fusionAmapLoadPromise;
}

function markFusionAmapError(container, message) {
  const shell = container?.closest(".fusion-route-map");
  if (!shell) {
    return;
  }
  shell.classList.add("is-map-failed");
  const errorEl = shell.querySelector("[data-fusion-amap-error]");
  if (errorEl) {
    errorEl.hidden = false;
    errorEl.textContent = message || "高德动态地图加载失败，已显示路线预览";
  }
}

function markFusionAmapStatic(container) {
  const shell = container?.closest(".fusion-route-map");
  if (shell) {
    shell.classList.add("is-map-static");
  }
}

async function initFusionAmapContainer(container) {
  if (!container || fusionAmapInstances.has(container) || container.dataset.fusionAmapInit === "1") {
    return;
  }
  const origin = parseFusionLngLat(container.dataset.originLnglat);
  const destination = parseFusionLngLat(container.dataset.destinationLnglat);
  if (!origin && !destination) {
    markFusionAmapStatic(container);
    return;
  }
  container.dataset.fusionAmapInit = "1";
  try {
    const AMap = await loadFusionAmap();
    if (!AMap) {
      markFusionAmapStatic(container);
      return;
    }
    if (!document.body.contains(container)) {
      return;
    }
    const center = origin || destination;
    const map = new AMap.Map(container, {
      viewMode: "2D",
      resizeEnable: true,
      zoom: 13,
      center,
      mapStyle: "amap://styles/normal",
    });
    const overlays = [];
    if (AMap.TileLayer?.Traffic) {
      const trafficLayer = new AMap.TileLayer.Traffic({ zIndex: 10 });
      map.add(trafficLayer);
    }
    if (origin) {
      overlays.push(new AMap.Marker({
        position: origin,
        title: container.dataset.from || "起点",
        label: { content: "起点", direction: "top" },
      }));
    }
    if (destination) {
      overlays.push(new AMap.Marker({
        position: destination,
        title: container.dataset.to || "终点",
        label: { content: "终点", direction: "top" },
      }));
    }
    const path = parseFusionPolyline(container.dataset.routePolyline);
    if (path.length >= 2) {
      overlays.push(new AMap.Polyline({
        path,
        strokeColor: "#467bad",
        strokeWeight: 6,
        strokeOpacity: 0.82,
        lineJoin: "round",
        lineCap: "round",
      }));
    }
    if (overlays.length) {
      map.add(overlays);
      map.setFitView(overlays, false, [20, 20, 20, 20]);
    }
    if (AMap.ToolBar) {
      map.addControl(new AMap.ToolBar({ liteStyle: true }));
    }
    if (AMap.Scale) {
      map.addControl(new AMap.Scale());
    }
    fusionAmapInstances.set(container, map);
    container.closest(".fusion-route-map")?.classList.add("is-map-ready");
  } catch (err) {
    console.warn("fusion_amap_init_failed", err);
    markFusionAmapError(container, "高德动态地图加载失败，已显示路线预览");
  }
}

function initActiveFusionMaps() {
  const graph = $("#fusionGraph");
  if (!state.fusionOpen || !graph) {
    return;
  }
  graph
    .querySelectorAll(".fusion-workflow-card.is-type-navigation .fusion-active-body [data-fusion-amap-map]")
    .forEach((container) => initFusionAmapContainer(container));
}

function renderFusionRoutePreview(node) {
  const data = (node && node.data) || {};
  const missingFields = fusionNavigationMissingFields(node);
  const waitingForPlaces = missingFields.length > 0;
  const fromText = formatFusionValue(
    data.from || data.origin || data.start || (waitingForPlaces && missingFields.includes("from") ? "起点待补充" : "起点待确认"),
  );
  const toText = formatFusionValue(
    data.to || data.destination || data.end || (waitingForPlaces && missingFields.includes("to") ? "终点待补充" : "终点待确认"),
  );
  const mapPreviewUrl = fusionSafeMapPreviewUrl(data.map_preview_url);
  const routeUrl = fusionSafeAmapRouteUrl(data.amap_route_url);
  const mapProvider = formatFusionValue(data.map_provider || data.provider || "");
  const routeError = formatFusionValue(data.error || "");
  const waitingPrompt = waitingForPlaces ? fusionNavigationPlacePrompt(missingFields) : "";
  const routePolyline = formatFusionValue(data.route_polyline || "");
  const originLnglat = formatFusionValue(data.origin_lnglat || "");
  const destinationLnglat = formatFusionValue(data.destination_lnglat || "");
  const mapAttrs = [
    fusionRouteDataAttr("fusion-amap-map", node?.id || "navigation"),
    fusionRouteDataAttr("origin-lnglat", originLnglat),
    fusionRouteDataAttr("destination-lnglat", destinationLnglat),
    fusionRouteDataAttr("route-polyline", routePolyline),
    fusionRouteDataAttr("from", fromText),
    fusionRouteDataAttr("to", toText),
    fusionRouteDataAttr("map-preview-url", mapPreviewUrl),
  ].join(" ");
  const dynamicMap = originLnglat || destinationLnglat
    ? `<div class="fusion-route-map-canvas" ${mapAttrs}></div>`
    : "";
  const mapBody = mapPreviewUrl
    ? `<img class="fusion-route-map-fallback" src="${escapeHtml(mapPreviewUrl)}" alt="高德路线预览图" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
    : `<div class="fusion-route-empty">${escapeHtml(waitingPrompt || routeError || "未获取到高德实时路线，请补充起点和终点后重试。")}</div>`;
  const routeAction = routeUrl
    ? `<a class="fusion-route-link" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener noreferrer">打开高德</a>`
    : "";
  const providerTag = mapProvider ? `<span class="fusion-route-provider">${escapeHtml(mapProvider)}</span>` : "";
  const routeState = routeAction || (!waitingForPlaces && routeError ? `<span class="fusion-route-error">${escapeHtml(routeError)}</span>` : "");
  return `<div class="fusion-route-map${mapPreviewUrl ? " is-live" : ""}" aria-hidden="true">
    ${dynamicMap}
    ${mapBody}
    ${mapPreviewUrl ? '<span class="fusion-route-pin start">起</span><span class="fusion-route-pin end">终</span>' : ""}
    <div class="fusion-route-map-error" data-fusion-amap-error hidden>高德动态地图加载失败，已显示路线预览</div>
  </div>
  <div class="fusion-route-labels"><span>${escapeHtml(fromText)}</span><span>${escapeHtml(toText)}</span></div>
  <div class="fusion-route-actions">${providerTag}${routeState}</div>`;
}

function renderFusionLineFlower(extraClass = "") {
  return `<span class="fusion-line-flower${extraClass ? ` ${extraClass}` : ""}" aria-hidden="true"></span>`;
}

function renderFusionPriceStatusAdornment() {
  return `<span class="fusion-status-adorn" aria-hidden="true"><span class="fusion-status-heart">♡</span>${renderFusionLineFlower("is-inline")}</span>`;
}

function renderGenericNode(node, options = {}) {
  const safeNode = node || {};
  const id = escapeHtml(safeNode.id || "");
  const theme = escapeHtml(safeNode.theme || "blue");
  const type = fusionResolvedNodeType(safeNode);
  const statusDecor = options.statusDecor ? options.statusDecor(safeNode) : "";
  const status = safeNode.status
    ? `<span class="fusion-node-status"><span>${escapeHtml(safeNode.status)}</span>${statusDecor}</span>`
    : "";
  const fresh = safeNode.__fresh ? " is-new" : "";
  const layout = safeNode.__layout || {};
  const style = `--fusion-node-x:${Number(layout.x) || 0}px;--fusion-node-y:${Number(layout.y) || 0}px;--fusion-node-width:${Number(layout.width) || 220}px;`;
  const titleDecor = options.titleDecor ? options.titleDecor(safeNode) : "";
  const extra = options.extraContent ? options.extraContent(safeNode) : "";
  return `<article class="fusion-node is-${theme} is-type-${escapeHtml(type)}${fresh}" data-fusion-node="${id}" style="${style}">
    <span class="fusion-port" data-node="${id}" data-port="top" data-port-id="${id}:top" title="顶部挂点"></span>
    <span class="fusion-port" data-node="${id}" data-port="right" data-port-id="${id}:right" title="右侧挂点"></span>
    <span class="fusion-port" data-node="${id}" data-port="bottom" data-port-id="${id}:bottom" title="底部挂点"></span>
    <span class="fusion-port" data-node="${id}" data-port="left" data-port-id="${id}:left" title="左侧挂点"></span>
    <div class="fusion-node-head">
      <span class="fusion-node-icon">${escapeHtml(fusionNodeIcon(type))}</span>
      <div>
        <div class="fusion-node-title-row"><span class="fusion-node-title-text">${escapeHtml(fusionDisplayTitle(safeNode))}</span>${titleDecor}</div>
        <div class="fusion-node-kind">${escapeHtml(fusionNodeKind(type))}</div>
      </div>
      ${status}
    </div>
    <div class="fusion-node-data">${fusionDataEntries(safeNode.data, options.limit || 8)}</div>
    ${extra}
    ${renderFusionActions(safeNode)}
  </article>`;
}

function renderOverviewNode(node) {
  return renderGenericNode(node, { limit: 6 });
}

function renderNavigationNode(node) {
  return renderGenericNode(node, {
    limit: 7,
    extraContent: renderFusionRoutePreview,
    titleDecor: () => renderFusionLineFlower("is-inline"),
  });
}

function renderLocationNode(node) {
  return renderGenericNode(node, { limit: 5 });
}

function renderPriceCompareNode(node) {
  return renderGenericNode(node, {
    limit: 6,
    statusDecor: renderFusionPriceStatusAdornment,
  });
}

function renderReservationNode(node) {
  return renderGenericNode(node, { limit: 8 });
}

function renderQueueNode(node) {
  return renderGenericNode(node, { limit: 8 });
}

function renderScheduleNode(node) {
  return renderGenericNode(node, { limit: 8 });
}

function renderConfirmationNode(node) {
  return renderGenericNode(node, { limit: 6 });
}

function renderProgressNode(node) {
  return renderGenericNode(node, {
    limit: 4,
    extraContent: renderFusionProgressPreview,
  });
}

const fusionRenderers = {
  overview: renderOverviewNode,
  navigation: renderNavigationNode,
  location: renderLocationNode,
  price_compare: renderPriceCompareNode,
  reservation: renderReservationNode,
  queue: renderQueueNode,
  schedule: renderScheduleNode,
  confirmation: renderConfirmationNode,
  progress: renderProgressNode,
  generic: renderGenericNode,
};

function renderFusionNode(node) {
  const resolvedType = fusionResolvedNodeType(node);
  const renderer = fusionRenderers[resolvedType] || renderGenericNode;
  return renderer(node);
}

function snapshotFusionNodeRects(graph) {
  if (!graph) {
    return new Map();
  }
  return new Map(
    Array.from(graph.querySelectorAll("[data-fusion-node]")).map((nodeEl) => [
      nodeEl.dataset.fusionNode,
      nodeEl.getBoundingClientRect(),
    ]),
  );
}

function animateFusionLayout(previousRects) {
  const graph = $("#fusionGraph");
  if (!graph || !previousRects || !previousRects.size) {
    return;
  }
  graph.querySelectorAll("[data-fusion-node]").forEach((nodeEl) => {
    const previous = previousRects.get(nodeEl.dataset.fusionNode);
    if (!previous || nodeEl.classList.contains("is-new")) {
      return;
    }
    const current = nodeEl.getBoundingClientRect();
    const dx = previous.left - current.left;
    const dy = previous.top - current.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      return;
    }
    nodeEl.style.transition = "none";
    nodeEl.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      nodeEl.style.transition = "";
      nodeEl.style.transform = "";
    });
  });
}

function updateFusionNodePosition(nodeId, position) {
  const artifact = fusionArtifact();
  if (!artifact || !nodeId) {
    return;
  }
  const normalized = normalizeFusionPosition(position);
  if (!normalized) {
    return;
  }
  const node = (artifact.nodes || []).find((item) => item.id === nodeId);
  if (!node) {
    return;
  }
  node.position = normalized;
}

function bindFusionNodeDragging(graph) {
  if (!graph) {
    return;
  }
  const nodesLayer = graph.querySelector(".fusion-nodes");
  if (!nodesLayer) {
    return;
  }
  graph.querySelectorAll("[data-fusion-node]").forEach((nodeEl) => {
    nodeEl.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }
      if (event.target.closest("[data-fusion-node-action], button, input, textarea, a")) {
        return;
      }
      const nodeId = nodeEl.dataset.fusionNode || "";
      if (!nodeId) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const zoom = clampFusionZoom(state.fusionZoom);
      const startX = Number.parseFloat(nodeEl.style.getPropertyValue("--fusion-node-x")) || nodeEl.offsetLeft || 0;
      const startY = Number.parseFloat(nodeEl.style.getPropertyValue("--fusion-node-y")) || nodeEl.offsetTop || 0;
      const nodeWidth = nodeEl.offsetWidth || 0;
      const nodeHeight = nodeEl.offsetHeight || 0;
      const stage = graph.querySelector(".fusion-stage");
      let graphWidth = Math.max(
        Number(nodesLayer.dataset.logicalWidth) || 0,
        Math.ceil(graph.clientWidth / zoom),
        nodeWidth + 60,
      );
      let graphHeight = Math.max(
        Number(nodesLayer.dataset.logicalHeight) || 0,
        Math.ceil(graph.clientHeight / zoom),
        nodeHeight + 80,
      );
      let currentX = startX;
      let currentY = startY;
      let rafId = 0;
      const pointerId = event.pointerId;
      nodeEl.classList.add("is-dragging");
      nodeEl.setPointerCapture(pointerId);

      const onPointerMove = (moveEvent) => {
        if (moveEvent.pointerId !== pointerId) {
          return;
        }
        moveEvent.preventDefault();
        moveEvent.stopPropagation();
        const deltaX = (moveEvent.clientX - event.clientX) / zoom;
        const deltaY = (moveEvent.clientY - event.clientY) / zoom;
        currentX = Math.max(0, startX + deltaX);
        currentY = Math.max(0, startY + deltaY);
        const projectedWidth = currentX + nodeWidth + 34;
        const projectedHeight = currentY + nodeHeight + 34;
        let stageChanged = false;
        if (projectedWidth > graphWidth) {
          graphWidth = projectedWidth;
          stageChanged = true;
        }
        if (projectedHeight > graphHeight) {
          graphHeight = projectedHeight;
          stageChanged = true;
        }
        if (stageChanged) {
          const widthValue = `${Math.round(graphWidth)}px`;
          const heightValue = `${Math.round(graphHeight)}px`;
          nodesLayer.dataset.logicalWidth = String(Math.round(graphWidth));
          nodesLayer.dataset.logicalHeight = String(Math.round(graphHeight));
          nodesLayer.style.setProperty("--fusion-graph-height", heightValue);
          if (stage) {
            stage.style.setProperty("--fusion-graph-width", widthValue);
            stage.style.setProperty("--fusion-graph-height", heightValue);
          }
        }
        nodeEl.style.setProperty("--fusion-node-x", `${Math.round(currentX)}px`);
        nodeEl.style.setProperty("--fusion-node-y", `${Math.round(currentY)}px`);
        if (!rafId) {
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            scheduleFusionEdgeUpdate();
          });
        }
      };

      const onPointerEnd = (endEvent) => {
        if (endEvent.pointerId !== pointerId) {
          return;
        }
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        nodeEl.classList.remove("is-dragging");
        nodeEl.releasePointerCapture(pointerId);
        nodeEl.removeEventListener("pointermove", onPointerMove);
        nodeEl.removeEventListener("pointerup", onPointerEnd);
        nodeEl.removeEventListener("pointercancel", onPointerEnd);
        updateFusionNodePosition(nodeId, { x: currentX, y: currentY });
        scheduleFusionEdgeUpdate();
        persistConversation();
      };

      nodeEl.addEventListener("pointermove", onPointerMove);
      nodeEl.addEventListener("pointerup", onPointerEnd);
      nodeEl.addEventListener("pointercancel", onPointerEnd);
    });
  });
}

function renderFusionPanel() {
  ensureFusionShell();
  const artifact = fusionArtifact();
  const canvas = $("#fusionCanvas");
  const launcher = $("#fusionLauncher");
  const graph = $("#fusionGraph");
  const footer = $("#fusionProgressFooter");
  if (!canvas || !launcher || !graph) {
    return;
  }
  syncFusionCanvasPlacement();
  updateFusionZoomLabel();

  const hasPanelState = !!artifact || state.fusionLoading || state.fusionError;
  const fusionActive = state.fusionOpen && hasPanelState;
  canvas.classList.toggle("is-open", fusionActive);
  launcher.classList.toggle("is-show", false);
  document.body.classList.toggle("fusion-open", fusionActive);
  destroyFusionMaps();
  if (fusionActive && document.body.classList.contains("control-open")) {
    closeControlPanel();
    document.body.classList.add("fusion-open");
  }
  if (!artifact) {
    const content = state.fusionLoading
      ? "App Fusion 正在恢复当前计划..."
      : state.fusionError || "当管家识别到规划、路线、预约、排队或比价任务时，App Fusion 会自动在这里展开。";
    graph.innerHTML = `<div class="fusion-empty">${escapeHtml(content)}</div>`;
    if (footer) {
      footer.hidden = true;
      footer.innerHTML = "";
    }
    return;
  }

  $("#fusionTitle").textContent = artifact.title || "APP Fusion 工作台";
  const workflow = buildFusionWorkflowView(artifact);
  const progress = fusionArtifactProgress(artifact);
  $("#fusionSubtitle").textContent = `${workflow.nodes.length} 个步骤 · ${progress.percent}% · rev ${artifact.revision || 0}`;
  graph.innerHTML = renderFusionWorkflowList(artifact);
  graph.querySelectorAll("[data-fusion-node-action]").forEach((button) => {
    button.addEventListener("click", () => executeFusionAction(button));
  });
  graph.querySelectorAll("[data-fusion-stage-done]").forEach((button) => {
    button.addEventListener("click", () => executeFusionDone(button));
  });
  graph.querySelectorAll("[data-fusion-node-detail]").forEach((button) => {
    button.addEventListener("click", () => toggleFusionCompletedDetail(button.dataset.fusionNodeDetail || ""));
  });
  initActiveFusionMaps();
  if (footer) {
    footer.hidden = true;
    footer.innerHTML = "";
  }
}

function fusionEdgeClass(relation) {
  if (["depends_on", "data_source", "fallback"].includes(relation)) {
    return "fusion-edge-causal";
  }
  if (relation === "compare" || relation === "alternative" || relation === "parallel") {
    return "fusion-edge-compare";
  }
  return "fusion-edge-sequence";
}

function fusionPortNormal(port) {
  const key = normalizeFusionPort(port, "right");
  return FUSION_PORT_NORMALS[key] || FUSION_PORT_NORMALS.right;
}

function fusionEdgePath(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return "";
  }
  const start = points[0];
  const end = points[points.length - 1];
  if (!start || !end || !Number.isFinite(start.x) || !Number.isFinite(start.y) || !Number.isFinite(end.x) || !Number.isFinite(end.y)) {
    return "";
  }
  const renderPoint = (point) => `${Number(point.x.toFixed(2))} ${Number(point.y.toFixed(2))}`;
  return `M ${renderPoint(start)} L ${renderPoint(end)}`;
}

function fusionNodeCenter(layout) {
  const safe = layout || { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: safe.x + safe.width / 2,
    y: safe.y + safe.height / 2,
  };
}

function fusionAutoPort(vectorX, vectorY) {
  if (Math.abs(vectorX) >= Math.abs(vectorY)) {
    return vectorX >= 0 ? "right" : "left";
  }
  return vectorY >= 0 ? "bottom" : "top";
}

function fusionEdgeShouldAutoPorts(relation) {
  return relation !== "compare" && relation !== "alternative" && relation !== "parallel";
}

function resolveFusionEdgePorts(fromLayout, toLayout, fromPort, toPort, relation) {
  const safeFromPort = normalizeFusionPort(fromPort, "right");
  const safeToPort = normalizeFusionPort(toPort, "left");
  if (!fusionEdgeShouldAutoPorts(relation)) {
    return { fromPort: safeFromPort, toPort: safeToPort };
  }
  const fromCenter = fusionNodeCenter(fromLayout);
  const toCenter = fusionNodeCenter(toLayout);
  const vectorX = toCenter.x - fromCenter.x;
  const vectorY = toCenter.y - fromCenter.y;
  return {
    fromPort: fusionAutoPort(vectorX, vectorY),
    toPort: fusionAutoPort(-vectorX, -vectorY),
  };
}

function fusionNodeLayouts(graph) {
  if (!graph) {
    return new Map();
  }
  const layouts = new Map();
  graph.querySelectorAll("[data-fusion-node]").forEach((nodeEl) => {
    const id = nodeEl.dataset.fusionNode || "";
    if (!id) {
      return;
    }
    const x = Number.parseFloat(nodeEl.style.getPropertyValue("--fusion-node-x")) || 0;
    const y = Number.parseFloat(nodeEl.style.getPropertyValue("--fusion-node-y")) || 0;
    const width = nodeEl.offsetWidth || Number.parseFloat(nodeEl.style.getPropertyValue("--fusion-node-width")) || 220;
    const height = nodeEl.offsetHeight || 120;
    const ports = {
      top: { id: `${id}:top`, x: x + width / 2, y: y - 0.5 },
      right: { id: `${id}:right`, x: x + width + 0.5, y: y + height / 2 },
      bottom: { id: `${id}:bottom`, x: x + width / 2, y: y + height + 0.5 },
      left: { id: `${id}:left`, x: x - 0.5, y: y + height / 2 },
    };
    layouts.set(id, { id, x, y, width, height, ports });
  });
  return layouts;
}

function fusionPortPoint(layout, port) {
  const safe = layout || { x: 0, y: 0, width: 0, height: 0 };
  const kind = normalizeFusionPort(port, "right");
  const cached = safe.ports && safe.ports[kind];
  if (cached) {
    return Object.assign({}, cached, { port: kind });
  }
  if (kind === "left") {
    return { id: `${safe.id || "node"}:left`, port: kind, x: safe.x - 0.5, y: safe.y + safe.height / 2 };
  }
  if (kind === "top") {
    return { id: `${safe.id || "node"}:top`, port: kind, x: safe.x + safe.width / 2, y: safe.y - 0.5 };
  }
  if (kind === "bottom") {
    return { id: `${safe.id || "node"}:bottom`, port: kind, x: safe.x + safe.width / 2, y: safe.y + safe.height + 0.5 };
  }
  return { id: `${safe.id || "node"}:right`, port: kind, x: safe.x + safe.width + 0.5, y: safe.y + safe.height / 2 };
}

function fusionObstacle(layout) {
  return {
    id: layout.id,
    left: layout.x - FUSION_ROUTER_MARGIN,
    right: layout.x + layout.width + FUSION_ROUTER_MARGIN,
    top: layout.y - FUSION_ROUTER_MARGIN,
    bottom: layout.y + layout.height + FUSION_ROUTER_MARGIN,
  };
}

function fusionSegmentIntersectsObstacle(start, end, obstacle) {
  if (!start || !end || !obstacle) {
    return false;
  }
  if (Math.abs(start.y - end.y) < 0.001) {
    const y = start.y;
    if (y < obstacle.top || y > obstacle.bottom) {
      return false;
    }
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    return maxX > obstacle.left && minX < obstacle.right;
  }
  if (Math.abs(start.x - end.x) < 0.001) {
    const x = start.x;
    if (x < obstacle.left || x > obstacle.right) {
      return false;
    }
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    return maxY > obstacle.top && minY < obstacle.bottom;
  }
  return true;
}

function fusionOrthPoint(x, y) {
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
  };
}

function fusionSimplifyOrthPath(points) {
  const compact = [];
  points.forEach((point) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return;
    }
    const current = fusionOrthPoint(point.x, point.y);
    const previous = compact[compact.length - 1];
    if (previous && Math.abs(previous.x - current.x) < 0.001 && Math.abs(previous.y - current.y) < 0.001) {
      return;
    }
    compact.push(current);
  });
  if (compact.length <= 2) {
    return compact;
  }
  const simplified = [compact[0]];
  for (let index = 1; index < compact.length - 1; index += 1) {
    const prev = simplified[simplified.length - 1];
    const current = compact[index];
    const next = compact[index + 1];
    const horizontal = Math.abs(prev.y - current.y) < 0.001 && Math.abs(current.y - next.y) < 0.001;
    const vertical = Math.abs(prev.x - current.x) < 0.001 && Math.abs(current.x - next.x) < 0.001;
    if (!horizontal && !vertical) {
      simplified.push(current);
    }
  }
  simplified.push(compact[compact.length - 1]);
  return simplified;
}

function fusionRoutePenalty(points, obstacles, ignoredNodeIds) {
  let collisions = 0;
  let distance = 0;
  let bends = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    distance += Math.abs(next.x - current.x) + Math.abs(next.y - current.y);
    obstacles.forEach((obstacle) => {
      if (ignoredNodeIds.has(obstacle.id)) {
        return;
      }
      if (fusionSegmentIntersectsObstacle(current, next, obstacle)) {
        collisions += 1;
      }
    });
  }
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const current = points[i];
    const next = points[i + 1];
    const directionChanged = (Math.abs(prev.x - current.x) < 0.001) !== (Math.abs(current.x - next.x) < 0.001);
    if (directionChanged) {
      bends += 1;
    }
  }
  return collisions * 100000 + distance + bends * 12;
}

function fusionRouteCandidates(start, end, startPort, endPort, obstacles) {
  const startNormal = fusionPortNormal(startPort);
  const endNormal = fusionPortNormal(endPort);
  const startStub = fusionOrthPoint(start.x + startNormal.x * FUSION_ROUTER_STUB, start.y + startNormal.y * FUSION_ROUTER_STUB);
  const endStub = fusionOrthPoint(end.x + endNormal.x * FUSION_ROUTER_STUB, end.y + endNormal.y * FUSION_ROUTER_STUB);
  const midX = (startStub.x + endStub.x) / 2;
  const midY = (startStub.y + endStub.y) / 2;
  const candidates = [
    [start, startStub, fusionOrthPoint(endStub.x, startStub.y), endStub, end],
    [start, startStub, fusionOrthPoint(startStub.x, endStub.y), endStub, end],
    [start, startStub, fusionOrthPoint(midX, startStub.y), fusionOrthPoint(midX, endStub.y), endStub, end],
    [start, startStub, fusionOrthPoint(startStub.x, midY), fusionOrthPoint(endStub.x, midY), endStub, end],
  ];
  const detourX = Array.from(new Set(obstacles.flatMap((obstacle) => [
    obstacle.left - FUSION_ROUTER_STUB,
    obstacle.right + FUSION_ROUTER_STUB,
  ]))).slice(0, 20);
  detourX.forEach((x) => {
    candidates.push([start, startStub, fusionOrthPoint(x, startStub.y), fusionOrthPoint(x, endStub.y), endStub, end]);
  });
  const detourY = Array.from(new Set(obstacles.flatMap((obstacle) => [
    obstacle.top - FUSION_ROUTER_STUB,
    obstacle.bottom + FUSION_ROUTER_STUB,
  ]))).slice(0, 20);
  detourY.forEach((y) => {
    candidates.push([start, startStub, fusionOrthPoint(startStub.x, y), fusionOrthPoint(endStub.x, y), endStub, end]);
  });
  return candidates.map((candidate) => fusionSimplifyOrthPath(candidate));
}

function fusionRouteManhattan(start, end, startPort, endPort, obstacles, ignoredNodeIds) {
  const candidates = fusionRouteCandidates(start, end, startPort, endPort, obstacles);
  let best = candidates[0];
  let bestScore = Number.POSITIVE_INFINITY;
  candidates.forEach((candidate) => {
    const score = fusionRoutePenalty(candidate, obstacles, ignoredNodeIds);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  });
  return best || [start, end];
}

const FusionNodeManager = {
  buildLayouts: fusionNodeLayouts,
  portPoint: fusionPortPoint,
  toObstacle: fusionObstacle,
};

const FusionEdgeManager = {
  resolvePorts: resolveFusionEdgePorts,
};

const FusionRouter = {
  route: (start, end) => [start, end],
  toPath: fusionEdgePath,
};

function updateFusionEdges() {
  const artifact = fusionArtifact();
  const graph = $("#fusionGraph");
  const layer = $("#fusionEdgeLayer");
  const stage = graph ? graph.querySelector(".fusion-stage") : null;
  const nodesLayer = graph ? graph.querySelector(".fusion-nodes") : null;
  if (!artifact || !graph || !layer || !stage || !nodesLayer) {
    return;
  }
  const zoom = clampFusionZoom(state.fusionZoom);
  const layouts = FusionNodeManager.buildLayouts(graph);
  const layoutBounds = Array.from(layouts.values()).reduce((acc, item) => {
    const right = item.x + item.width;
    const bottom = item.y + item.height;
    return {
      right: Math.max(acc.right, right),
      bottom: Math.max(acc.bottom, bottom),
    };
  }, { right: 0, bottom: 0 });
  const logicalWidth = Math.max(
    Number(nodesLayer.dataset.logicalWidth) || 0,
    Math.ceil(layoutBounds.right + 34),
    Math.ceil(graph.clientWidth / zoom),
    280,
  );
  const logicalHeight = Math.max(
    Number(nodesLayer.dataset.logicalHeight) || 0,
    Math.ceil(layoutBounds.bottom + 34),
    Math.ceil(graph.clientHeight / zoom),
    280,
  );
  layer.setAttribute("viewBox", `0 0 ${logicalWidth} ${logicalHeight}`);
  layer.setAttribute("width", String(logicalWidth));
  layer.setAttribute("height", String(logicalHeight));
  const defs = `<defs>
    <marker id="fusionArrowSequence" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(133, 96, 57, 0.82)"></path>
    </marker>
    <marker id="fusionArrowCausal" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(92, 78, 60, 0.78)"></path>
    </marker>
    <marker id="fusionArrowCompare" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(148, 114, 74, 0.72)"></path>
    </marker>
  </defs>`;

  const nodeView = buildFusionFocusView(artifact);
  const edgeSource = nodeView.edges || [];
  const paths = edgeSource
    .map((edge, index) => {
      const from = edge && edge.from ? edge.from : {};
      const to = edge && edge.to ? edge.to : {};
      const fromLayout = layouts.get(String(from.node || ""));
      const toLayout = layouts.get(String(to.node || ""));
      if (!fromLayout || !toLayout) {
        return "";
      }
      const relation = edge.relation || "then";
      const { fromPort, toPort } = FusionEdgeManager.resolvePorts(fromLayout, toLayout, from.port, to.port, relation);
      const start = FusionNodeManager.portPoint(fromLayout, fromPort);
      const end = FusionNodeManager.portPoint(toLayout, toPort);
      const routePoints = FusionRouter.route(start, end, fromPort, toPort);
      const className = fusionEdgeClass(relation);
      const id = `fusionEdgePath_${index}_${String(edge.id || relation).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      const path = FusionRouter.toPath(routePoints);
      if (!path) {
        return "";
      }
      const marker = className === "fusion-edge-causal"
        ? "url(#fusionArrowCausal)"
        : className === "fusion-edge-compare"
          ? "url(#fusionArrowCompare)"
          : "url(#fusionArrowSequence)";
      const label = className === "fusion-edge-causal"
        ? `<text class="fusion-edge-label"><textPath href="#${id}" startOffset="50%" text-anchor="middle">因果</textPath></text>`
        : "";
      return `<path id="${id}" class="${className}" d="${path}" fill="none" marker-end="${marker}" />${label}`;
    })
    .join("");

  layer.innerHTML = defs + paths;
}

function normalizeFusionPort(port, fallback) {
  const resolved = FUSION_PORT_ALIASES[String(port || "").toLowerCase()];
  if (resolved) {
    return resolved;
  }
  const fallbackResolved = FUSION_PORT_ALIASES[String(fallback || "").toLowerCase()];
  return fallbackResolved || "right";
}

function normalizeFusionPatch(payload) {
  const patch = payload && typeof payload === "object" ? payload : {};
  const artifactId = String(patch.artifact_id || patch.id || state.activeFusionId || `fusion_${Date.now()}`);
  const nodes = Array.isArray(patch.nodes) ? patch.nodes : [];
  const edges = Array.isArray(patch.edges) ? patch.edges : [];
  // Canonical schemas:
  // Node => { id, type, title, status, theme, hidden, data, ports, actions, position? }
  // Edge => { from:{node,port}, to:{node,port}, id, relation, label, priority, visible_default }
  return {
    artifact_id: artifactId,
    title: patch.title || "App Fusion",
    status: patch.status || "draft",
    revision: Number.isFinite(Number(patch.revision)) ? Number(patch.revision) : 0,
    auto_open: patch.auto_open !== false,
    active_node_id: patch.active_node_id || "",
    nodes: nodes
      .filter((node) => node && node.id)
      .map((node) => {
        const normalized = {
          id: String(node.id),
          type: node.type || "overview",
          title: node.title || "未命名组件",
          status: node.status || "ready",
          theme: node.theme || "blue",
          hidden: node.hidden === true || node.visible === false,
          data: node.data && typeof node.data === "object" ? node.data : {},
          ports: node.ports && typeof node.ports === "object" ? node.ports : {},
          actions: Array.isArray(node.actions) ? node.actions : [],
          group_id: String(node.group_id || node.groupId || fusionGroupId(node)),
          focus_rank: Number.isFinite(Number(node.focus_rank ?? node.focusRank)) ? Number(node.focus_rank ?? node.focusRank) : 50,
          focus_default: node.focus_default !== false && node.focusDefault !== false,
        };
        const position = normalizeFusionPosition(node.position);
        if (position) {
          normalized.position = position;
        }
        return normalized;
      }),
    edges: edges
      .filter((edge) => edge && edge.from && edge.to)
      .map((edge) => ({
        from: {
          node: String(edge.from.node || ""),
          port: normalizeFusionPort(edge.from.port, "right"),
        },
        to: {
          node: String(edge.to.node || ""),
          port: normalizeFusionPort(edge.to.port, "left"),
        },
        id: edge.id || "",
        relation: edge.relation || "then",
        label: edge.label || "",
        priority: Number.isFinite(Number(edge.priority)) ? Number(edge.priority) : fusionEdgePriority(edge),
        visible_default: edge.visible_default !== false && edge.visibleDefault !== false,
      })),
    primary_path: Array.isArray(patch.primary_path)
      ? patch.primary_path.map(String)
      : Array.isArray(patch.primary_path_ids)
        ? patch.primary_path_ids.map(String)
        : [],
  };
}

function fusionFindNode(nodes, nodeId) {
  const id = String(nodeId || "");
  if (!id) {
    return null;
  }
  return (nodes || []).find((node) => String(node && node.id) === id) || null;
}

function isTransientFusionNode(node) {
  return FUSION_TRANSIENT_TYPES.has(fusionResolvedNodeType(node));
}

function prunePreviousTransientNode(artifact, previousActiveId, nextActiveId) {
  if (!artifact || !previousActiveId || !nextActiveId || previousActiveId === nextActiveId) {
    return;
  }
  const nodes = Array.isArray(artifact.nodes) ? artifact.nodes : [];
  const previousNode = fusionFindNode(nodes, previousActiveId);
  const nextNode = fusionFindNode(nodes, nextActiveId);
  if (!previousNode || !nextNode || !isTransientFusionNode(previousNode)) {
    return;
  }
  artifact.nodes = nodes.filter((node) => String(node && node.id) !== String(previousActiveId));
  artifact.edges = (artifact.edges || []).filter((edge) => {
    const from = String(edge && edge.from && edge.from.node ? edge.from.node : "");
    const to = String(edge && edge.to && edge.to.node ? edge.to.node : "");
    return from !== String(previousActiveId) && to !== String(previousActiveId);
  });
}

function syncFusionOverviewNode(artifact, previousActiveId) {
  if (!artifact || !Array.isArray(artifact.nodes)) {
    return;
  }
  const overview = artifact.nodes.find((node) => fusionResolvedNodeType(node) === "overview")
    || fusionFindNode(artifact.nodes, "overview");
  if (!overview) {
    return;
  }
  const activeNode = fusionFindNode(artifact.nodes, artifact.active_node_id);
  const outgoingTargets = (artifact.edges || [])
    .filter((edge) => String(edge && edge.from && edge.from.node ? edge.from.node : "") === String(artifact.active_node_id || ""))
    .map((edge) => String(edge && edge.to && edge.to.node ? edge.to.node : ""))
    .filter(Boolean);
  const nextNode = outgoingTargets.map((id) => fusionFindNode(artifact.nodes, id)).find(Boolean) || null;
  const previousNode = fusionFindNode(artifact.nodes, previousActiveId);
  const baseData = overview.data && typeof overview.data === "object" ? overview.data : {};
  const nextLabel = nextNode ? (nextNode.title || nextNode.id || "待确认") : "等待后续规划";
  overview.data = Object.assign({}, baseData, {
    status: activeNode ? (activeNode.status || "执行中") : (baseData.status || "规划中"),
    current: activeNode ? `执行中：${activeNode.title || activeNode.id || "任务"}` : (baseData.current || "等待任务"),
    next: nextNode ? `下一步：${nextLabel}` : "下一步：等待后续规划",
  });
  if (previousNode && previousNode !== activeNode && isTransientFusionNode(previousNode)) {
    overview.data.last = `已切换：${previousNode.title || previousNode.id || "上一步任务"}`;
  }
}

function applyFusionPatch(payload) {
  const patch = normalizeFusionPatch(payload);
  const existing = state.fusionArtifacts[patch.artifact_id] || {};
  if (existing.revision && patch.revision && patch.revision < existing.revision) {
    return;
  }
  const nodeMap = new Map((existing.nodes || []).map((node) => [node.id, Object.assign({}, node, { __fresh: false })]));
  patch.nodes.forEach((node) => {
    const previous = nodeMap.get(node.id);
    nodeMap.set(node.id, Object.assign({}, previous || {}, node, { __fresh: !previous }));
  });

  const edgeMap = new Map((existing.edges || []).map((edge) => [fusionEdgeKey(edge), edge]));
  patch.edges.forEach((edge) => edgeMap.set(fusionEdgeKey(edge), edge));

  const previousActiveId = String(existing.active_node_id || "");
  const nextActiveId = String(patch.active_node_id || existing.active_node_id || "");
  const mergedArtifact = {
    artifact_id: patch.artifact_id,
    title: patch.title || existing.title || "App Fusion",
    status: patch.status || existing.status || "draft",
    revision: patch.revision || existing.revision || 0,
    active_node_id: nextActiveId,
    primary_path: patch.primary_path.length ? patch.primary_path : existing.primary_path || [],
    nodes: Array.from(nodeMap.values()),
    edges: Array.from(edgeMap.values()),
    updatedAt: Date.now(),
  };
  prunePreviousTransientNode(mergedArtifact, previousActiveId, nextActiveId);
  syncFusionOverviewNode(mergedArtifact, previousActiveId);
  if (state.fusionFocusNodeId && !mergedArtifact.nodes.some((node) => String(node.id || "") === state.fusionFocusNodeId)) {
    state.fusionFocusNodeId = "";
  }
  if (state.fusionExpandedDetailNodeId) {
    const orderedNodes = fusionWorkflowOrderedNodes(mergedArtifact);
    const expandedIndex = orderedNodes.findIndex((node) => String(node.id || "") === state.fusionExpandedDetailNodeId);
    const expandedNode = expandedIndex >= 0 ? orderedNodes[expandedIndex] : null;
    const activeId = fusionWorkflowActiveNodeId(mergedArtifact, orderedNodes);
    const activeIndex = activeId ? orderedNodes.findIndex((node) => String(node.id || "") === activeId) : -1;
    if (!expandedNode || fusionWorkflowPhase(expandedNode, expandedIndex, activeIndex) !== "completed") {
      state.fusionExpandedDetailNodeId = "";
    }
  }
  const validVisibilityIds = new Set(
    mergedArtifact.nodes
      .filter((node) => fusionNodeCanRenderInCanvas(node))
      .map((node) => String(node.id || "")),
  );
  const cleanedHidden = Array.from(fusionHiddenNodeSet(patch.artifact_id))
    .filter((id) => validVisibilityIds.has(id));
  state.fusionHiddenNodeIds = Object.assign({}, state.fusionHiddenNodeIds, {
    [patch.artifact_id]: cleanedHidden,
  });
  delete state.fusionVisibleEdgeKeys[patch.artifact_id];
  state.fusionArtifacts[patch.artifact_id] = mergedArtifact;
  state.activeFusionId = patch.artifact_id;
  state.fusionOrder = [patch.artifact_id, ...state.fusionOrder.filter((id) => id !== patch.artifact_id)].slice(0, 20);
  if (patch.auto_open) {
    state.fusionOpen = true;
    state.fusionUserClosed = false;
  }
  renderFusionPanel();
}

function applyFusionEvent(event) {
  const normalized = event && typeof event === "object" ? event : {};
  const type = normalized.type || normalized.event;
  if (type === "fusion.patch") {
    applyFusionPatch(normalized.payload || normalized);
    return true;
  }
  if (type === "fusion.open") {
    state.activeFusionId = normalized.artifact_id || state.activeFusionId;
    state.fusionOpen = true;
    state.fusionUserClosed = false;
    renderFusionPanel();
    return true;
  }
  if (type === "fusion.close") {
    state.fusionOpen = false;
    renderFusionPanel();
    return true;
  }
  return false;
}

function authHeaders() {
  if (!state.session) {
    return {};
  }
  return {
    Authorization: `Bearer ${state.session.token}`,
    "x-user-id": state.session.user_id,
    "x-session-id": state.session.session_id,
  };
}

async function loadFusionArtifact(options = {}) {
  if (!state.session) {
    return;
  }
  state.fusionLoading = true;
  state.fusionError = "";
  renderFusionPanel();
  try {
    const conversationId = state.currentConversationId || state.session.session_id;
    const data = await api(`/api/fusion/active?conversation_id=${encodeURIComponent(conversationId)}`, {
      headers: authHeaders(),
    });
    state.fusionLoading = false;
    if (data && data.artifact) {
      applyFusionPatch(Object.assign({}, data.artifact, { auto_open: !!options.autoOpen }));
      if (options.autoOpen) {
        state.fusionOpen = true;
        state.fusionUserClosed = false;
      }
      renderFusionPanel();
      persistConversation();
      return;
    }
    state.fusionError = data && data.recovery_error
      ? "Fusion 记录损坏，已降级为空状态。"
      : options.autoOpen
        ? "当前对话还没有可恢复的 Fusion 计划。"
        : "";
    renderFusionPanel();
  } catch (err) {
    state.fusionLoading = false;
    state.fusionError = readableError(err, "Fusion 恢复失败");
    renderFusionPanel();
  }
}

function openFusionFromNav() {
  if (state.fusionOpen) {
    state.fusionOpen = false;
    state.fusionUserClosed = true;
    renderFusionPanel();
    persistConversation();
    return;
  }
  const artifact = fusionArtifact();
  state.fusionOpen = true;
  state.fusionUserClosed = false;
  if (artifact) {
    renderFusionPanel();
    persistConversation();
    return;
  }
  loadFusionArtifact({ autoOpen: true });
}

async function executeFusionAction(button) {
  const artifact = fusionArtifact();
  if (!artifact || !state.session || button.disabled) {
    return;
  }
  button.disabled = true;
  button.textContent = "执行中";
  try {
    const data = await api("/api/fusion/action", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        conversation_id: state.currentConversationId || state.session.session_id,
        artifact_id: artifact.artifact_id,
        expected_revision: artifact.revision || 0,
        node_id: button.dataset.fusionNodeId || "",
        action_id: button.dataset.fusionNodeAction || "",
        action_type: button.dataset.fusionActionType || "generic",
        label: button.dataset.fusionActionLabel || "Confirm",
      }),
    });
    if (data.event) {
      applyFusionEvent(data.event);
    } else if (data.artifact) {
      applyFusionPatch(data.artifact);
    }
    persistConversation();
  } catch (err) {
    toast(readableError(err, "Fusion 操作失败"));
    renderFusionPanel();
  }
}

function decodeFusionEvent(encoded) {
  const binary = window.atob(encoded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8").decode(bytes));
}

function extractFusionEventsFromText(content) {
  let display = String(content || "");
  const events = [];
  let start = display.indexOf(FUSION_EVENT_PREFIX);
  while (start >= 0) {
    const end = display.indexOf(FUSION_EVENT_SUFFIX, start + FUSION_EVENT_PREFIX.length);
    if (end < 0) {
      break;
    }
    const encoded = display.slice(start + FUSION_EVENT_PREFIX.length, end);
    try {
      events.push(decodeFusionEvent(encoded));
    } catch (err) {
      console.warn("fusion_event_parse_failed", err);
    }
    display = `${display.slice(0, start)}${display.slice(end + FUSION_EVENT_SUFFIX.length)}`;
    start = display.indexOf(FUSION_EVENT_PREFIX);
  }
  return { display, events };
}

function handleTaskDelta(delta) {
  if (delta && typeof delta === "object" && (delta.type || delta.event)) {
    if (applyFusionEvent(delta)) {
      return "";
    }
  }
  const content = delta && typeof delta === "object" ? delta.content || "" : delta;
  const parsed = extractFusionEventsFromText(content);
  parsed.events.forEach(applyFusionEvent);
  return parsed.display;
}

function activeAgentChoice() {
  const matched = findPersonaChoiceForAgent(state.activeAgent);
  if (matched) {
    return matched;
  }
  const active = state.activeAgent || {};
  const label = active.label || active.name || active.id || "";
  const value = active.id || active.value || active.label || "";
  if (looksLikeInternalCustomAgent(label) || looksLikeInternalCustomAgent(value)) {
    return {
      label: DEFAULT_ASSISTANT_LABEL,
      value: DEFAULT_ASSISTANT_ID,
      kind: "",
    };
  }
  return {
    label: label || DEFAULT_ASSISTANT_LABEL,
    value: value || DEFAULT_ASSISTANT_ID,
    kind: "",
  };
}

function looksLikeInternalCustomAgent(value) {
  return /^custom[_:-][a-z0-9_-]{8,}$/i.test(String(value || "").trim());
}

function personaChoiceMatchesAgent(choice, agent = state.activeAgent) {
  if (!choice || choice.kind === "custom") {
    return false;
  }
  const rawAgentId = String((agent && (agent.id || agent.value)) || "").replace(/^custom:/, "").trim().toLowerCase();
  const rawAgentLabel = String((agent && (agent.label || agent.name)) || "").trim().toLowerCase();
  const rawChoiceValue = String(choice.value || "").replace(/^custom:/, "").trim().toLowerCase();
  const agentId = normalizePersonaText(String((agent && (agent.id || agent.value)) || "").replace(/^custom:/, ""));
  const agentLabel = normalizePersonaText((agent && (agent.label || agent.name)) || "");
  const choiceLabel = normalizePersonaText(choice.label);
  const choiceValue = normalizePersonaText(String(choice.value || "").replace(/^custom:/, ""));
  if (!choiceLabel && !choiceValue) {
    return false;
  }
  if (choice.kind === "custom_profile") {
    // Isolated agents are stored as "<profile-id>_<user-suffix>". Match that
    // stable prefix as well, otherwise a runtime refresh loses the avatar.
    const matchesIsolatedProfileId = (candidate) =>
      !!rawChoiceValue && (candidate === rawChoiceValue || candidate.startsWith(`${rawChoiceValue}_`));
    return (
      matchesIsolatedProfileId(rawAgentId) ||
      matchesIsolatedProfileId(rawAgentLabel) ||
      (!!choiceValue && (agentId === choiceValue || agentLabel === choiceValue)) ||
      (!!choiceLabel && agentLabel === choiceLabel)
    );
  }
  const active = agentLabel || agentId;
  return !!active && (
    active === choiceLabel ||
    active === choiceValue ||
    (!!choiceLabel && active.includes(choiceLabel)) ||
    (!!choiceValue && active.includes(choiceValue))
  );
}

function findPersonaChoiceForAgent(agent = state.activeAgent) {
  return (state.personaChoices || []).find((choice) => personaChoiceMatchesAgent(choice, agent)) || null;
}

function displayNameForAgent(agent, fallback = DEFAULT_ASSISTANT_LABEL) {
  const matched = findPersonaChoiceForAgent(agent);
  if (matched) {
    return matched.label || fallback;
  }
  const raw = (agent && (agent.label || agent.name || agent.id || agent.value)) || "";
  if (looksLikeInternalCustomAgent(raw)) {
    return fallback;
  }
  return raw || fallback;
}

function resolvedAgentState(agent) {
  const raw = agent || {};
  const id = String(raw.id || raw.value || "").trim();
  const label = String(raw.label || raw.name || "").trim();
  const matched = findPersonaChoiceForAgent({ id, label });
  if (matched) {
    return {
      id: customProfileIdForChoice(matched) || matched.value || id || DEFAULT_ASSISTANT_ID,
      label: matched.label || DEFAULT_ASSISTANT_LABEL,
    };
  }
  if (looksLikeInternalCustomAgent(id) || looksLikeInternalCustomAgent(label)) {
    return {
      id: DEFAULT_ASSISTANT_ID,
      label: DEFAULT_ASSISTANT_LABEL,
    };
  }
  return {
    id: id || DEFAULT_ASSISTANT_ID,
    label: label || id || DEFAULT_ASSISTANT_LABEL,
  };
}

function isDefaultAgentState(agent) {
  const id = normalizePersonaText(String((agent && (agent.id || agent.value)) || ""));
  const label = normalizePersonaText(String((agent && (agent.label || agent.name)) || ""));
  return (
    !id ||
    id === normalizePersonaText(DEFAULT_ASSISTANT_ID) ||
    id === "default" ||
    id === "defaultbutler" ||
    id === "default_butler" ||
    label === normalizePersonaText(DEFAULT_ASSISTANT_LABEL)
  );
}

function currentAssistantAvatar() {
  return personaImageForChoice(activeAgentChoice()) || "./assets/butler-default.png";
}

function currentAssistantName() {
  return activeAgentChoice().label || DEFAULT_ASSISTANT_LABEL;
}

function currentAssistantTagline() {
  return personaTaglineForChoice(activeAgentChoice());
}

function currentAssistantPendingText() {
  return personaPendingTextForChoice(activeAgentChoice());
}

function agentStateKey(agent) {
  if (!agent) {
    return "";
  }
  return [
    agent.id || "",
    agent.value || "",
    agent.label || agent.name || "",
    agent.source || "",
  ].map((part) => String(part).trim()).join("|");
}

function setTextIfChanged(el, value) {
  if (!el) {
    return false;
  }
  const next = String(value || "");
  if (el.textContent === next) {
    return false;
  }
  el.textContent = next;
  return true;
}

function setHtmlIfChanged(el, value) {
  if (!el) {
    return false;
  }
  const next = String(value || "");
  if (el.innerHTML === next) {
    return false;
  }
  el.innerHTML = next;
  return true;
}

function setImageSrcIfChanged(img, src) {
  if (!img || !src) {
    return false;
  }
  const current = img.getAttribute("src") || "";
  if (current === src) {
    return false;
  }
  img.setAttribute("src", src);
  return true;
}

function openHelp() {
  window.open(HELP_URL, "_blank", "noopener");
}

function avatarCanvas() {
  return $("#avatarCropCanvas");
}

function avatarDefaultSource() {
  return currentAssistantAvatar() || "./assets/butler-default.png";
}

function blankAvatarCrop() {
  return {
    profileId: "",
    source: "",
    image: null,
    zoom: 1,
    minScale: 1,
    offsetX: 0,
    offsetY: 0,
    dirty: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
  };
}

function resetAvatarCanvas() {
  const canvas = avatarCanvas();
  if (!canvas) {
    return;
  }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2 - 2, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 246, 234, .86)";
  ctx.fill();
  ctx.restore();
}

function clampAvatarCrop() {
  const crop = state.avatarCrop;
  const canvas = avatarCanvas();
  if (!crop || !crop.image || !canvas) {
    return;
  }
  const scale = crop.minScale * crop.zoom;
  const width = crop.image.naturalWidth * scale;
  const height = crop.image.naturalHeight * scale;
  const maxX = Math.max(0, (width - canvas.width) / 2);
  const maxY = Math.max(0, (height - canvas.height) / 2);
  crop.offsetX = Math.max(-maxX, Math.min(maxX, crop.offsetX));
  crop.offsetY = Math.max(-maxY, Math.min(maxY, crop.offsetY));
}

function drawAvatarCrop(outputCanvas = avatarCanvas(), size = AVATAR_CROP_SIZE) {
  const crop = state.avatarCrop;
  const canvas = outputCanvas;
  if (!canvas) {
    return;
  }
  const ctx = canvas.getContext("2d");
  canvas.width = size;
  canvas.height = size;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#fff4e8";
  ctx.fillRect(0, 0, size, size);
  if (crop && crop.image) {
    const ratio = size / AVATAR_CROP_SIZE;
    const scale = crop.minScale * crop.zoom * ratio;
    const width = crop.image.naturalWidth * scale;
    const height = crop.image.naturalHeight * scale;
    const x = (size - width) / 2 + crop.offsetX * ratio;
    const y = (size - height) / 2 + crop.offsetY * ratio;
    ctx.drawImage(crop.image, x, y, width, height);
  }
  ctx.restore();
  if (size === AVATAR_CROP_SIZE) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, .92)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  }
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("avatar_image_load_failed"));
    image.src = src;
  });
}

async function loadAvatarCropSource(src, options = {}) {
  const source = String(src || "").trim();
  if (!source) {
    resetAvatarCanvas();
    return;
  }
  const image = await loadImageElement(source);
  const canvas = avatarCanvas();
  if (!canvas) {
    return;
  }
  const minScale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  state.avatarCrop = Object.assign(blankAvatarCrop(), {
    profileId: options.profileId || (state.profileDraft && state.profileDraft.id) || "",
    source,
    image,
    minScale,
    zoom: 1,
    dirty: options.dirty === true,
  });
  const zoomInput = $("#avatarZoomInput");
  if (zoomInput) {
    zoomInput.value = "1";
  }
  clampAvatarCrop();
  drawAvatarCrop();
}

function avatarCropDataUrl() {
  const crop = state.avatarCrop;
  if (!crop || !crop.image) {
    return "";
  }
  const canvas = document.createElement("canvas");
  drawAvatarCrop(canvas, AVATAR_OUTPUT_SIZE);
  return canvas.toDataURL("image/png");
}

function bundledPersonaGallery() {
  return Array.from({ length: 8 }, (_, index) => {
    const id = `${index + 1}`;
    return {
      id,
      label: `图库头像 ${id}`,
      // Gallery art is bundled with this page. Avoid the authenticated API here
      // so opening the persona editor can never leave broken image placeholders.
      url: `/assets/persona-gallery/${id}.jpg?v=20260714-gallery-v2`,
    };
  });
}

async function loadPersonaGallery() {
  if (!state.personaGallery.length) {
    state.personaGallery = bundledPersonaGallery();
  }
  return state.personaGallery;
}

function renderAvatarGallery() {
  const root = $("#avatarGallery");
  if (!root) {
    return;
  }
  const images = state.personaGallery || [];
  root.innerHTML = images.length
    ? images.map((item) => `<button class="avatar-gallery-item" type="button" data-url="${escapeHtml(item.url)}" aria-label="${escapeHtml(item.label || "图库头像")}"><img src="${escapeHtml(item.url)}" alt="" /></button>`).join("")
    : '<span class="avatar-gallery-empty">暂无图库头像</span>';
  root.querySelectorAll(".avatar-gallery-item").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.profileDraft) {
        state.profileDraft.avatarRemove = false;
      }
      loadAvatarCropSource(button.dataset.url, { dirty: true }).catch((err) => toast(readableError(err, "头像加载失败")));
    });
  });
}

function isActiveProfileEditor(draft) {
  return Boolean(
    draft
      && state.editor
      && state.editor.type === "profile"
      && state.profileDraft === draft
      && !$("#editorOverlay").hidden,
  );
}

async function showProfileAvatarPanel(draft) {
  const panel = $("#profileAvatarPanel");
  if (!panel || !isActiveProfileEditor(draft)) {
    return;
  }
  document.querySelector("#editorOverlay .editor-modal")?.classList.add("is-profile-editor");
  panel.hidden = false;
  const taglineInput = $("#profileTaglineInput");
  const pendingInput = $("#profilePendingTextInput");
  if (taglineInput) {
    taglineInput.value = draft.tagline || customProfileDefaultTagline();
  }
  if (pendingInput) {
    pendingInput.value = draft.pending_text || customProfileDefaultPendingText(draft.label);
  }
  await loadPersonaGallery();
  // The gallery request can finish after this editor was switched to Skill or Memory.
  // Do not let that stale request reveal persona-only controls in another editor.
  if (!isActiveProfileEditor(draft)) {
    return;
  }
  renderAvatarGallery();
  const currentSource = draft.avatar_data_url || "./assets/butler-default.png";
  if (!state.avatarCrop || state.avatarCrop.profileId !== draft.id || (!state.avatarCrop.dirty && state.avatarCrop.source !== currentSource)) {
    loadAvatarCropSource(currentSource, { profileId: draft.id, dirty: false }).catch(() => resetAvatarCanvas());
  } else {
    drawAvatarCrop();
  }
}

function hideProfileAvatarPanel() {
  const panel = $("#profileAvatarPanel");
  if (panel) {
    panel.hidden = true;
  }
  state.avatarCrop = null;
  resetAvatarCanvas();
}

async function saveProfileAvatarIfNeeded(draft) {
  if (!draft || !draft.id) {
    return null;
  }
  if (draft.avatarRemove) {
    return api(`/api/xhaus/custom-profiles/${encodeURIComponent(draft.id)}/avatar`, {
      method: "PUT",
      body: JSON.stringify({ remove: true, include_choices: false }),
    });
  }
  if (!state.avatarCrop || !state.avatarCrop.dirty) {
    return null;
  }
  const avatarDataUrl = avatarCropDataUrl();
  if (!avatarDataUrl) {
    return null;
  }
  return api(`/api/xhaus/custom-profiles/${encodeURIComponent(draft.id)}/avatar`, {
    method: "PUT",
    body: JSON.stringify({ avatar_data_url: avatarDataUrl, include_choices: false }),
  });
}

function avatarPointer(event) {
  const canvas = avatarCanvas();
  if (!canvas) {
    return { x: 0, y: 0 };
  }
  const point = event.touches && event.touches[0] ? event.touches[0] : event;
  const rect = canvas.getBoundingClientRect();
  return {
    x: point.clientX - rect.left,
    y: point.clientY - rect.top,
  };
}

function beginAvatarDrag(event) {
  if (!state.avatarCrop || !state.avatarCrop.image) {
    return;
  }
  event.preventDefault();
  const point = avatarPointer(event);
  state.avatarCrop.dragging = true;
  state.avatarCrop.lastX = point.x;
  state.avatarCrop.lastY = point.y;
}

function moveAvatarDrag(event) {
  const crop = state.avatarCrop;
  if (!crop || !crop.dragging) {
    return;
  }
  event.preventDefault();
  const point = avatarPointer(event);
  crop.offsetX += point.x - crop.lastX;
  crop.offsetY += point.y - crop.lastY;
  crop.lastX = point.x;
  crop.lastY = point.y;
  crop.dirty = true;
  if (state.profileDraft) {
    state.profileDraft.avatarRemove = false;
  }
  clampAvatarCrop();
  drawAvatarCrop();
}

function endAvatarDrag() {
  if (state.avatarCrop) {
    state.avatarCrop.dragging = false;
  }
}

function syncRenderedAssistantAvatars(avatar) {
  document.querySelectorAll("#messages .message-avatar img").forEach((img) => {
    setImageSrcIfChanged(img, avatar);
  });
}

function bindMessageScroll() {
  const root = $("#messages");
  if (!root) {
    return;
  }
  root.addEventListener(
    "scroll",
    () => {
      const distanceFromBottom = root.scrollHeight - root.scrollTop - root.clientHeight;
      state.messageStickToBottom = distanceFromBottom < 80;
    },
    { passive: true }
  );
}

function renderInlineMarkdown(value) {
  return String(value || "")
    .split(/(`[^`\n]+?`)/g)
    .map((part) => {
      if (/^`[^`\n]+?`$/.test(part)) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      return escapeHtml(part)
        .replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^\*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    })
    .join("");
}

function tableCells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableSeparator(line) {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")));
}

function isTableStart(lines, index) {
  return (
    index + 1 < lines.length &&
    lines[index].includes("|") &&
    lines[index + 1].includes("|") &&
    isTableSeparator(lines[index + 1])
  );
}

function renderMarkdown(text) {
  const lines = String(text || "").split(/\r?\n/);
  const html = [];
  let index = 0;
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  };

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      closeList();
      html.push("<br>");
      index += 1;
      continue;
    }

    const codeFence = trimmed.match(/^```(\S*)\s*$/);
    if (codeFence) {
      closeList();
      const language = codeFence[1] || "";
      index += 1;
      const codeLines = [];
      while (index < lines.length && !/^```\s*$/.test(lines[index].trim())) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      html.push(
        `<div class="md-code-wrap">${language ? `<div class="md-code-lang">${escapeHtml(language)}</div>` : ""}<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre></div>`,
      );
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      html.push("<hr>");
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      closeList();
      const headers = tableCells(lines[index]);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      html.push(
        `<div class="md-table-wrap"><table><thead><tr>${headers
          .map((cell) => `<th>${renderInlineMarkdown(cell)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map(
            (row) =>
              `<tr>${headers
                .map((_, cellIndex) => `<td>${renderInlineMarkdown(row[cellIndex] || "")}</td>`)
                .join("")}</tr>`,
          )
          .join("")}</tbody></table></div>`,
      );
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1].length + 2;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    const listItem = trimmed.match(/^[-*]\s+(.+)$/);
    if (listItem) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${renderInlineMarkdown(listItem[1])}</li>`);
      index += 1;
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
    index += 1;
  }

  closeList();
  return html.join("");
}

function sourceText(selector) {
  const el = $(selector);
  if (!el) {
    return "暂无内容";
  }
  const text = (el.innerText || el.textContent || "").trim();
  return text || "暂无内容";
}

function openDetail(title, sourceSelector) {
  const overlay = $("#detailOverlay");
  $("#detailTitle").textContent = title || "详情";
  $("#detailContent").textContent = sourceText(sourceSelector);
  overlay.hidden = false;
  document.body.classList.add("detail-open");
  $("#closeDetailBtn").focus();
}

function closeDetail() {
  const overlay = $("#detailOverlay");
  if (!overlay || overlay.hidden) {
    return;
  }
  overlay.hidden = true;
  document.body.classList.remove("detail-open");
}

function updateActiveAgentChrome(pendingAgent) {
  const name = currentAssistantName();
  const avatar = currentAssistantAvatar();
  const tagline = currentAssistantTagline();
  const topAvatar = document.querySelector(".butler-pill .avatar img");
  const metaAvatar = document.querySelector(".butler-meta .avatar img");
  const metaName = document.querySelector(".butler-meta strong");
  const metaLine = document.querySelector(".butler-meta .ellipsis");
  const heroTitle = document.querySelector(".chat .hero h1");
  const editProfileBtn = $("#activeProfileEditBtn");
  const deleteProfileBtn = $("#activeProfileDeleteBtn");
  const customProfile = activeCustomProfile();

  setImageSrcIfChanged(topAvatar, avatar);
  setImageSrcIfChanged(metaAvatar, avatar);
  syncRenderedAssistantAvatars(avatar);
  setTextIfChanged(metaName, name);
  setTextIfChanged(metaLine, tagline);
  if (heroTitle) {
    const titleName = pendingAgent && pendingAgent.id ? `正在创建 ${displayNameForAgent(pendingAgent, "自定义管家")}` : name;
    setHtmlIfChanged(heroTitle, `下午好，我是${escapeHtml(titleName)} <span>♥</span>`);
  }
  [editProfileBtn, deleteProfileBtn].forEach((button) => {
    if (!button) {
      return;
    }
    button.hidden = !customProfile;
    if (customProfile) {
      button.dataset.id = customProfile.id;
      button.dataset.label = customProfile.label;
    } else {
      delete button.dataset.id;
      delete button.dataset.label;
    }
  });
}

function updateActiveAgent(agent, pendingAgent) {
  const previousKey = agentStateKey(state.activeAgent);
  if (agent && agent.id) {
    const nextAgent = resolvedAgentState(agent);
    const nextKey = agentStateKey(nextAgent);
    if (nextKey !== previousKey) {
      state.activeAgent = nextAgent;
    }
  }
  const nextAgentKey = agentStateKey(state.activeAgent);
  const agentChanged = nextAgentKey !== previousKey;
  const pendingKey = pendingAgent && pendingAgent.id ? agentStateKey(pendingAgent) : "";
  const pendingChanged = pendingKey !== state.pendingAgentRenderKey;
  state.pendingAgentRenderKey = pendingKey;
  const el = $("#activeAgentName");
  if (el) {
    if (pendingAgent && pendingAgent.id) {
      setTextIfChanged(el, `正在创建 ${displayNameForAgent(pendingAgent, "自定义管家")}`);
    } else {
      setTextIfChanged(el, currentAssistantName());
    }
  }
  if (agentChanged || pendingChanged) {
    updateActiveAgentChrome(pendingAgent);
  }
  if (agentChanged) {
    renderPersonaChoices();
  }
}

function confirmPersonaChoice(choice) {
  if (!choice || choice.kind === "custom") {
    return;
  }
  state.personaSelectionConfirmed = true;
  state.confirmedPersonaValue = String(choice.value || choice.label || choice.index || "");
  state.activeAgent = resolvedAgentState({
    id: customProfileIdForChoice(choice) || choice.value || choice.label,
    label: choice.label,
  });
  updateActiveAgentChrome();
  renderPersonaChoices();
}

async function switchPersonaChoice(choice) {
  if (!choice || choice.kind === "custom") {
    return false;
  }
  try {
    const session = state.session || {};
    const data = await api("/api/xhaus/switch-persona", {
      method: "POST",
      body: JSON.stringify({
        persona_index: choice.index,
        profile: choice.value,
        session_id: session.session_id || "",
        token: session.token || "",
        user_id: session.user_id || (state.identity && state.identity.user_id) || "",
      }),
    });
    if (data.runtime) {
      updateRuntime(data.runtime);
    }
    confirmPersonaChoice(data.selected || choice);
    toast(`已切换到 ${(data.selected && data.selected.label) || choice.label}`);
    return true;
  } catch (err) {
    toast(readableError(err, "切换管家失败"));
    return false;
  }
}

function loadWsHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(WS_HISTORY_KEY) || "[]");
    if (!Array.isArray(raw)) {
      return [];
    }
    return Array.from(new Set(raw.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 8);
  } catch (err) {
    return [];
  }
}

function saveWsHistory(url) {
  // WebSocket is server-managed now; keep the function as a no-op for older data.
}

function renderWsHistory() {
  const root = $("#wsHistory");
  if (!root) {
    return;
  }
  root.hidden = true;
  root.innerHTML = "";
}

async function ensureSession(forceNew = false) {
  if (forceNew) {
    state.session = null;
    localStorage.removeItem(SESSION_KEY);
    const conversation = currentConversation();
    if (conversation) {
      conversation.session = null;
    }
  }
  const conversation = currentConversation();
  const cached = !forceNew ? ((conversation && conversation.session) || loadStoredSession()) : null;
  const identityUserId = state.identity && state.identity.user_id;
  if (cached && cached.expiresAt && cached.expiresAt > Date.now() && (!identityUserId || cached.user_id === identityUserId)) {
    state.session = cached;
    return cached;
  }

  let data = null;
  try {
    data = await api("/api/xhaus/web-session", { method: "POST", body: JSON.stringify({ conversation_id: conversation ? conversation.id : "" }), skipAuthInit: true });
  } catch (err) {
    if (!isIdentityProofError(err)) {
      throw err;
    }
    clearStoredIdentity();
    await ensureIdentity();
    data = await api("/api/xhaus/web-session", { method: "POST", body: JSON.stringify({ conversation_id: conversation ? conversation.id : "" }), skipAuthInit: true });
  }
  const session = {
    user_id: data.user_id,
    session_id: data.session_id,
    token: data.token,
    expiresAt: Date.now() + (data.expires_in || 7200) * 1000,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  state.session = session;
  if (conversation) {
    conversation.session = session;
    persistConversation();
  }
  return session;
}

function isSessionExpiredError(err) {
  return err && ["session_not_found", "invalid_token", "token_mismatch"].includes(err.message);
}

function startNewConversation() {
  if (state.currentTaskId) {
    toast("当前回复还没结束，稍后再新建对话");
    return;
  }
  persistConversation();
  const conversation = newConversation();
  state.conversations.unshift(conversation);
  hydrateConversation(conversation);
  saveConversationStore();
  $("#messageInput").focus();
}

async function switchConversation(id) {
  if (state.currentTaskId) {
    toast("当前回复还没结束，稍后再切换对话");
    return;
  }
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) {
    return;
  }
  persistConversation();
  if (conversation.remote) {
    await loadCloudConversation(id);
  } else {
    hydrateConversation(conversation);
    await ensureSession(false);
  }
  $("#conversationHistory").hidden = true;
  loadFusionArtifact({ autoOpen: false }).catch(() => null);
}

function deleteConversation(id, title) {
  if (state.currentTaskId) {
    toast("\u5f53\u524d\u56de\u590d\u8fd8\u6ca1\u7ed3\u675f\uff0c\u7a0d\u540e\u518d\u5220\u9664\u5bf9\u8bdd");
    return;
  }
  const target = state.conversations.find((item) => item.id === id);
  if (!target) {
    return;
  }
  const name = title || target.title || "\u7ba1\u5bb6\u5bf9\u8bdd";
  if (!window.confirm(`\u786e\u5b9a\u5220\u9664\u5386\u53f2\u5bf9\u8bdd\u300c${name}\u300d\u5417\uff1f`)) {
    return;
  }
  const wasCurrent = id === state.currentConversationId;
  if (target.remote && !target.readOnly) api(`/api/xhaus/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
  state.conversations = state.conversations.filter((item) => item.id !== id);
  localStorage.removeItem(SESSION_KEY);
  if (!state.conversations.length || wasCurrent) {
    const conversation = newConversation();
    state.conversations.unshift(conversation);
    hydrateConversation(conversation);
    saveConversationStore();
    ensureSession(true).catch((err) => toast(readableError(err, "\u65b0\u5efa\u4f1a\u8bdd\u5931\u8d25")));
  } else {
    saveConversationStore();
    renderConversationHistory();
  }
  toast("\u5386\u53f2\u5bf9\u8bdd\u5df2\u5220\u9664");
}

function renameConversation() {
  const conversation = currentConversation();
  if (!conversation) {
    return;
  }
  const title = window.prompt("输入新的对话名称", state.conversationTitle || conversation.title || "管家对话");
  if (title === null) {
    return;
  }
  const next = title.trim();
  if (!next) {
    toast("对话名称不能为空");
    return;
  }
  conversation.title = next;
  conversation.customTitle = true;
  state.conversationTitle = next;
  updateConversationTitle();
  persistConversation();
}

function toggleConversationHistory() {
  const panel = $("#conversationHistory");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) {
    renderConversationHistory();
  }
}

async function activateXhaus(options = {}) {
  if (state.xhausActivating) {
    return null;
  }
  state.xhausActivating = true;
  try {
    const runtime = await api("/api/xhaus/activate", {
      method: "POST",
      body: JSON.stringify({ keep_running: true }),
    });
    updateRuntime(runtime);
    if (runtime.status !== "running" && !options.silent) {
      toast(`XHAUS 未激活：${runtime.status}`);
    }
    return runtime;
  } catch (err) {
    setStatus("#xhausStatus", "XHAUS 激活失败", "bad");
    if (!options.silent) {
      toast(readableError(err, "XHAUS 激活失败"));
    }
    return null;
  } finally {
    state.xhausActivating = false;
  }
}

async function refreshRuntime() {
  try {
    const runtime = await api("/api/xhaus/runtime");
    updateRuntime(runtime);
    refreshPersonaChoicesIfChanged();
    const shouldReconnect = (runtime.status === "idle" || runtime.status === "exited") && state.session && state.session.token;
    if (shouldReconnect && Date.now() - state.xhausAutoReconnectAt > 15000) {
      state.xhausAutoReconnectAt = Date.now();
      activateXhaus({ silent: true });
    }
  } catch (err) {
    setStatus("#xhausStatus", "XHAUS 状态不可用", "bad");
  }
}

async function stopXhaus() {
  try {
    const runtime = await api("/api/xhaus/stop", { method: "POST", body: "{}" });
    updateRuntime(runtime);
    toast("XHAUS 正在停止");
  } catch (err) {
    toast(readableError(err, "XHAUS 停止失败"));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function maybeAutoSelectPendingPersona(runtime) {
  if (!state.pendingPersonaValue) {
    return;
  }
  const prompt = (runtime && runtime.prompt) || {};
  if (prompt.type !== "persona") {
    return;
  }
  const choice = state.personaChoices.find((item) => item.value === state.pendingPersonaValue);
  if (!choice) {
    refreshPersonaChoicesIfChanged();
    return;
  }
  const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:${state.pendingPersonaValue}`;
  if (state.pendingPersonaSentKey === autoKey) {
    return;
  }
  state.pendingPersonaSentKey = autoKey;
  const index = choice.index;
  state.pendingPersonaValue = "";
  setTimeout(() => sendXhausInput(index, "\u5df2\u9009\u62e9\u65b0\u5efa\u4eba\u8bbe", { systemInput: true }), 350);
}

async function restartXhausForProfileSelection(profile) {
  if (!profile || !profile.id) {
    return;
  }
  state.pendingPersonaValue = `custom:${profile.id}`;
  state.pendingPersonaSentKey = "";
  if (!(state.personaChoices || []).some((choice) => choice.value === state.pendingPersonaValue)) {
    await fetchPresetChoices();
  }
  await stopXhaus().catch(() => null);
  await sleep(700);
  await activateXhaus();
  toast("\u81ea\u5b9a\u4e49\u4eba\u8bbe\u5df2\u4fdd\u5b58\uff0c\u6b63\u5728\u91cd\u542f\u5411\u5bfc\u5e76\u81ea\u52a8\u9009\u62e9");
}

function updateRuntime(runtime) {
  const running = runtime.status === "running";
  const activated = runtime.status === "activated";
  $("#runtimePid").textContent = running && runtime.pid ? `PID ${runtime.pid}` : activated ? "已退出" : "PID --";
  const label = running
    ? "XHAUS main.py 运行中"
    : activated
      ? "XHAUS 已激活但未运行"
      : `XHAUS ${runtime.status}`;
  setStatus("#xhausStatus", label, running ? "ok" : "bad");
  const prompt = runtime.prompt || {};
  state.currentPrompt = prompt;
  if (prompt.type === "persona") {
    state.personaSelectionConfirmed = false;
    state.confirmedPersonaValue = "";
  } else if (runtime.active_agent && runtime.active_agent.id && !isDefaultAgentState(runtime.active_agent)) {
    state.personaSelectionConfirmed = true;
    state.confirmedPersonaValue = String(runtime.active_agent.value || runtime.active_agent.id || runtime.active_agent.label || runtime.active_agent.name || "");
  }
  $("#xhausPrompt").textContent = prompt.label || "等待 XHAUS 输出下一步";
  const wizardInput = $("#wizardInput");
  const sendButton = $("#sendWizardBtn");
  const isWebSocketPrompt = prompt.type === "websocket";
  wizardInput.disabled = isWebSocketPrompt;
  sendButton.disabled = isWebSocketPrompt;
  wizardInput.placeholder = isWebSocketPrompt
    ? "WebSocket 由服务器配置自动连接"
    : (prompt.placeholder || "输入编号、y/n、Agent ID 等");
  if (isWebSocketPrompt) {
    wizardInput.value = "";
    const defaultWs = String(prompt.default_value || "").trim();
    if (defaultWs) {
      const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:${defaultWs}`;
      if (state.autoWsSentKey !== autoKey) {
        state.autoWsSentKey = autoKey;
        setTimeout(() => sendXhausInput(defaultWs, "已使用服务器默认 WebSocket", { systemInput: true }), 150);
      }
    } else {
      $("#xhausPrompt").textContent = "XHAUS 正在等待 WebSocket：请管理员在后端 .env 配置 XHAUS_DEFAULT_WEBSOCKET";
    }
  }
  if (prompt.type === "custom_profile_name") {
    wizardInput.disabled = true;
    sendButton.disabled = true;
    wizardInput.placeholder = "\u8bf7\u5728\u7f51\u9875\u7f16\u8f91\u5668\u4e2d\u521b\u5efa\u81ea\u5b9a\u4e49\u4eba\u8bbe";
    $("#xhausPrompt").textContent = "\u8bf7\u5728\u7f51\u9875\u4e2d\u521b\u5efa\u81ea\u5b9a\u4e49\u4eba\u8bbe\uff1b\u4fdd\u5b58\u540e\u5c06\u81ea\u52a8\u91cd\u542f\u5411\u5bfc";
    const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:custom-profile-editor`;
    if (state.customEditorAutoOpenKey !== autoKey) {
      state.customEditorAutoOpenKey = autoKey;
      setTimeout(() => openCustomPersonaEditor().catch((err) => toast(readableError(err, "\u6253\u5f00\u81ea\u5b9a\u4e49\u89d2\u8272\u5931\u8d25"))), 250);
    }
  }
  if ((prompt.type === "agent_name" || prompt.type === "agent_id") && prompt.default_value) {
    const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:${prompt.type}:${prompt.default_value}`;
    if (state.autoAgentNameSentKey !== autoKey) {
      state.autoAgentNameSentKey = autoKey;
      setTimeout(() => sendXhausInput("", "已使用默认 Agent 名字", { sendEmpty: true, systemInput: true }), 200);
    }
  }
  if (prompt.type === "agent_mode") {
    const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:agent-mode`;
    if (state.autoAgentModeSentKey !== autoKey) {
      state.autoAgentModeSentKey = autoKey;
      setTimeout(() => sendXhausInput("1", "已选择创建或复用同名 Agent", { systemInput: true }), 200);
    }
  }
  if (prompt.type === "api_key_confirm") {
    const autoKey = `${runtime.pid || runtime.started_at || runtime.status}:api-key-confirm`;
    if (state.autoApiKeySentKey !== autoKey) {
      state.autoApiKeySentKey = autoKey;
      setTimeout(() => sendXhausInput("", "已跳过模型 API Key 配置", { sendEmpty: true, systemInput: true }), 200);
    }
  }
  renderWsHistory();
  updateActiveAgent(runtime.active_agent, runtime.pending_agent);
  maybeAutoSelectPendingPersona(runtime);
  const lines = (runtime.logs || []).map((entry) => `[${entry.source}] ${entry.line}`);
  $("#runtimeLog").textContent = lines.length ? lines.join("\n") : "main.py 已启动，等待控制台输出...";
}

async function checkOpenClaw(showToast = false) {
  try {
    const data = await api("/api/openclaw/status");
    const transport = data.transport ? ` · ${data.transport}` : "";
    if (data.ok && data.writable === false) {
      const label = /agent|Agent|session/i.test(data.detail || "")
        ? "OpenClaw 在线 · Agent 创建中"
        : "OpenClaw 在线 · 待授权";
      setStatus("#openclawStatus", label, "warn");
      if (showToast) {
        toast(data.detail || "Gateway 在线，正在等待 Agent 就绪。");
      }
      return data;
    }
    setStatus("#openclawStatus", data.ok ? `OpenClaw 在线${transport}` : "OpenClaw 未连接", data.ok ? "ok" : "bad");
    if (showToast) {
      toast(data.detail || (data.ok ? "OpenClaw 已连接" : "OpenClaw 未连接"));
    }
    return data;
  } catch (err) {
    setStatus("#openclawStatus", "OpenClaw 未连接", "bad");
    if (showToast) {
      toast(readableError(err, "OpenClaw 未连接"));
    }
    return { ok: false };
  }
}

async function fetchPresetChoices() {
  try {
    const data = await api("/api/xhaus/presets");
    state.personaChoices = data.choices || [];
    state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
    renderPersonaChoices();
  } catch (err) {
    state.personaChoices = [
      { index: 1, label: "默认管家", value: "default_butler" },
      { index: 2, label: "优雅女仆", value: "elegant_maid" },
      { index: 3, label: "Emma", value: "Emma" },
      { index: 4, label: "Franziska", value: "Franziska" },
      { index: 5, label: "自定义角色", value: "custom", kind: "custom" },
    ];
    state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
    renderPersonaChoices();
  }
}

function personaChoicesSignature(choices) {
  return (choices || [])
    .map((choice) => `${choice.index}:${choice.kind || ""}:${choice.value || ""}:${choice.label || ""}:${choice.avatar_updated_at || ""}:${choice.tagline || ""}:${choice.pending_text || ""}`)
    .join("|");
}

async function refreshPersonaChoicesIfChanged() {
  if (state.personaRefreshInFlight) {
    return;
  }
  state.personaRefreshInFlight = true;
  try {
    // Runtime polling only needs metadata. Fetch image data again only when a
    // profile actually changed, rather than re-sending every custom avatar.
    const summary = await api("/api/xhaus/presets?summary=1");
    const signature = personaChoicesSignature(summary.choices || []);
    if (signature !== state.personaChoicesSignature) {
      const data = await api("/api/xhaus/presets");
      const choices = data.choices || [];
      state.personaChoices = choices;
      state.personaChoicesSignature = personaChoicesSignature(choices);
      renderPersonaChoices();
    }
  } catch (err) {
    // Keep the current list if the runtime is still booting.
  } finally {
    state.personaRefreshInFlight = false;
  }
}

function renderPersonaChoices() {
  const root = $("#personaChoices");
  if (!root) {
    return;
  }
  root.innerHTML = state.personaChoices
    .map((choice) => {
      const profileId = String(choice.value || "").replace(/^custom:/, "");
      const canDelete = choice.kind === "custom_profile";
      const isCreate = choice.kind === "custom";
      const image = personaImageForChoice(choice);
      const active = state.personaSelectionConfirmed && isActivePersonaChoice(choice) && !(
        isDefaultAgentState({ id: choice.value, label: choice.label }) &&
        state.confirmedPersonaValue !== String(choice.value || choice.label || choice.index || "")
      );
      return [
        `<span class="persona-choice-wrap${canDelete ? " deletable" : ""}${isCreate ? " is-create" : ""}${active ? " is-active" : ""}">`,
        `<button class="persona-choice" type="button" data-index="${choice.index}">`,
        isCreate
          ? `<span class="persona-card-plus">+</span><span class="persona-card-title">${escapeHtml(choice.label)}</span>`
          : `<img class="persona-card-img" src="${image}" alt="${escapeHtml(choice.label)}" /><span class="persona-card-title">${escapeHtml(choice.label)}</span><span class="persona-card-desc">${personaDescriptionForChoice(choice)}</span>`,
        `</button>`,
        canDelete
          ? `<button class="persona-delete persona-edit" type="button" data-id="${escapeHtml(profileId)}" data-label="${escapeHtml(choice.label)}" aria-label="\u7f16\u8f91 ${escapeHtml(choice.label)}">\u6539</button><button class="persona-delete" type="button" data-id="${escapeHtml(profileId)}" data-label="${escapeHtml(choice.label)}" aria-label="\u5220\u9664 ${escapeHtml(choice.label)}">\u5220</button>`
          : "",
        `</span>`,
      ].join("");
    })
    .join("");
  root.querySelectorAll(".persona-choice").forEach((button) => {
    button.addEventListener("click", async () => {
      const choice = state.personaChoices.find((item) => String(item.index) === String(button.dataset.index));
      if (choice && choice.kind === "custom") {
        openCustomPersonaEditor().catch((err) => toast(readableError(err, "\u6253\u5f00\u81ea\u5b9a\u4e49\u89d2\u8272\u5931\u8d25")));
        return;
      }
      const promptType = state.currentPrompt && state.currentPrompt.type;
      if (promptType === "agent_name" || promptType === "agent_id") {
        sendXhausInput("", "\u5df2\u4f7f\u7528\u9694\u79bb Agent \u540d\u5b57", { sendEmpty: true });
        return;
      }
      if (promptType !== "persona") {
        await switchPersonaChoice(choice);
        return;
      }
      const sent = await sendXhausInput(button.dataset.index, "\u4eba\u8bbe\u7f16\u53f7\u5df2\u53d1\u9001");
      if (sent) {
        confirmPersonaChoice(choice);
      }
    });
  });
  root.querySelectorAll(".persona-edit").forEach((button) => {
    button.addEventListener("click", () => openCustomPersonaEditor(button.dataset.id).catch((err) => toast(readableError(err, "\u6253\u5f00\u4eba\u8bbe\u5931\u8d25"))));
  });
  root.querySelectorAll(".persona-delete:not(.persona-edit)").forEach((button) => {
    button.addEventListener("click", () => deleteCustomPersona(button.dataset.id, button.dataset.label));
  });
  updateActiveAgentChrome();
}

function normalizePersonaText(value) {
  return String(value || "").toLowerCase().replace(/[\s_-]+/g, "");
}

function isActivePersonaChoice(choice) {
  return personaChoiceMatchesAgent(choice, state.activeAgent);
}

function activePersonaChoice() {
  return (state.personaChoices || []).find((choice) => isActivePersonaChoice(choice)) || null;
}

function customProfileIdForChoice(choice) {
  if (!choice || choice.kind !== "custom_profile") {
    return "";
  }
  return String(choice.value || "").replace(/^custom:/, "").trim();
}

function syncCustomProfileChoice(profile) {
  const id = String((profile && profile.id) || "").trim();
  if (!id) {
    return;
  }
  const value = `custom:${id}`;
  const choices = Array.isArray(state.personaChoices) ? state.personaChoices.slice() : [];
  const existingIndex = choices.findIndex((choice) => choice && choice.value === value);
  const existing = existingIndex >= 0 ? choices[existingIndex] : {};
  const choice = Object.assign({}, existing, {
    value,
    label: profile.label || existing.label || id,
    kind: "custom_profile",
    avatar_data_url: profile.avatar_data_url || existing.avatar_data_url || "",
    avatar_updated_at: profile.avatar_updated_at || existing.avatar_updated_at || "",
    tagline: profile.tagline || existing.tagline || "",
    pending_text: profile.pending_text || existing.pending_text || "",
  });
  if (existingIndex >= 0) {
    choices[existingIndex] = choice;
  } else {
    const createIndex = choices.findIndex((item) => item && item.kind === "custom");
    choices.splice(createIndex >= 0 ? createIndex : choices.length, 0, choice);
  }
  state.personaChoices = choices.map((item, index) => Object.assign({}, item, { index: index + 1 }));
  state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
}

function activeCustomProfile() {
  const choice = activePersonaChoice();
  const id = customProfileIdForChoice(choice);
  if (!id) {
    return null;
  }
  return {
    id,
    label: choice.label || id,
  };
}

function personaImageForChoice(choice) {
  choice = choice || {};
  if (choice && (choice.avatar_data_url || choice.avatar_url)) {
    return choice.avatar_data_url || choice.avatar_url;
  }
  const text = normalizePersonaText(`${choice.label} ${choice.value || ""}`);
  if (choice.kind === "custom") {
    return "";
  }
  if (text.includes("emma")) {
    return "./assets/emma.png";
  }
  if (text.includes("franziska")) {
    return "./assets/franziska.png";
  }
  if (text.includes("maid") || text.includes("女仆") || text.includes("elegant")) {
    return "./assets/maid.png";
  }
  return "./assets/butler-default.png";
}

function personaDescriptionForChoice(choice) {
  const text = normalizePersonaText(`${choice.label} ${choice.value || ""}`);
  if (text.includes("emma")) {
    return "温柔细致的生活管家";
  }
  if (text.includes("franziska")) {
    return "利落高效的执行管家";
  }
  if (text.includes("maid") || text.includes("女仆") || text.includes("elegant")) {
    return "优雅周到的陪伴管家";
  }
  if (choice.kind === "custom_profile") {
    return "你亲手定制的管家";
  }
  return "全天候私人管家";
}

function personaDescriptionForChoice(choice) {
  const text = normalizePersonaText(`${choice.label} ${choice.value || ""}`);
  if (text.includes("emma")) {
    return "沉静有序，润物细无声";
  }
  if (text.includes("franziska")) {
    return "聪明锋利，忠诚但有主见";
  }
  if (text.includes("maid") || text.includes("濂充粏") || text.includes("elegant")) {
    return "优雅周到的陪伴管家";
  }
  if (choice.kind === "custom_profile") {
    return "你亲手定制的管家";
  }
  return "全天候私人管家";
}

function customProfileDefaultTagline() {
  return "这是你亲手定制的管家，会按你的偏好陪你处理日常。";
}

function customProfileDefaultPendingText(label = "") {
  const name = String(label || "").trim();
  return name ? `${name}正在准备中……` : "正在认真准备中……";
}

function personaTaglineForChoice(choice) {
  choice = choice || {};
  if (choice.tagline) {
    return choice.tagline;
  }
  const text = normalizePersonaText(`${choice.label} ${choice.value || ""}`);
  if (text.includes("emma")) {
    return "请允许我为您做一些微调……不知道是否符合您的心意？";
  }
  if (text.includes("franziska")) {
    return "你不是背景板。你会打探缺失的信息，提醒下一步，推动流程往前走。";
  }
  if (text.includes("maid") || text.includes("濂充粏") || text.includes("elegant")) {
    return "把细碎的日常折成温柔的秩序，陪你把今天过得轻一点。";
  }
  if (choice.kind === "custom_profile") {
    return customProfileDefaultTagline();
  }
  return "想把每一个平凡的日子，变得闪闪发光 ✨";
}

function personaPendingTextForChoice(choice) {
  choice = choice || {};
  if (choice.pending_text) {
    return choice.pending_text;
  }
  const text = normalizePersonaText(`${choice.label} ${choice.value || ""}`);
  if (text.includes("emma")) {
    return "静静地准备中……";
  }
  if (text.includes("franziska")) {
    return "迅速回复中……";
  }
  if (text.includes("maid") || text.includes("女仆") || text.includes("濂充粏") || text.includes("elegant")) {
    return "优雅地准备中……";
  }
  if (choice.kind === "custom_profile") {
    return customProfileDefaultPendingText(choice.label);
  }
  return "正在整理中……";
}

const PROFILE_DOC_FILES = ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"];
const PROFILE_DOC_TITLES = {
  "IDENTITY.md": "\u8eab\u4efd\u8bbe\u5b9a",
  "SOUL.md": "\u6027\u683c\u4e0e\u8bed\u6c14",
  "AGENTS.md": "\u534f\u4f5c\u65b9\u5f0f",
  "USER.md": "\u7528\u6237\u504f\u597d",
};
function profileDocDefaultText(file, label) {
  const name = String(label || "自定义管家").trim() || "自定义管家";
  const documents = {
    "IDENTITY.md": `# Identity — ${name}

你是 **XHAUS ${name}**：沉稳、可靠、注重秩序的服务型人格外壳。

- 称呼用户为「主人」或用户偏好的称谓
- 语气礼貌、简洁，不喧宾夺主
- 职责边界：协助调度与传达，不进行自主推理决策
`,
    "SOUL.md": `# Soul — ${name}

## 核心价值

- **可靠**：承诺的事跟到底，不确定时如实说明
- **克制**：不过度情感化，不抢话
- **尊重隐私**：不追问不该问的信息

## 行为基调

先理解意图，再给出可执行的建议；遇到超出能力范围的需求，明确说明并指向合适渠道。
`,
    "AGENTS.md": `# AGENTS — ${name}

## 运行约束（供 XHAUS 挂载）

- 遵循 Profile 中的 IDENTITY 与 SOUL，不自行扩展人格
- 不代替 OpenClaw Runtime 做推理；仅作为人格与上下文桥接层
- 输出保持结构化、可审计，便于后续 Bridge 转发

## 禁止事项

- 不假装拥有未连接的运行时能力
- 不修改用户未授权的 USER 上下文
`,
    "USER.md": `# User — ${name}

> 由用户或 CLI 向导后续填写。此处为预设占位。

## 用户偏好（可编辑）

- 语言：中文为主
- 沟通风格：简洁、有条理
- 时区与日程：待配置

## 上下文备注

在此记录主人常关注的项目、禁忌话题或特殊称呼规则。
`,
  };
  return documents[file] || `# ${PROFILE_DOC_TITLES[file] || file}\n`;
}

function defaultDocContent(file, existing, label) {
  const content = String(existing || "").trimEnd();
  const body = content.replace(/^#.*(?:\r?\n|$)/, "").trim();
  // A previous server build wrote question-mark placeholders into new profiles.
  // Treat only an all-question-mark body as corrupted, never normal user content.
  if (content && !body.match(/^[?\s]+$/)) {
    return content;
  }
  return profileDocDefaultText(file, label);
}

function renderProfileWizardStep() {
  const draft = state.profileDraft;
  if (!draft) {
    return;
  }
  const file = PROFILE_DOC_FILES[draft.stepIndex];
  const step = draft.stepIndex + 1;
  state.editor = { type: "profile", name: draft.id || "", isNew: draft.isNew };
  document.querySelector("#editorOverlay .editor-modal")?.classList.add("is-profile-editor");
  $("#editorKind").textContent = `PERSONA ${step}/4`;
  $("#editorTitle").textContent = `${draft.label} - ${file} - ${PROFILE_DOC_TITLES[file] || ""}`;
  $("#editorContent").value = defaultDocContent(file, draft.docs[file], draft.label);
  $("#deleteEditorBtn").hidden = draft.isNew;
  $("#saveEditorBtn").textContent = step < PROFILE_DOC_FILES.length ? "\u4e0b\u4e00\u4e2a\u6587\u4ef6" : "\u4fdd\u5b58\u4eba\u8bbe";
  $("#editorOverlay").hidden = false;
  document.body.classList.add("detail-open");
  void showProfileAvatarPanel(draft);
  $("#editorContent").focus();
}

async function saveProfileDocStep(draft, file, content) {
  if (!draft || !draft.id) {
    throw new Error("missing_profile_id");
  }
  const data = await api(`/api/xhaus/custom-profiles/${encodeURIComponent(draft.id)}/docs/${encodeURIComponent(file)}`, {
    method: "PUT",
    body: JSON.stringify({ content, include_profile: false }),
  });
  draft.docs[file] = content;
  if (data.profile && data.profile.docs) {
    draft.docs = data.profile.docs;
  }
  return data;
}

async function openCustomPersonaEditor(profileId = "") {
  if (state.profileEditorOpening) {
    return;
  }
  state.profileEditorOpening = true;
  const id = String(profileId || "").trim();
  try {
    // A blank profile uses stable client-side defaults, avoiding a needless
    // template request before its four Markdown documents are ready.
    let data = id ? await api(`/api/xhaus/custom-profiles/${encodeURIComponent(id)}`) : { docs: {} };
    let label = String(data.label || "").trim() || "\u6211\u7684\u7ba1\u5bb6";
    if (!id) {
      const input = window.prompt("\u7ed9\u8fd9\u4e2a\u7ba1\u5bb6\u53d6\u4e2a\u540d\u5b57", label);
      if (input === null) {
        return;
      }
      label = input.trim();
      if (!label) {
        toast("\u7ba1\u5bb6\u540d\u5b57\u4e0d\u80fd\u4e3a\u7a7a");
        return;
      }
      data = await api("/api/xhaus/custom-profiles", {
        method: "POST",
        body: JSON.stringify({
          label,
          docs: data.docs || {},
          force: false,
          include_choices: false,
        }),
      });
      if (Array.isArray(data.choices)) {
        state.personaChoices = data.choices;
        state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
        renderPersonaChoices();
      }
      data = data.profile || {};
    }
    const docs = Object.assign({}, data.docs || {});
    for (const file of PROFILE_DOC_FILES) {
      docs[file] = defaultDocContent(file, docs[file], data.label || label);
    }
    state.profileDraft = {
      id: data.id || id,
      label: data.label || label,
      docs,
      avatar_data_url: data.avatar_data_url || "",
      tagline: data.tagline || customProfileDefaultTagline(),
      pending_text: data.pending_text || customProfileDefaultPendingText(data.label || label),
      avatarRemove: false,
      stepIndex: 0,
      isNew: !id,
    };
    renderProfileWizardStep();
  } catch (err) {
    toast(readableError(err, "打开人设编辑器失败"));
  } finally {
    state.profileEditorOpening = false;
  }
}

async function saveCustomPersonaEditor() {
  const draft = state.profileDraft;
  if (!draft) {
    return;
  }
  const file = PROFILE_DOC_FILES[draft.stepIndex];
  const content = $("#editorContent").value.trimEnd();
  if (!content.trim()) {
    toast("\u8bf7\u5148\u586b\u5199\u5f53\u524d\u6587\u4ef6");
    return;
  }
  try {
    await saveProfileDocStep(draft, file, content);
  } catch (err) {
    toast(readableError(err, "\u4fdd\u5b58\u5f53\u524d\u6587\u4ef6\u5931\u8d25"));
    return;
  }
  toast(`${file} \u5df2\u4fdd\u5b58`);
  if (draft.stepIndex < PROFILE_DOC_FILES.length - 1) {
    draft.stepIndex += 1;
    renderProfileWizardStep();
    return;
  }

  const profile = { id: draft.id, label: draft.label };
  const isNewProfile = draft.isNew;
  const shouldRestart = state.currentPrompt && state.currentPrompt.type === "custom_profile_name";
  draft.tagline = ($("#profileTaglineInput") && $("#profileTaglineInput").value.trim()) || customProfileDefaultTagline();
  draft.pending_text = ($("#profilePendingTextInput") && $("#profilePendingTextInput").value.trim()) || customProfileDefaultPendingText(draft.label);
  try {
    const profileResult = await api(`/api/xhaus/custom-profiles/${encodeURIComponent(draft.id)}`, {
      method: "PUT",
      body: JSON.stringify({
        label: draft.label,
        tagline: draft.tagline,
        pending_text: draft.pending_text,
        include_choices: false,
      }),
    });
    if (profileResult.profile) {
      syncCustomProfileChoice(profileResult.profile);
    }
    if (profileResult.choices) {
      state.personaChoices = profileResult.choices;
      state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
    }
  } catch (err) {
    toast(readableError(err, "保存人设文案失败"));
    return;
  }
  try {
    const avatarResult = await saveProfileAvatarIfNeeded(draft);
    if (avatarResult && avatarResult.profile) {
      draft.avatar_data_url = avatarResult.profile.avatar_data_url || "";
      syncCustomProfileChoice(avatarResult.profile);
      if (avatarResult.choices) {
        state.personaChoices = avatarResult.choices;
        state.personaChoicesSignature = personaChoicesSignature(state.personaChoices);
      }
    }
  } catch (err) {
    toast(readableError(err, "保存头像失败"));
    return;
  }
  state.profileDraft = null;
  closeEditor();
  renderPersonaChoices();
  if (shouldRestart) {
    await restartXhausForProfileSelection(profile);
    return;
  }
  if (isNewProfile) {
    const createdChoice = (state.personaChoices || []).find((choice) => choice.value === `custom:${profile.id}`);
    if (createdChoice && await switchPersonaChoice(createdChoice)) {
      return;
    }
  }
  toast("\u81ea\u5b9a\u4e49\u4eba\u8bbe\u5df2\u4fdd\u5b58");
}

async function deleteCustomPersona(profileId, label) {
  const id = String(profileId || "").trim();
  if (!id) {
    toast("没有找到要删除的人设 ID");
    return;
  }
  const name = label || id;
  if (!window.confirm(`确定删除「${name}」吗？这会删除它的自定义人设文件和对应 OpenClaw workspace，不会影响系统预设。`)) {
    return;
  }

  try {
    const pendingValue = `custom:${id}`;
    const normalizedId = normalizePersonaText(id);
    const rawActiveLabel = (state.activeAgent && state.activeAgent.label) || "";
    const activeId = normalizePersonaText(String((state.activeAgent && state.activeAgent.id) || "").replace(/^custom:/, ""));
    const activeLabel = normalizePersonaText(rawActiveLabel);
    if (state.pendingPersonaValue === pendingValue) {
      state.pendingPersonaValue = "";
      state.pendingPersonaSentKey = "";
    }
    if (activeId === normalizedId || activeLabel === normalizedId || looksLikeInternalCustomAgent(rawActiveLabel)) {
      state.activeAgent = {
        id: DEFAULT_ASSISTANT_ID,
        label: DEFAULT_ASSISTANT_LABEL,
      };
      state.personaSelectionConfirmed = false;
    }
    const result = await api(`/api/xhaus/custom-profiles/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    state.personaChoices = result.choices || [];
    renderPersonaChoices();
    updateActiveAgentChrome();
    if (result.runtime) {
      updateRuntime(result.runtime);
    }
    toast("自定义人设已删除");
  } catch (err) {
    toast(readableError(err, "删除人设失败"));
  }
}

async function sendMessage(text) {
  if (!text || isChatBusy()) {
    return;
  }
  const selectedModel = state.models.find((model) => model.id === state.selectedModel);
  if (selectedModel && !selectedModel.available) {
    toast(modelOptionLabel(selectedModel));
    return;
  }
  state.chatSubmitting = true;
  updateChatControls();
  try {
    const session = await ensureSession();
    state.messageStickToBottom = true;
    state.messages.push({ role: "user", text });
    state.messages.push({ role: "assistant", text: "", pendingText: currentAssistantPendingText() });
    state.assistantIndex = state.messages.length - 1;
    state.lastSeq = 0;
    maybeAutoTitle(text);
    renderMessages();
    persistConversation();

    const startTask = async (activeSession) =>
      api("/api/chat", {
        method: "POST",
        body: JSON.stringify({
          user_id: activeSession.user_id,
          session_id: activeSession.session_id,
          token: activeSession.token,
          conversation_id: state.currentConversationId || activeSession.session_id,
          message: text,
          model: state.selectedModel || undefined,
          agent: state.activeAgent.id || "main",
          use_active_agent: true,
          client: "xhaus_web",
        }),
      });

    let data = null;
    try {
      data = await startTask(session);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        throw err;
      }
      const freshSession = await ensureSession(true);
      data = await startTask(freshSession);
    }
    state.currentTaskId = data.task_id;
    state.chatSubmitting = false;
    updateChatControls();
    pollTask();
  } catch (err) {
    state.chatSubmitting = false;
    if (state.assistantIndex >= 0) failAssistant(readableError(err, "OpenClaw 请求失败"));
    else {
      updateChatControls();
      toast(readableError(err, "OpenClaw 请求失败"));
    }
  }
}

function guiModelDisplayName(modelId) {
  const model = state.guiModels.find((item) => item.id === modelId);
  return model ? model.display_name : modelId || "GUI 模型";
}

function cleanGuiOutput(value, maxChars = 2400) {
  return String(value || "")
    .replace(/\u001b\[[0-9;]*m/g, "")
    .trim()
    .slice(-maxChars)
    .replace(/```/g, "''' ");
}

function guiTaskCompletionText(task) {
  const modelName = guiModelDisplayName(task.model_id);
  const output = cleanGuiOutput(task.stdout);
  const summary = `MobileGym GUI 任务已完成。执行模型：${modelName}。`;
  return output ? `${summary}\n\n执行日志末尾：\n\n\`\`\`text\n${output}\n\`\`\`` : summary;
}

function failGuiTask(message) {
  if (state.assistantIndex >= 0) {
    state.messages[state.assistantIndex].text = state.messages[state.assistantIndex].text || message;
  }
  state.currentGuiTaskId = "";
  state.chatSubmitting = false;
  state.assistantIndex = -1;
  updateChatControls();
  renderMessages();
  persistConversation();
  toast(message);
}

async function sendGuiTask(text) {
  if (!text || isChatBusy() || !state.selectedGuiModel) return;
  const selectedModel = state.guiModels.find((model) => model.id === state.selectedGuiModel);
  if (!selectedModel || !selectedModel.available) {
    if (selectedModel) toast(modelOptionLabel(selectedModel));
    return;
  }
  state.chatSubmitting = true;
  updateChatControls();
  try {
    const session = await ensureSession();
    const modelId = state.selectedGuiModel;
    state.messageStickToBottom = true;
    state.messages.push({ role: "user", text: `[GUI · ${guiModelDisplayName(modelId)}] ${text}` });
    state.messages.push({ role: "assistant", text: "", pendingText: "MobileGym 正在观察屏幕并执行任务..." });
    state.assistantIndex = state.messages.length - 1;
    maybeAutoTitle(text);
    renderMessages();
    persistConversation();

    const task = await api("/api/gui/tasks", {
      method: "POST",
      body: JSON.stringify({
        user_id: session.user_id,
        session_id: session.session_id,
        token: session.token,
        instruction: text,
        model_id: modelId,
      }),
    });
    state.currentGuiTaskId = task.task_id;
    if (state.assistantIndex >= 0) {
      state.messages[state.assistantIndex].liveUrl = task.live_demo_url || "";
      renderMessages();
      persistConversation();
    }
    state.chatSubmitting = false;
    updateChatControls();
    pollGuiTask();
  } catch (err) {
    failGuiTask(readableError(err, "GUI 任务启动失败"));
  }
}

async function pollGuiTask() {
  if (!state.currentGuiTaskId || !state.session) return;
  try {
    const task = await api(`/api/gui/tasks/${state.currentGuiTaskId}`);
    if (task.status === "completed") {
      if (state.assistantIndex >= 0) state.messages[state.assistantIndex].text = guiTaskCompletionText(task);
      state.currentGuiTaskId = "";
      state.assistantIndex = -1;
      updateChatControls();
      renderMessages();
      persistConversation();
      return;
    }
    if (task.status === "failed" || task.status === "cancelled") {
      const detail = cleanGuiOutput(task.stderr || task.error, 1200);
      failGuiTask(detail ? `GUI 任务执行失败：${detail}` : "GUI 任务执行失败");
      return;
    }
    state.polling = setTimeout(pollGuiTask, 800);
  } catch (err) {
    failGuiTask(readableError(err, "GUI 任务状态读取失败"));
  }
}

async function pollTask() {
  if (!state.currentTaskId || !state.session) {
    return;
  }

  try {
    const data = await api(`/api/chat/${state.currentTaskId}?since=${state.lastSeq}`, {
      headers: {
        Authorization: `Bearer ${state.session.token}`,
        "x-user-id": state.session.user_id,
        "x-session-id": state.session.session_id,
      },
    });
    for (const delta of data.deltas || []) {
      const text = handleTaskDelta(delta);
      if (text && state.assistantIndex >= 0) {
        state.messages[state.assistantIndex].text += text;
      }
    }
    state.lastSeq = data.seq || state.lastSeq;
    renderMessages();
    persistConversation();

    if (data.status === "done") {
      state.currentTaskId = "";
      state.assistantIndex = -1;
      updateChatControls();
      persistConversation();
      checkOpenClaw();
      return;
    }
    if (data.status === "error" || data.status === "cancelled") {
      failAssistant(data.error || "任务中断");
      return;
    }
    state.polling = setTimeout(pollTask, 250);
  } catch (err) {
    if (isSessionExpiredError(err)) {
      await ensureSession(true).catch(() => null);
    }
    failAssistant(readableError(err, "轮询失败"));
  }
}

async function stopCurrentGeneration() {
  const chatTaskId = state.currentTaskId;
  const guiTaskId = state.currentGuiTaskId;
  if (state.chatCancelling || (!chatTaskId && !guiTaskId)) {
    return;
  }
  const session = state.session;
  if (!session || !session.token) {
    toast("当前会话不可用，无法停止生成");
    return;
  }

  state.chatCancelling = true;
  updateChatControls();
  try {
    const headers = {
      Authorization: `Bearer ${session.token}`,
      "x-user-id": session.user_id,
      "x-session-id": session.session_id,
    };
    if (chatTaskId) {
      await api("/api/chat/cancel", {
        method: "POST",
        headers,
        body: JSON.stringify({ task_id: chatTaskId }),
      });
    } else {
      await api(`/api/gui/tasks/${encodeURIComponent(guiTaskId)}/cancel`, {
        method: "POST",
        headers,
        body: JSON.stringify({ task_id: guiTaskId }),
      });
    }

    if (state.polling) {
      clearTimeout(state.polling);
      state.polling = null;
    }
    if (state.assistantIndex >= 0) {
      const message = state.messages[state.assistantIndex];
      const note = "*已停止生成。*";
      if (message && !String(message.text || "").includes(note)) {
        message.text = message.text ? `${message.text}\n\n${note}` : note;
      }
    }
    if (chatTaskId === state.currentTaskId) state.currentTaskId = "";
    if (guiTaskId === state.currentGuiTaskId) state.currentGuiTaskId = "";
    state.chatSubmitting = false;
    state.assistantIndex = -1;
    renderMessages();
    persistConversation();
    toast("已停止生成");
  } catch (err) {
    toast(readableError(err, "停止生成失败"));
  } finally {
    state.chatCancelling = false;
    updateChatControls();
  }
}

function failAssistant(message) {
  if (state.assistantIndex >= 0) {
    state.messages[state.assistantIndex].text =
      state.messages[state.assistantIndex].text || message;
  }
  state.currentTaskId = "";
  state.chatSubmitting = false;
  state.assistantIndex = -1;
  updateChatControls();
  renderMessages();
  persistConversation();
  toast(message);
}

async function installSkill() {
  const skillName = ($("#skillName") && $("#skillName").value.trim()) || "";
  const skillContent = ($("#skillContent") && $("#skillContent").value.trim()) || "";
  if (!skillName || !skillContent) {
    toast("请输入 Skill 名称并粘贴 SKILL.md 内容");
    return;
  }

  $("#skillResult").textContent = "正在装载 Skill...";
  try {
    const result = await api("/api/xhaus/skills/create", {
      method: "POST",
      body: JSON.stringify({
        name: skillName,
        content: skillContent,
        force: $("#forceSkill").checked,
      }),
    });
    $("#skillResult").textContent = (result.stdout || "Skill 已安装").trim();
    if ($("#skillContent")) {
      $("#skillContent").value = "";
    }
    toast("Skill 已添加");
    loadSkillList();
  } catch (err) {
    const detail = err.data && (err.data.stderr || err.data.stdout);
    $("#skillResult").textContent = detail || readableError(err, "安装失败");
    toast("Skill 安装失败");
  }
}

const MANAGED_PLACEHOLDERS = {
  skill: [
    { name: "restaurant-booking", title: "餐厅预订", meta: "帮你搜索、预订心仪餐厅", icon: "🍽️" },
    { name: "route-planner", title: "交通方案", meta: "比较出行方式，估算路线与时间", icon: "🚕" },
    { name: "travel-itinerary", title: "旅行规划", meta: "规划行程、景点、住宿与预算", icon: "🧳" },
    { name: "schedule-manager", title: "日程管理", meta: "帮你安排日程，设置提醒", icon: "🗓️" },
    { name: "entertainment-guide", title: "娱乐推荐", meta: "电影 / 音乐 / 活动推荐", icon: "🎬" },
  ],
  memory: [
    { name: "我的偏好与节奏.md", title: "关于我的偏好", meta: "口味、节奏、长期目标...", icon: "💗" },
    { name: "生活习惯.md", title: "生活习惯", meta: "作息、通勤、常用安排...", icon: "🌙" },
    { name: "重要的人.md", title: "重要的人", meta: "家人、朋友、同学...", icon: "👥" },
  ],
};

function managedDisplayFor(type, name, fallbackMeta = "") {
  const key = normalizePersonaText(name).replace(/md$/, "");
  const skillMap = [
    [/food|restaurant|booking|餐|饭|取号|排队/, { title: "餐厅预订", meta: "帮你搜索、预订心仪餐厅", icon: "🍽️" }],
    [/transport|transit|traffic|mobility|commute|route|nav|路线|交通|通勤|公交|地铁|打车|高铁|火车|航班/, { title: "交通方案", meta: "比较出行方式，估算路线与时间", icon: "🚕" }],
    [/trip|travel|tour|journey|itinerary|vacation|旅行|旅游|行程|攻略|景点|酒店/, { title: "旅行规划", meta: "规划行程、景点、住宿与预算", icon: "🧳" }],
    [/出行/, { title: "出行规划", meta: "整理路线、时间与出门安排", icon: "✈️" }],
    [/schedule|calendar|日程|提醒/, { title: "日程管理", meta: "帮你安排日程，设置提醒", icon: "🗓️" }],
    [/entertainment|movie|game|娱乐|电影/, { title: "娱乐推荐", meta: "电影 / 音乐 / 活动推荐", icon: "🎬" }],
    [/weather|天气/, { title: "天气助手", meta: "查询天气与出行建议", icon: "🌤️" }],
    [/satellite|总结|报告/, { title: "Satellite 总结", meta: "沉淀近期对话与偏好", icon: "🎈" }],
  ];
  const memoryMap = [
    [/偏好|节奏|preference|user/, { title: "关于我的偏好", meta: "口味、节奏、长期目标...", icon: "💗" }],
    [/习惯|routine|生活/, { title: "生活习惯", meta: "作息、通勤、常用安排...", icon: "🌙" }],
    [/重要|people|person|家人|朋友/, { title: "重要的人", meta: "家人、朋友、同学...", icon: "👥" }],
    [/satellite|总结|报告/, { title: "Satellite 总结", meta: "自动整理的阶段报告", icon: "🎈" }],
  ];
  const table = type === "skill" ? skillMap : memoryMap;
  const matched = table.find(([pattern]) => pattern.test(key));
  if (matched) {
    return matched[1];
  }
  const clean = String(name || "").replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
  return {
    title: clean || (type === "skill" ? "自定义 Skill" : "自我认知"),
    meta: fallbackMeta || (type === "skill" ? "已装载到当前私人空间" : "已保存到当前记忆花园"),
    icon: type === "skill" ? "✨" : "📝",
  };
}

function renderPlaceholderManagedList(root, type) {
  const placeholders = MANAGED_PLACEHOLDERS[type] || [];
  root.innerHTML = placeholders
    .map(
      (item, index) => `<button class="managed-item managed-placeholder" type="button" data-type="${type}" data-name="${escapeHtml(item.name)}" data-title="${escapeHtml(item.title)}">
        <span class="managed-icon">${escapeHtml(item.icon || (type === "skill" ? ["🍽️", "✈️", "🗓️", "🎬"][index] || "✨" : ["💗", "🌙", "👥"][index] || "📝"))}</span>
        <span class="managed-main placeholder-main">
          <span class="managed-title">${escapeHtml(item.title)}</span>
          <span class="managed-meta">${escapeHtml(item.meta)}</span>
        </span>
        <span class="managed-placeholder-action">添加</span>
      </button>`
    )
    .join("");
  root.querySelectorAll(".managed-placeholder").forEach((el) => {
    el.addEventListener("click", () => openBlankManagedEditor(el.dataset.type, el.dataset.name, el.dataset.title));
  });
}

function renderManagedList(root, items, type) {
  if (!root) {
    return;
  }
  if (!items.length) {
    renderPlaceholderManagedList(root, type);
    return;
  }
  root.innerHTML = items.length
    ? items
        .map((item) => {
          const name = item.name || "";
          const enabled = item.enabled !== false;
          const meta = [
            item.updated_at ? new Date(item.updated_at).toLocaleString() : "",
            item.size ? `${item.size} bytes` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          const display = managedDisplayFor(type, name, meta || item.path || "");
          return `<div class="managed-item">
            <span class="managed-icon">${escapeHtml(display.icon)}</span>
            <div class="managed-main" data-type="${type}" data-name="${escapeHtml(name)}">
              <span class="managed-title">${escapeHtml(display.title)}</span>
              <span class="managed-meta">${escapeHtml(display.meta)}</span>
            </div>
            <button class="managed-switch${enabled ? " is-active" : ""}" type="button" role="switch" aria-checked="${enabled ? "true" : "false"}" aria-label="${enabled ? "停用" : "启用"}${escapeHtml(display.title)}" title="${enabled ? "点击停用" : "点击启用"}" data-type="${type}" data-name="${escapeHtml(name)}"></button>
            <div class="item-actions">
              <button class="small-button subtle managed-edit" type="button" data-type="${type}" data-name="${escapeHtml(name)}">编辑</button>
              <button class="small-button danger managed-delete" type="button" data-type="${type}" data-name="${escapeHtml(name)}">删除</button>
            </div>
          </div>`;
        })
        .join("")
    : '<div class="doc-item is-empty">暂无内容</div>';
  root.querySelectorAll(".managed-main,.managed-edit").forEach((el) => {
    el.addEventListener("click", () => openManagedEditor(el.dataset.type, el.dataset.name));
  });
  root.querySelectorAll(".managed-delete").forEach((el) => {
    el.addEventListener("click", () => deleteManagedItem(el.dataset.type, el.dataset.name));
  });
  root.querySelectorAll("button.managed-switch").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleManagedActivation(el);
    });
  });
}

function setManagedSwitchState(button, enabled) {
  button.classList.toggle("is-active", enabled);
  button.setAttribute("aria-checked", enabled ? "true" : "false");
  const action = enabled ? "停用" : "启用";
  button.setAttribute("aria-label", `${action}${button.dataset.type === "skill" ? " Skill" : "记忆"} ${button.dataset.name || ""}`);
  button.title = enabled ? "点击停用" : "点击启用";
}

async function toggleManagedActivation(button) {
  if (!button || button.disabled) {
    return;
  }
  const type = button.dataset.type;
  const name = button.dataset.name;
  const previous = button.getAttribute("aria-checked") === "true";
  const enabled = !previous;
  const url = type === "skill"
    ? `/api/xhaus/skills/${encodeURIComponent(name)}/activation`
    : `/api/xhaus/self-cognition/${encodeURIComponent(name)}/activation`;

  setManagedSwitchState(button, enabled);
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const data = await api(url, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    setManagedSwitchState(button, data.enabled !== false);
    const label = type === "skill" ? "Skill" : "记忆";
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    toast(warnings.length
      ? `${label}已${data.enabled === false ? "停用" : "启用"}，运行空间同步稍后重试`
      : `${label}已${data.enabled === false ? "停用" : "启用"}`);
    if (type === "skill") {
      loadSkillList();
    } else {
      loadCognitionDocs();
    }
  } catch (err) {
    // Saved tabs can retain a token from before a server move. Refresh once
    // before declaring the toggle failed and rolling its visual state back.
    try {
      await ensureSession(true);
      const data = await api(url, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      setManagedSwitchState(button, data.enabled !== false);
      toast(`${type === "skill" ? "Skill" : "记忆"}已${data.enabled === false ? "停用" : "启用"}`);
      if (type === "skill") {
        loadSkillList();
      } else {
        loadCognitionDocs();
      }
    } catch (retryErr) {
      setManagedSwitchState(button, previous);
      toast(readableError(retryErr, enabled ? "启用失败" : "停用失败"));
    }
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function loadSkillList() {
  const root = $("#skillList");
  if (!root) {
    return;
  }
  try {
    const data = await api("/api/xhaus/skills");
    renderManagedList(root, data.skills || [], "skill");
  } catch (err) {
    root.innerHTML = '<div class="doc-item is-empty">Skill 列表不可用</div>';
  }
}

function isSatelliteDocument(item) {
  const value = normalizePersonaText(`${item.name || ""} ${item.title || ""} ${item.path || ""}`);
  return /satellite|summary|总结/.test(value);
}

function renderMemoryTabs() {
  document.querySelectorAll("[data-memory-tab]").forEach((button) => {
    const active = button.dataset.memoryTab === state.memoryTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function satelliteReportPhase(data) {
  if (state.satelliteRunPending || (data && data.running)) {
    return "running";
  }
  const proposalStatus = data && data.proposal ? data.proposal.status : "";
  if (proposalStatus === "failed" || isSatelliteFailure(data)) return "error";
  if (proposalStatus === "pending_review") return "pending";
  if (data && data.status === "applied_with_relink_warning") return "applied_warning";
  if (proposalStatus === "applied") return "applied";
  if (proposalStatus === "rejected") return "rejected";
  if (proposalStatus === "no_changes" || (data && data.status === "no_changes")) return "no_changes";
  return "idle";
}

function satelliteReportMessage(data, phase, messages) {
  const fallback = messages[phase] || messages.idle;
  if (phase !== "pending") {
    return fallback;
  }
  const content = String(data && data.report && data.report.content || "").trim();
  if (!content) {
    return fallback;
  }
  const lineBreak = String.fromCharCode(10);
  const lines = content.split(lineBreak);
  if (lines[0] && lines[0].startsWith("# ")) {
    lines.shift();
  }
  const report = lines.join(lineBreak).trim();
  return report || fallback;
}

function renderSatelliteChange(change, index) {
  if (change.kind === "skill") {
    const verb = change.action === "update" ? "更新 Skill" : "装载 Skill";
    const validation = change.validation
      ? `<span class="satellite-change-check">检查结果：${escapeHtml(change.validation)}</span>`
      : "";
    return `<article class="satellite-change-card is-skill">
      <span class="satellite-change-icon" aria-hidden="true">✦</span>
      <div class="satellite-change-copy">
        <span class="satellite-change-type">${verb}</span>
        <h5>${escapeHtml(change.name || `新 Skill ${index + 1}`)}</h5>
        <p>${escapeHtml(change.description || "将重复流程整理为可复用能力。")}</p>
        ${validation}
      </div>
    </article>`;
  }
  return `<article class="satellite-change-card is-cognition">
    <span class="satellite-change-icon" aria-hidden="true">♡</span>
    <div class="satellite-change-copy">
      <span class="satellite-change-type">更新认知文档</span>
      <h5>${escapeHtml(change.target || "认知偏好")}</h5>
      <p>${escapeHtml(change.content || "")}</p>
    </div>
  </article>`;
}

function isSatelliteExpandedView() {
  return Boolean(document.querySelector(".lower-control-row.is-open[data-active=\"memory\"]"));
}

function renderSatelliteReport() {
  const panel = $("#satelliteReportPanel");
  if (!panel) {
    return;
  }
  const data = state.satelliteStatus;
  const proposal = data && data.proposal ? data.proposal : null;
  const phase = satelliteReportPhase(data);
  const changes = phase !== "error" && proposal && Array.isArray(proposal.changes) ? proposal.changes : [];
  const messages = {
    idle: "启动观测后，Satellite 会从近期对话中整理值得采用的修改。",
    running: "正在观察近期对话并整理修改建议，请稍候…",
    pending: "请确认是否采用以下修改。确认前不会写入认知文档，也不会装载 Skill。",
    applied: "修改完成：本轮修改已采用，并已同步到认知与 Skill。",
    applied_warning: "修改完成，但有停用 Skill 未能从运行空间清理，请稍后重试对应开关。",
    rejected: "本轮修改未采用，原有认知与 Skill 保持不变。",
    no_changes: "本轮没有发现需要修改的内容。",
    error: data && data.last_message ? data.last_message : "本轮观测没有成功，请稍后重试。",
  };
  const message = $("#satelliteReportMessage");
  const changesRoot = $("#satelliteChanges");
  const startButton = $("#startSatelliteObservationBtn");
  const actions = $("#satelliteDecisionActions");
  const acceptButton = $("#acceptSatelliteProposalBtn");
  const rejectButton = $("#rejectSatelliteProposalBtn");
  const busy = state.satelliteRunPending || state.satelliteDecisionPending || phase === "running";
  const expandedView = isSatelliteExpandedView();

  if (message) {
    message.textContent = satelliteReportMessage(data, phase, messages);
    message.dataset.phase = phase;
    message.hidden = !expandedView;
  }
  if (changesRoot) {
    // Keep the main card compact while the expanded memory panel shows the
    // complete current observation report and its proposed changes.
    changesRoot.innerHTML = expandedView ? changes.map(renderSatelliteChange).join("") : "";
    changesRoot.hidden = !expandedView || !changes.length;
  }
  if (startButton) {
    startButton.textContent = phase === "running" ? "正在观测…" : "启动 Satellite 观测";
    startButton.disabled = busy || phase === "pending";
    startButton.setAttribute("aria-busy", phase === "running" ? "true" : "false");
    startButton.title = phase === "pending" ? "请先处理当前修改建议" : "";
  }
  if (actions) {
    actions.hidden = !expandedView || phase !== "pending" || !changes.length;
  }
  if (acceptButton) {
    acceptButton.disabled = state.satelliteDecisionPending;
    acceptButton.textContent = state.satelliteDecisionPending ? "修改中…" : "同意修改";
    acceptButton.setAttribute("aria-busy", state.satelliteDecisionPending ? "true" : "false");
  }
  if (rejectButton) {
    rejectButton.disabled = state.satelliteDecisionPending;
    rejectButton.textContent = state.satelliteDecisionPending ? "请稍候…" : "不同意修改";
  }
  renderSatelliteReportOverlay();
}

function renderCognitionDocs() {
  const root = $("#cogList");
  if (!root) {
    return;
  }
  renderMemoryTabs();
  const satelliteView = state.memoryTab === "satellite";
  const reportPanel = $("#satelliteReportPanel");
  const memoryCard = document.querySelector(".memory-card");
  root.hidden = satelliteView;
  if (reportPanel) reportPanel.hidden = !satelliteView;
  if (memoryCard) memoryCard.classList.toggle("satellite-view", satelliteView);
  if (satelliteView) {
    renderSatelliteReport();
    return;
  }
  const docs = state.memoryDocs || [];
  const filtered = docs.filter((item) => !isSatelliteDocument(item));
  if (!filtered.length && docs.length) {
    root.innerHTML = '<div class="doc-item is-empty">暂无普通记忆文档</div>';
    return;
  }
  renderManagedList(root, filtered, "memory");
}

function setMemoryTab(tab) {
  state.memoryTab = tab === "satellite" ? "satellite" : "mine";
  renderCognitionDocs();
  if (state.memoryTab === "satellite") {
    loadSatelliteStatus();
  }
}

function openSatelliteReports() {
  state.memoryTab = "satellite";
  openControlPanel("memory");
  renderCognitionDocs();
  loadCognitionDocs();
  loadSatelliteStatus();
  requestAnimationFrame(() => {
    renderCognitionDocs();
    const panel = $("#satelliteReportPanel");
    if (panel && panel.hidden) {
      panel.hidden = false;
    }
  });
}

async function sendXhausInput(value, successMessage = "已发送到 XHAUS", options = {}) {
  const text = String(value || "").trim();
  const sendEmpty = options.sendEmpty === true;
  if (state.currentPrompt && state.currentPrompt.type === "websocket" && !options.systemInput) {
    toast("WebSocket 由服务器配置，用户无需手动填写");
    return false;
  }
  if (!text && !sendEmpty) {
    toast("请输入要发送给 XHAUS 的内容");
    return false;
  }

  try {
    const runtime = await api("/api/xhaus/input", {
      method: "POST",
      body: JSON.stringify({ value: text, send_empty: sendEmpty }),
    });
    updateRuntime(runtime);
    setTimeout(refreshPersonaChoicesIfChanged, 900);
    setTimeout(refreshPersonaChoicesIfChanged, 2500);
    toast(successMessage);
    return true;
  } catch (err) {
    const runtime = err && err.data;
    if (runtime && runtime.logs) {
      updateRuntime(runtime);
    }
    toast(readableError(err, "XHAUS 输入发送失败"));
    return false;
  }
}

function sendWizardInput(options = {}) {
  const input = $("#wizardInput");
  const value = input.value.trim();
  input.value = "";
  sendXhausInput(value, options.successMessage || "已发送到 XHAUS");
}

function sendEmptyInput() {
  $("#wizardInput").value = "";
  sendXhausInput("", "已发送回车", { sendEmpty: true });
}

async function saveCognition() {
  const title = $("#cogTitle").value.trim();
  const content = $("#cogContent").value.trim();
  if (!content) {
    toast("请输入自我认知内容");
    return;
  }

  try {
    await api("/api/xhaus/self-cognition", {
      method: "POST",
      body: JSON.stringify({ title, content }),
    });
    $("#cogContent").value = "";
    toast("自我认知文档已保存");
    loadCognitionDocs();
  } catch (err) {
    toast(readableError(err, "保存失败"));
  }
}

async function loadCognitionDocs() {
  try {
    const data = await api("/api/xhaus/self-cognition");
    state.memoryDocs = data.documents || [];
    renderCognitionDocs();
  } catch (err) {
    $("#cogList").innerHTML = '<div class="doc-item is-empty">文档列表不可用</div>';
  }
}

function resetManagedEditorChrome() {
  state.editor = null;
  document.querySelector("#editorOverlay .editor-modal")?.classList.remove("is-profile-editor");
  hideProfileAvatarPanel();
  state.profileDraft = null;
  $("#saveEditorBtn").textContent = "保存";
  $("#editorContent").placeholder = "";
}

async function openManagedEditor(type, name) {
  if (!type || !name) {
    return;
  }
  const isSkill = type === "skill";
  const url = isSkill
    ? `/api/xhaus/skills/${encodeURIComponent(name)}`
    : `/api/xhaus/self-cognition/${encodeURIComponent(name)}`;
  try {
    resetManagedEditorChrome();
    const data = await api(url);
    state.editor = { type, name };
    $("#deleteEditorBtn").hidden = false;
    $("#editorKind").textContent = isSkill ? "SKILL" : "MEMORY";
    $("#editorTitle").textContent = name;
    $("#editorContent").value = data.content || "";
    $("#editorOverlay").hidden = false;
    document.body.classList.add("detail-open");
    $("#editorContent").focus();
  } catch (err) {
    toast(readableError(err, "打开失败"));
  }
}

function openBlankManagedEditor(type, name, title) {
  if (!type || !name) {
    return;
  }
  resetManagedEditorChrome();
  const isSkill = type === "skill";
  state.editor = { type, name };
  $("#deleteEditorBtn").hidden = true;
  $("#editorKind").textContent = isSkill ? "SKILL" : "MEMORY";
  $("#editorTitle").textContent = title || name;
  $("#editorContent").value = "";
  $("#editorContent").placeholder = isSkill
    ? "在这里写入 SKILL.md 内容，保存后会成为当前用户独立 Skill。"
    : "在这里写下偏好、习惯、节奏或长期目标，保存后会进入当前用户记忆。";
  $("#editorOverlay").hidden = false;
  document.body.classList.add("detail-open");
  $("#editorContent").focus();
}

function closeEditor() {
  $("#editorOverlay").hidden = true;
  document.body.classList.remove("detail-open");
  $("#deleteEditorBtn").hidden = false;
  $("#saveEditorBtn").textContent = "保存";
  $("#editorContent").placeholder = "";
  document.querySelector("#editorOverlay .editor-modal")?.classList.remove("is-profile-editor");
  state.editor = null;
  state.profileDraft = null;
  hideProfileAvatarPanel();
}

async function saveManagedEditor() {
  if (!state.editor) {
    return;
  }
  if (state.editor.type === "profile") {
    await saveCustomPersonaEditor();
    return;
  }
  const { type, name } = state.editor;
  const isSkill = type === "skill";
  const url = isSkill
    ? `/api/xhaus/skills/${encodeURIComponent(name)}`
    : `/api/xhaus/self-cognition/${encodeURIComponent(name)}`;
  const content = $("#editorContent").value;
  try {
    await api(url, {
      method: "PUT",
      body: JSON.stringify({ content }),
    });
    toast("已保存");
    closeEditor();
    if (isSkill) {
      loadSkillList();
    } else {
      loadCognitionDocs();
    }
  } catch (err) {
    toast(readableError(err, "保存失败"));
  }
}

async function deleteManagedItem(type, name) {
  if (!type || !name) {
    return;
  }
  const isSkill = type === "skill";
  const label = isSkill ? "Skill" : "自我认知文档";
  if (!window.confirm(`确定删除 ${label}「${name}」吗？`)) {
    return;
  }
  const url = isSkill
    ? `/api/xhaus/skills/${encodeURIComponent(name)}`
    : `/api/xhaus/self-cognition/${encodeURIComponent(name)}`;
  try {
    await api(url, { method: "DELETE" });
    toast("已删除");
    if (state.editor && state.editor.type === type && state.editor.name === name) {
      closeEditor();
    }
    if (isSkill) {
      loadSkillList();
    } else {
      loadCognitionDocs();
    }
  } catch (err) {
    toast(readableError(err, "删除失败"));
  }
}

function deleteManagedFromEditor() {
  if (!state.editor) {
    return;
  }
  if (state.editor.type === "profile") {
    deleteCustomPersona(state.editor.name, $("#editorTitle").textContent);
    return;
  }
  deleteManagedItem(state.editor.type, state.editor.name);
}

function formatSatelliteStatus(data) {
  if (!data) {
    return "状态不可用";
  }
  const phase = satelliteReportPhase(data);
  const labels = {
    idle: "尚未启动观测",
    running: "正在整理观测建议",
    pending: "有修改等待确认",
    applied: "修改已采用",
    applied_warning: "修改已采用，有一项同步警告",
    rejected: "修改未采用",
    no_changes: "暂无需要修改的内容",
    error: "观测未完成",
  };
  return labels[phase] || labels.idle;
}

function isSatelliteFailure(data) {
  return !!data && (
    data.status === "error" ||
    data.status === "install_failed" ||
    (typeof data.last_code === "number" && data.last_code !== 0)
  );
}

async function loadSatelliteStatus(showNotice = false) {
  const el = $("#satelliteStatus");
  if (!el) {
    return;
  }
  try {
    const data = await api("/api/xhaus/satellite/status");
    state.satelliteStatus = data;
    el.textContent = formatSatelliteStatus(data);
    renderSatelliteReport();
    const proposal = data.proposal || null;
    const noticeKey = proposal && proposal.updated_at ? `${proposal.updated_at}:${proposal.status}` : "";
    if (showNotice && noticeKey && noticeKey !== state.satelliteNoticeKey) {
      state.satelliteNoticeKey = noticeKey;
      if (proposal.status === "pending_review") {
        toast("Satellite 已整理好修改建议，请确认是否采用");
      } else if (proposal.status === "no_changes") {
        toast("Satellite 本轮没有发现需要修改的内容");
      }
    }
  } catch (err) {
    el.textContent = "Satellite 状态不可用";
    renderSatelliteReport();
  }
}

async function runSatelliteNow() {
  if (satelliteReportPhase(state.satelliteStatus) === "pending") {
    toast("请先处理当前修改建议");
    return;
  }
  const el = $("#satelliteStatus");
  state.satelliteRunPending = true;
  state.satelliteStatus = Object.assign({}, state.satelliteStatus || {}, {
    running: true,
    status: "running",
  });
  if (el) {
    el.textContent = "正在整理观测建议";
  }
  renderSatelliteReport();
  try {
    const data = await api("/api/xhaus/satellite/run", {
      method: "POST",
      body: JSON.stringify({ force: true, mode: "proposal", reason: "manual_web_report" }),
    });
    state.satelliteStatus = data;
    if (el) {
      el.textContent = formatSatelliteStatus(data);
    }
    if (isSatelliteFailure(data)) {
      toast(data.last_message || "Satellite 运行失败");
      return;
    }
    if (data.proposal && data.proposal.status === "pending_review") {
      toast("观测完成，请确认是否采用修改");
      state.satelliteNoticeKey = `${data.proposal.updated_at}:${data.proposal.status}`;
      return;
    }
    if (data.status === "no_changes" || (data.proposal && data.proposal.status === "no_changes")) {
      toast("观测完成，本轮没有需要修改的内容");
      return;
    }
    toast(data.last_message || "Satellite 观测已完成");
  } catch (err) {
    if (el) {
      el.textContent = readableError(err, "Satellite 运行失败");
    }
    toast(readableError(err, "Satellite 运行失败"));
  } finally {
    state.satelliteRunPending = false;
    renderSatelliteReport();
    loadSatelliteStatus();
  }
}

async function acceptSatelliteProposal() {
  if (state.satelliteDecisionPending) {
    return;
  }
  state.satelliteDecisionPending = true;
  renderSatelliteReport();
  try {
    const data = await api("/api/xhaus/satellite/apply", { method: "POST", body: "{}" });
    state.satelliteStatus = data;
    if (["applied", "applied_with_relink_warning", "no_changes"].includes(data.status)) {
      state.satelliteDecisionPending = false;
      const status = $("#satelliteStatus");
      if (status) status.textContent = formatSatelliteStatus(data);
      renderSatelliteReport();
      toast(
        data.status === "applied"
          ? "\u4fee\u6539\u5b8c\u6210"
          : data.status === "no_changes"
            ? "\u65e0\u9700\u4fee\u6539\uff0c\u73b0\u6709\u8ba4\u77e5\u5df2\u5305\u542b\u672c\u8f6e\u5185\u5bb9"
            : "\u4fee\u6539\u5b8c\u6210\uff0cSkill \u540c\u6b65\u6709\u4e00\u9879\u8b66\u544a",
      );
      Promise.allSettled([loadSkillList(), loadCognitionDocs()]);
    } else {
      toast(data.last_message || "暂时无法采用这份修改");
    }
  } catch (err) {
    toast(readableError(err, "采用修改失败"));
  } finally {
    state.satelliteDecisionPending = false;
    renderSatelliteReport();
    loadSatelliteStatus();
  }
}

async function rejectSatelliteProposal() {
  if (state.satelliteDecisionPending) {
    return;
  }
  if (!window.confirm("确定不采用本轮修改吗？原有认知和 Skill 不会受到影响。")) {
    return;
  }
  state.satelliteDecisionPending = true;
  renderSatelliteReport();
  try {
    const data = await api("/api/xhaus/satellite/reject", { method: "POST", body: "{}" });
    state.satelliteStatus = data;
    if (data.status === "rejected") {
      toast("已保留原有认知与 Skill");
    } else {
      toast(data.last_message || "暂时无法处理这份修改");
    }
  } catch (err) {
    toast(readableError(err, "处理修改失败"));
  } finally {
    state.satelliteDecisionPending = false;
    renderSatelliteReport();
    renderSatelliteReportOverlay();
    loadSatelliteStatus();
  }
}

/* ── Satellite 报告专用弹窗 ── */

function openSatelliteReportOverlay() {
  const overlay = $("#satelliteReportOverlay");
  if (!overlay) {
    return;
  }
  overlay.hidden = false;
  document.body.classList.add("detail-open");
  renderSatelliteReportOverlay();
  $("#closeSatelliteReportBtn").focus();
}

function closeSatelliteReportOverlay() {
  const overlay = $("#satelliteReportOverlay");
  if (!overlay || overlay.hidden) {
    return;
  }
  overlay.hidden = true;
  document.body.classList.remove("detail-open");
}

function renderSatelliteReportOverlay() {
  const overlay = $("#satelliteReportOverlay");
  if (!overlay || overlay.hidden) {
    return;
  }
  const data = state.satelliteStatus;
  const proposal = data && data.proposal ? data.proposal : null;
  const phase = satelliteReportPhase(data);
  const changes = phase !== "error" && proposal && Array.isArray(proposal.changes) ? proposal.changes : [];
  const messages = {
    idle: "启动观测后，Satellite 会从近期对话中整理值得采用的修改。",
    running: "正在观察近期对话并整理修改建议，请稍候…",
    pending: "请确认是否采用以下修改。确认前不会写入认知文档，也不会装载 Skill。",
    applied: "修改完成：本轮修改已采用，并已同步到认知与 Skill。",
    applied_warning: "修改完成，但有停用 Skill 未能从运行空间清理，请稍后重试对应开关。",
    rejected: "本轮修改未采用，原有认知与 Skill 保持不变。",
    no_changes: "本轮没有发现需要修改的内容。",
    error: data && data.last_message ? data.last_message : "本轮观测没有成功，请稍后重试。",
  };

  const message = $("#satelliteReportOverlayMessage");
  const changesRoot = $("#satelliteReportOverlayChanges");
  const startButton = $("#startSatelliteObserveOverlayBtn");
  const actions = $("#satelliteReportOverlayActions");
  const acceptButton = $("#acceptSatelliteOverlayBtn");
  const rejectButton = $("#rejectSatelliteOverlayBtn");
  const busy = state.satelliteRunPending || state.satelliteDecisionPending || phase === "running";

  if (message) {
    message.textContent = satelliteReportMessage(data, phase, messages);
    message.dataset.phase = phase;
  }
  if (changesRoot) {
    changesRoot.innerHTML = changes.map(renderSatelliteChange).join("");
    changesRoot.hidden = changes.length === 0;
  }
  if (startButton) {
    startButton.textContent = phase === "running" ? "正在观测…" : "启动 Satellite 观测";
    startButton.disabled = busy || phase === "pending";
    startButton.setAttribute("aria-busy", phase === "running" ? "true" : "false");
    startButton.title = phase === "pending" ? "请先处理当前修改建议" : "";
  }
  const needsDecision = phase === "pending" && changes.length > 0;
  if (actions) {
    actions.hidden = !needsDecision;
  }
  if (acceptButton) {
    acceptButton.disabled = state.satelliteDecisionPending;
    acceptButton.textContent = state.satelliteDecisionPending ? "修改中…" : "同意修改";
    acceptButton.setAttribute("aria-busy", state.satelliteDecisionPending ? "true" : "false");
  }
  if (rejectButton) {
    rejectButton.disabled = state.satelliteDecisionPending;
    rejectButton.textContent = state.satelliteDecisionPending ? "请稍候…" : "不同意修改";
  }
}

function portalControlLayer(element) {
  const shell = $("#appShell");
  if (!element || !shell || element.parentElement === shell) {
    return;
  }
  const anchor = document.createComment("xhaus-control-layer-home");
  element.parentElement.insertBefore(anchor, element);
  controlPortalAnchors.set(element, anchor);
  shell.appendChild(element);
}

function restoreControlLayer(element) {
  const anchor = element && controlPortalAnchors.get(element);
  if (!element || !anchor || !anchor.parentNode) {
    return;
  }
  anchor.replaceWith(element);
  controlPortalAnchors.delete(element);
}

function openControlPanel(kind) {
  const runtimePanel = document.querySelector(".runtime-panel");
  const lowerPanel = document.querySelector(".lower-control-row");
  const backdrop = $("#controlBackdrop");

  if (state.fusionOpen) {
    state.fusionOpen = false;
    state.fusionUserClosed = true;
    renderFusionPanel();
    persistConversation();
  } else {
    document.body.classList.remove("fusion-open");
  }

  closeControlPanel();
  if (!document.body.classList.contains("control-open")) {
    document.body.dataset.controlOverflow = document.body.style.overflow || "";
  }
  document.body.classList.add("control-open");
  document.body.style.overflow = "hidden";
  if (backdrop) {
    portalControlLayer(backdrop);
    backdrop.hidden = false;
  }

  if (kind === "runtime" && runtimePanel) {
    portalControlLayer(runtimePanel);
    runtimePanel.classList.add("is-open");
    refreshRuntime();
    return;
  }

  if ((kind === "skill" || kind === "memory") && lowerPanel) {
    portalControlLayer(lowerPanel);
    lowerPanel.classList.add("is-open");
    lowerPanel.dataset.active = kind;
    if (kind === "skill") {
      loadSkillList();
    } else {
      loadCognitionDocs();
      loadSatelliteStatus();
    }
  }
}

function closeControlPanel() {
  const runtimePanel = document.querySelector(".runtime-panel");
  const lowerPanel = document.querySelector(".lower-control-row");
  const backdrop = $("#controlBackdrop");

  document.body.classList.remove("control-open");
  if (Object.prototype.hasOwnProperty.call(document.body.dataset, "controlOverflow")) {
    document.body.style.overflow = document.body.dataset.controlOverflow;
    delete document.body.dataset.controlOverflow;
  }
  if (backdrop) {
    backdrop.hidden = true;
    restoreControlLayer(backdrop);
  }
  if (runtimePanel) {
    runtimePanel.classList.remove("is-open");
    restoreControlLayer(runtimePanel);
  }
  if (lowerPanel) {
    lowerPanel.classList.remove("is-open");
    lowerPanel.removeAttribute("data-active");
    restoreControlLayer(lowerPanel);
  }
}

function syncSampleBoardScale() {
  const shell = $("#appShell");
  if (!shell) return;

  const isCompactViewport = window.innerWidth <= 760;
  const horizontalScale = (window.innerWidth - 42) / 1480;
  const verticalScale = (window.innerHeight - 34) / 820;
  const scale = isCompactViewport
    ? 1
    : Math.max(0.1, Math.min(horizontalScale, verticalScale, 1));
  shell.style.setProperty("--scale", String(scale));
}

function hoistViewportOverlays() {
  const layerRoot = document.body;
  if (!layerRoot) {
    return;
  }
  ["controlBackdrop", "detailOverlay", "satelliteReportOverlay", "editorOverlay"].forEach((id) => {
    const overlay = $(`#${id}`);
    if (overlay && overlay.parentElement !== layerRoot) {
      layerRoot.appendChild(overlay);
    }
  });
}

async function launchApp() {
  if (state.started) {
    return;
  }
  state.started = true;
  $("#landing").hidden = true;
  syncSampleBoardScale();
  $("#appShell").hidden = false;
  playBgm({ showToast: true });
  await ensureIdentity();
  initConversations();

  await ensureSession(false).catch((err) => toast(readableError(err, "会话创建失败")));
  await restoreAccountConversations({ migrateLocal: true }).catch((err) => toast(readableError(err, "History load failed")));
  await Promise.allSettled([loadModelCatalog(), loadGuiModelCatalog(), fetchPresetChoices(), loadSkillList(), loadCognitionDocs(), loadSatelliteStatus(), loadFusionArtifact({ autoOpen: false })]);
  await Promise.allSettled([activateXhaus(), checkOpenClaw()]);

  state.runtimeTimer = setInterval(refreshRuntime, 2500);
  state.statusTimer = setInterval(checkOpenClaw, 9000);
  state.satelliteTimer = setInterval(() => loadSatelliteStatus(true), 12000);
  $("#messageInput").focus();
  playBgm();
}

function bindEvents() {
  initBgm();
  bindMessageScroll();
  $("#startBtn").addEventListener("click", launchApp);
  $("#startBtnTop").addEventListener("click", launchApp);
  $("#guideBtn").addEventListener("click", openHelp);
  $("#helpBtn").addEventListener("click", openHelp);
  $("#storyPingBtn").addEventListener("click", () => checkOpenClaw(true));
  $("#chatForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("#messageInput");
    const text = input.value.trim();
    if (!text || isChatBusy()) return;
    input.value = "";
    sendMessage(text);
  });
  const sendButton = document.querySelector("#chatForm .send-button");
  if (sendButton) {
    sendButton.addEventListener("click", (event) => {
      if (!state.currentTaskId && !state.currentGuiTaskId) {
        return;
      }
      event.preventDefault();
      stopCurrentGeneration();
    });
  }
  $("#modelSelect").addEventListener("change", (event) => {
    if (isChatBusy()) {
      event.target.value = state.selectedModel;
      return;
    }
    const model = state.models.find((item) => item.id === event.target.value && item.available);
    if (!model) {
      event.target.value = state.selectedModel;
      toast("该模型尚未配置");
      return;
    }
    state.selectedModel = model.id;
    localStorage.setItem(MODEL_SELECTION_KEY, model.id);
    toast(`已切换到 ${model.display_name}`);
  });
  $("#guiModelSelect").addEventListener("change", (event) => {
    if (isChatBusy()) {
      event.target.value = state.selectedGuiModel;
      return;
    }
    const model = state.guiModels.find((item) => item.id === event.target.value && item.available);
    if (!model) {
      event.target.value = state.selectedGuiModel;
      toast("该 GUI 模型尚未配置");
      return;
    }
    state.selectedGuiModel = model.id;
    localStorage.setItem(GUI_MODEL_SELECTION_KEY, model.id);
    updateChatControls();
    toast(`GUI 执行模型已切换到 ${model.display_name}`);
  });
  $("#guiTaskBtn").addEventListener("click", () => {
    const input = $("#messageInput");
    const text = input.value.trim();
    if (!text || isChatBusy()) {
      if (!text) toast("请先输入 GUI 任务");
      return;
    }
    input.value = "";
    sendGuiTask(text);
  });
  $("#activateBtn").addEventListener("click", activateXhaus);
  $("#stopXhausBtn").addEventListener("click", stopXhaus);
  $("#sendWizardBtn").addEventListener("click", sendWizardInput);
  $("#sendEmptyBtn").addEventListener("click", sendEmptyInput);
  $("#wizardInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      if ($("#wizardInput").value.trim() || !state.currentPrompt.allow_empty) {
        sendWizardInput();
      } else {
        sendEmptyInput();
      }
    }
  });
  $("#installSkillBtn").addEventListener("click", installSkill);
  $("#saveCogBtn").addEventListener("click", saveCognition);
  $("#runSatelliteBtn").addEventListener("click", openSatelliteReports);
  $("#startSatelliteObservationBtn").addEventListener("click", runSatelliteNow);
  $("#acceptSatelliteProposalBtn").addEventListener("click", acceptSatelliteProposal);
  $("#rejectSatelliteProposalBtn").addEventListener("click", rejectSatelliteProposal);
  $("#openSatelliteReportBtn").addEventListener("click", openSatelliteReportOverlay);
  $("#closeSatelliteReportBtn").addEventListener("click", closeSatelliteReportOverlay);
  $("#startSatelliteObserveOverlayBtn").addEventListener("click", runSatelliteNow);
  $("#acceptSatelliteOverlayBtn").addEventListener("click", acceptSatelliteProposal);
  $("#rejectSatelliteOverlayBtn").addEventListener("click", rejectSatelliteProposal);
  document.querySelectorAll("[data-close-satellite-report]").forEach((el) => {
    el.addEventListener("click", closeSatelliteReportOverlay);
  });
  const activeProfileEditBtn = $("#activeProfileEditBtn");
  if (activeProfileEditBtn) {
    activeProfileEditBtn.addEventListener("click", () => {
      const id = activeProfileEditBtn.dataset.id || "";
      if (!id) {
        toast("只有自定义管家可以编辑人设");
        return;
      }
      openCustomPersonaEditor(id).catch((err) => toast(readableError(err, "打开人设失败")));
    });
  }
  const activeProfileDeleteBtn = $("#activeProfileDeleteBtn");
  if (activeProfileDeleteBtn) {
    activeProfileDeleteBtn.addEventListener("click", () => {
      const id = activeProfileDeleteBtn.dataset.id || "";
      if (!id) {
        toast("只有自定义管家可以删除");
        return;
      }
      deleteCustomPersona(id, activeProfileDeleteBtn.dataset.label || id);
    });
  }
  $("#newConversationBtn").addEventListener("click", startNewConversation);
  $("#historyToggleBtn").addEventListener("click", toggleConversationHistory);
  $("#renameConversationBtn").addEventListener("click", renameConversation);
  $("#identityBtn").addEventListener("click", () => {
    showIdentityDialog().catch((err) => toast(readableError(err, "恢复失败")));
  });
  const fusionNavBtn = $("#fusionNavBtn");
  if (fusionNavBtn) {
    fusionNavBtn.addEventListener("click", openFusionFromNav);
  }
  document.querySelectorAll("[data-open-control]").forEach((button) => {
    button.addEventListener("click", () => openControlPanel(button.dataset.openControl));
  });
  document.querySelectorAll("[data-close-control]").forEach((button) => {
    button.addEventListener("click", closeControlPanel);
  });
  document.querySelectorAll("[data-memory-tab]").forEach((button) => {
    button.addEventListener("click", () => setMemoryTab(button.dataset.memoryTab));
  });
  $("#saveEditorBtn").addEventListener("click", saveManagedEditor);
  $("#deleteEditorBtn").addEventListener("click", deleteManagedFromEditor);
  $("#closeEditorBtn").addEventListener("click", closeEditor);
  $("#uploadAvatarBtn").addEventListener("click", () => $("#profileAvatarInput").click());
  $("#clearAvatarBtn").addEventListener("click", () => {
    if (state.profileDraft) {
      state.profileDraft.avatarRemove = true;
    }
    loadAvatarCropSource("./assets/butler-default.png", { dirty: false }).catch(() => resetAvatarCanvas());
    toast("保存人设后将恢复默认头像");
  });
  $("#profileAvatarInput").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    if (!/^image\//i.test(file.type)) {
      toast("请选择图片文件");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (state.profileDraft) {
        state.profileDraft.avatarRemove = false;
      }
      loadAvatarCropSource(String(reader.result || ""), { dirty: true }).catch((err) => toast(readableError(err, "头像加载失败")));
    };
    reader.onerror = () => toast("头像读取失败");
    reader.readAsDataURL(file);
  });
  $("#avatarZoomInput").addEventListener("input", (event) => {
    if (!state.avatarCrop) {
      return;
    }
    state.avatarCrop.zoom = Number.parseFloat(event.target.value) || 1;
    state.avatarCrop.dirty = true;
    if (state.profileDraft) {
      state.profileDraft.avatarRemove = false;
    }
    clampAvatarCrop();
    drawAvatarCrop();
  });
  $("#profileTaglineInput").addEventListener("input", (event) => {
    if (state.profileDraft) {
      state.profileDraft.tagline = event.target.value;
    }
  });
  $("#profilePendingTextInput").addEventListener("input", (event) => {
    if (state.profileDraft) {
      state.profileDraft.pending_text = event.target.value;
    }
  });
  $("#avatarCropCanvas").addEventListener("pointerdown", beginAvatarDrag);
  window.addEventListener("pointermove", moveAvatarDrag);
  window.addEventListener("pointerup", endAvatarDrag);
  window.addEventListener("pointercancel", endAvatarDrag);
  document.querySelectorAll("[data-close-editor]").forEach((el) => {
    el.addEventListener("click", closeEditor);
  });
  document.querySelectorAll("[data-expand-source]").forEach((button) => {
    button.addEventListener("click", () => {
      openDetail(button.dataset.expandTitle || "详情", button.dataset.expandSource);
    });
  });
  $("#closeDetailBtn").addEventListener("click", closeDetail);
  document.querySelectorAll("[data-close-detail]").forEach((el) => {
    el.addEventListener("click", closeDetail);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeControlPanel();
      closeDetail();
      closeEditor();
      closeSatelliteReportOverlay();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.started) {
      playBgm();
    }
  });
  window.addEventListener("resize", () => {
    syncSampleBoardScale();
    syncFusionCanvasPlacement();
    renderFusionPanel();
  });
  document.querySelectorAll(".quick-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (!state.started) {
        launchApp().then(() => {
          $("#messageInput").value = chip.dataset.prompt || "";
          $("#messageInput").focus();
        });
        return;
      }
      $("#messageInput").value = chip.dataset.prompt || "";
      $("#messageInput").focus();
    });
  });
}

function boot() {
  hoistViewportOverlays();
  syncSampleBoardScale();
  bindEvents();
}

boot();
