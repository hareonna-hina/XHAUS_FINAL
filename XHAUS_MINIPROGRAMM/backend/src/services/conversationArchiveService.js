const fs = require("fs");
const path = require("path");
const identityService = require("./identityService");

const ARCHIVE_FILE = "conversations.json";
const MIGRATION_FILE = "conversations-migration.json";
const MAX_CONVERSATIONS = 80;
const MAX_MESSAGE_LENGTH = 16000;

function archiveFile(userId) {
  return identityService.userPath(userId, "history", ARCHIVE_FILE);
}

function legacyHistoryRoot(userId) {
  return identityService.userPath(userId, "history", "satellite_memory");
}

function migrationFile(userId) {
  return identityService.userPath(userId, "history", MIGRATION_FILE);
}

function readArchive(userId) {
  try {
    const file = archiveFile(userId);
    if (!fs.existsSync(file)) {
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeArchive(userId, conversations) {
  const file = archiveFile(userId);
  const normalized = (conversations || [])
    .filter((item) => item && item.session_id && Array.isArray(item.messages) && item.messages.length)
    .sort((left, right) => Number(right.updated_at || 0) - Number(left.updated_at || 0))
    .slice(0, MAX_CONVERSATIONS);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(normalized, null, 2), "utf8");
  fs.renameSync(temp, file);
  return normalized;
}

function normalizeMessages(messages) {
  return (messages || [])
    .map((item) => {
      const role = String(item && item.role || "").trim();
      const content = String(item && (item.content ?? item.text) || "").slice(0, MAX_MESSAGE_LENGTH);
      if (!role || !content) {
        return null;
      }
      return { role, content };
    })
    .filter(Boolean);
}

function normalizeSession(session) {
  if (!session || !identityService.safeUserId(session.userId) || !session.sessionId) {
    return null;
  }
  const messages = normalizeMessages(session.messages);
  if (!messages.length) {
    return null;
  }
  return {
    session_id: String(session.sessionId),
    agent: String(session.agent || "main"),
    messages,
    created_at: Number(session.createdAt || Date.now()),
    updated_at: Number(session.updatedAt || Date.now()),
  };
}

function parseLegacyDay(file) {
  const date = path.basename(file, ".md");
  const fallbackTime = fs.statSync(file).mtimeMs;
  const text = fs.readFileSync(file, "utf8");
  const messages = [];
  let agent = "main";
  let createdAt = fallbackTime;
  let updatedAt = fallbackTime;
  const entryPattern = /^##\s+([^\r\n]+?)\s+·\s+([^\r\n]+?)\r?\n\s*User:\s*(.*?)\r?\n\s*Assistant:\s*(.*?)(?=\r?\n##\s+|\s*$)/gms;
  let match = entryPattern.exec(text);
  while (match) {
    const time = Date.parse(match[1]);
    const user = String(match[3] || "").trim();
    const assistant = String(match[4] || "").trim();
    if (user || assistant) {
      if (user) messages.push({ role: "user", content: user.slice(0, MAX_MESSAGE_LENGTH) });
      if (assistant) messages.push({ role: "assistant", content: assistant.slice(0, MAX_MESSAGE_LENGTH) });
      agent = String(match[2] || agent).trim() || agent;
      if (!Number.isNaN(time)) {
        createdAt = Math.min(createdAt, time);
        updatedAt = Math.max(updatedAt, time);
      }
    }
    match = entryPattern.exec(text);
  }
  return messages.length ? {
    session_id: `legacy_${date}`,
    title: `网页端历史 · ${date}`,
    agent,
    messages,
    created_at: createdAt,
    updated_at: updatedAt,
  } : null;
}

function migrateLegacyHistory(userId) {
  const marker = migrationFile(userId);
  if (fs.existsSync(marker)) {
    return;
  }
  const legacy = [];
  const root = legacyHistoryRoot(userId);
  if (fs.existsSync(root)) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !/^\d{4}-\d{2}-\d{2}\.md$/.test(entry.name)) {
        continue;
      }
      try {
        const conversation = parseLegacyDay(path.join(root, entry.name));
        if (conversation) legacy.push(conversation);
      } catch (err) {
        console.error("legacy_history_parse_failed", err);
      }
    }
  }
  if (legacy.length) {
    const archived = readArchive(userId);
    const known = new Set(archived.map((item) => item && item.session_id));
    writeArchive(userId, archived.concat(legacy.filter((item) => !known.has(item.session_id))));
  }
  fs.writeFileSync(marker, JSON.stringify({ completed_at: new Date().toISOString() }), "utf8");
}

function upsertSession(session) {
  const next = normalizeSession(session);
  if (!next) {
    return null;
  }
  const archived = readArchive(session.userId);
  const index = archived.findIndex((item) => item && item.session_id === next.session_id);
  if (index >= 0) {
    archived[index] = next;
  } else {
    archived.push(next);
  }
  writeArchive(session.userId, archived);
  return next;
}

function mergeConversations(userId, sessions) {
  migrateLegacyHistory(userId);
  const merged = new Map();
  for (const item of readArchive(userId)) {
    if (item && item.session_id) {
      merged.set(item.session_id, item);
    }
  }
  for (const session of sessions || []) {
    const next = normalizeSession(session);
    if (!next) {
      continue;
    }
    merged.set(next.session_id, next);
    upsertSession(session);
  }
  return Array.from(merged.values())
    .sort((left, right) => Number(right.updated_at || 0) - Number(left.updated_at || 0))
    .slice(0, MAX_CONVERSATIONS);
}

module.exports = {
  mergeConversations,
  migrateLegacyHistory,
  normalizeSession,
  upsertSession,
};
