const api = require("./apiService");

const LEGACY_CONVERSATIONS_KEY = "xhaus_conversations_v2";
const CONVERSATIONS_KEY_PREFIX = "xhaus_conversations_v3";
const ACTIVE_CONVERSATION_KEY_PREFIX = "xhaus_active_conversation_id_v3";
const MAX_CONVERSATIONS = 80;

function nowIso() {
  return new Date().toISOString();
}

function makeId() {
  return `conv_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function currentUserId() {
  const identity = api.getIdentity && api.getIdentity();
  return identity && identity.user_id ? String(identity.user_id) : "";
}

function storageKey(prefix, userId) {
  return `${prefix}:${encodeURIComponent(userId || "anonymous")}`;
}

function conversationsKey() {
  return storageKey(CONVERSATIONS_KEY_PREFIX, currentUserId());
}

function activeConversationKey() {
  return storageKey(ACTIVE_CONVERSATION_KEY_PREFIX, currentUserId());
}

function legacyConversationsForUser(userId) {
  if (!userId) {
    return [];
  }
  try {
    const legacy = wx.getStorageSync(LEGACY_CONVERSATIONS_KEY);
    if (!Array.isArray(legacy)) {
      return [];
    }
    return legacy.filter((conversation) => (
      conversation && conversation.session && String(conversation.session.user_id || "") === userId
    ));
  } catch (err) {
    return [];
  }
}

function readAll() {
  try {
    const key = conversationsKey();
    const list = wx.getStorageSync(key);
    if (Array.isArray(list)) {
      return list;
    }

    // Legacy clients stored all accounts together. Only move rows whose session
    // belongs to the currently restored identity into its new private bucket.
    const migrated = legacyConversationsForUser(currentUserId());
    if (migrated.length) {
      wx.setStorageSync(key, migrated);
    }
    return migrated;
  } catch (err) {
    return [];
  }
}

function writeAll(list) {
  const normalized = (list || [])
    .filter((item) => item && item.id)
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, MAX_CONVERSATIONS);
  try {
    wx.setStorageSync(conversationsKey(), normalized);
  } catch (err) {
    console.error("conversation_save_failed", err);
  }
  return normalized;
}

function summarize(messages) {
  const user = (messages || []).find((item) => item.role === "user" && item.text);
  return user ? String(user.text).slice(0, 28) : "新的对话";
}

function labelForAgent(agentId) {
  const value = String(agentId || "").toLowerCase();
  if (value === "main" || value === "default_butler") return "默认管家";
  if (value === "elegant_maid") return "优雅女仆";
  if (value === "emma") return "Emma";
  if (value === "franziska") return "Franziska";
  return String(agentId || "默认管家");
}

function toLocalConversation(item) {
  const sessionId = String(item && (item.session_id || item.sessionId) || "").trim();
  if (!sessionId) {
    return null;
  }
  const messages = (item.messages || [])
    .map((message, index) => {
      const role = String(message && message.role || "").trim();
      const text = String(message && (message.text ?? message.content) || "").trim();
      return role && text ? { id: `remote_${sessionId}_${index}`, role, text } : null;
    })
    .filter(Boolean);
  if (!messages.length) {
    return null;
  }
  const updated = Number(item.updated_at || item.updatedAt || Date.now());
  const created = Number(item.created_at || item.createdAt || updated);
  const agentId = String(item.agent || item.agentId || "default_butler");
  return {
    id: `remote_${sessionId}`,
    remoteSessionId: sessionId,
    title: String(item.title || summarize(messages)),
    agentId,
    agentLabel: labelForAgent(agentId),
    agentAvatar: "",
    agentHeroImage: "",
    session: null,
    messages,
    createdAt: new Date(created).toISOString(),
    updatedAt: new Date(updated).toISOString(),
  };
}

function createConversation({ session, agentId, agentLabel, agentAvatar, agentHeroImage } = {}) {
  const id = makeId();
  const time = nowIso();
  const conversation = {
    id,
    title: "新的对话",
    agentId: agentId || "default_butler",
    agentLabel: agentLabel || "默认管家",
    agentAvatar: agentAvatar || "",
    agentHeroImage: agentHeroImage || "",
    session: session || null,
    messages: [],
    createdAt: time,
    updatedAt: time,
  };
  writeAll([conversation].concat(readAll()));
  setActiveId(id);
  return clone(conversation);
}

function getConversation(id) {
  const item = readAll().find((conversation) => conversation.id === id);
  return item ? clone(item) : null;
}

function listConversations() {
  return readAll().map((item) => ({
    id: item.id,
    title: item.title || summarize(item.messages),
    agentId: item.agentId || "default_butler",
    agentLabel: item.agentLabel || item.agentId || "默认管家",
    messageCount: (item.messages || []).length,
    updatedAt: item.updatedAt || item.createdAt || "",
    preview: summarize(item.messages),
  }));
}

function saveConversation(conversation) {
  if (!conversation || !conversation.id) {
    return null;
  }
  const list = readAll();
  const next = Object.assign({}, conversation, {
    title: conversation.title || summarize(conversation.messages),
    updatedAt: nowIso(),
  });
  const index = list.findIndex((item) => item.id === next.id);
  if (index >= 0) {
    list[index] = next;
  } else {
    list.unshift(next);
  }
  writeAll(list);
  setActiveId(next.id);
  return clone(next);
}

function deleteConversation(id) {
  writeAll(readAll().filter((item) => item.id !== id));
  if (getActiveId() === id) {
    setActiveId("");
  }
}

function clearAll() {
  writeAll([]);
  setActiveId("");
}

function mergeServerConversations(items) {
  const remote = (items || []).map(toLocalConversation).filter(Boolean);
  if (!remote.length) {
    return 0;
  }
  const local = readAll();
  const remoteIds = new Set(remote.map((item) => item.id));
  writeAll(remote.concat(local.filter((item) => !remoteIds.has(item.id))));
  return remote.length;
}

function syncFromServer() {
  return api.listServerConversations()
    .then((response) => mergeServerConversations((response && response.data && response.data.conversations) || []));
}

function setActiveId(id) {
  try {
    wx.setStorageSync(activeConversationKey(), id || "");
  } catch (err) {
    // Ignore storage failures.
  }
}

function getActiveId() {
  try {
    return wx.getStorageSync(activeConversationKey()) || "";
  } catch (err) {
    return "";
  }
}

module.exports = {
  clearAll,
  createConversation,
  deleteConversation,
  getActiveId,
  getConversation,
  listConversations,
  mergeServerConversations,
  saveConversation,
  setActiveId,
  syncFromServer,
};
