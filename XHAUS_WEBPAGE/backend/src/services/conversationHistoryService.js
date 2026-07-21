const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const identityService = require("./identityService");
const historyArchive = require("./historyArchiveService");

const ARCHIVE_PREFIX = "archive_";
const MAX_CONVERSATIONS = 30;
const MAX_MESSAGES = 120;

function safeConversationId(value) {
  const id = String(value || "").trim();
  return /^[a-zA-Z0-9_-]{3,120}$/.test(id) ? id : "";
}

function rootFor(userId) {
  return identityService.safeUserId(userId) ? identityService.userPath(userId, "history", "conversations") : "";
}

function fileFor(userId, id) {
  const root = rootFor(userId);
  return root ? path.join(root, `${id}.json`) : "";
}

function text(value, limit = 8000) {
  return String(value || "").replace(/\u0000/g, "").trim().slice(0, limit);
}

function messages(value) {
  return (Array.isArray(value) ? value : []).slice(-MAX_MESSAGES).map((item) => {
    const role = ["user", "assistant", "system"].includes(String(item && item.role || "")) ? String(item.role) : "assistant";
    const content = text(item && (item.text ?? item.content));
    return content ? { role, text: content } : null;
  }).filter(Boolean);
}

function time(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function normalize(value = {}) {
  const id = safeConversationId(value.id || value.conversation_id);
  if (!id || id.startsWith(ARCHIVE_PREFIX)) return null;
  const now = Date.now();
  return { id, title: text(value.title || "Butler chat", 96) || "Butler chat", custom_title: Boolean(value.custom_title || value.customTitle), messages: messages(value.messages), created_at: time(value.created_at || value.createdAt, now), updated_at: time(value.updated_at || value.updatedAt, now), source: "cloud", read_only: false };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { return null; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try { fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8"); fs.renameSync(temp, file); } finally { fs.rmSync(temp, { force: true }); }
}

function summary(value) {
  return { id: value.id, title: value.title, custom_title: Boolean(value.custom_title), created_at: value.created_at, updated_at: value.updated_at, message_count: (value.messages || []).length, source: value.source || "cloud", read_only: Boolean(value.read_only) };
}

function archiveConversation(userId, id) {
  const date = String(id || "").slice(ARCHIVE_PREFIX.length);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const file = path.join(historyArchive.memoryRoot(userId), `${date}.md`);
  if (!fs.existsSync(file)) return null;
  const result = [];
  let pendingUser = "";
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (line.startsWith("User: ")) {
      if (pendingUser) result.push({ role: "user", text: pendingUser });
      pendingUser = text(line.slice(6));
    } else if (line.startsWith("Assistant: ")) {
      if (pendingUser) result.push({ role: "user", text: pendingUser });
      const assistant = text(line.slice(11));
      if (assistant) result.push({ role: "assistant", text: assistant });
      pendingUser = "";
    }
  }
  if (pendingUser) result.push({ role: "user", text: pendingUser });
  const updated = fs.statSync(file).mtimeMs || Date.now();
  return { id, title: `Archived history ${date}`, custom_title: false, messages: result.slice(-MAX_MESSAGES), created_at: updated, updated_at: updated, source: "archive", read_only: true };
}

function getConversation(userId, value) {
  const id = safeConversationId(value);
  if (!id) return null;
  if (id.startsWith(ARCHIVE_PREFIX)) return archiveConversation(userId, id);
  return normalize(readJson(fileFor(userId, id)) || {});
}

function listConversations(userId) {
  const root = rootFor(userId);
  const cloud = root && fs.existsSync(root) ? fs.readdirSync(root).filter((name) => name.endsWith(".json")).map((name) => getConversation(userId, name.slice(0, -5))).filter(Boolean).map(summary) : [];
  const archiveRoot = historyArchive.memoryRoot(userId);
  const archived = fs.existsSync(archiveRoot) ? fs.readdirSync(archiveRoot).filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name)).map((name) => archiveConversation(userId, `${ARCHIVE_PREFIX}${name.slice(0, -3)}`)).filter((item) => item && item.messages.length).map(summary) : [];
  return [...cloud, ...archived].sort((a,b) => b.updated_at - a.updated_at).slice(0, MAX_CONVERSATIONS);
}

function saveConversation(userId, value) {
  const next = normalize(value);
  if (!next) return null;
  const previous = getConversation(userId, next.id);
  if (previous && previous.source === "cloud") next.created_at = previous.created_at;
  next.updated_at = Math.max(Date.now(), next.updated_at);
  const file = fileFor(userId, next.id);
  if (!file) return null;
  writeJson(file, next);
  return next;
}

function deleteConversation(userId, value) {
  const id = safeConversationId(value);
  if (!id || id.startsWith(ARCHIVE_PREFIX)) return false;
  const file = fileFor(userId, id);
  if (!file) return false;
  fs.rmSync(file, { force: true });
  return true;
}

module.exports = { safeConversationId, getConversation, listConversations, saveConversation, deleteConversation };
