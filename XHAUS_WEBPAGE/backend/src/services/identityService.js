const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { PROJECT_ROOT } = require("./projectPaths");

const RUNTIME_ROOT = path.resolve(process.env.XHUAS_SERVER_RUNTIME_ROOT || path.join(PROJECT_ROOT, "server_runtime"));
const IDENTITIES_DIR = path.join(RUNTIME_ROOT, "identities");
const INDEX_FILE = path.join(IDENTITIES_DIR, "index.json");
const USERS_ROOT = path.join(RUNTIME_ROOT, "users");
const DEFAULT_MEMORY_MARKER = ".default-memory-seeded";
const DEFAULT_SELF_COGNITION_DOCS = [
  {
    name: "我的偏好与节奏.md",
    content: "# 我的偏好与节奏\n\n> 默认记忆模板。这里可以记录口味、节奏、长期目标和偏好。\n",
  },
  {
    name: "生活习惯.md",
    content: "# 生活习惯\n\n> 默认记忆模板。这里可以记录作息、通勤、常用安排和日常节奏。\n",
  },
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function hasNormalSelfCognitionDoc(dir) {
  try {
    if (!fs.existsSync(dir)) {
      return false;
    }
    return fs.readdirSync(dir).some((name) => {
      const lower = name.toLowerCase();
      return lower.endsWith(".md") && !name.startsWith("Satellite-") && !lower.endsWith(".bak");
    });
  } catch (err) {
    return false;
  }
}

function seedDefaultSelfCognition(dir) {
  try {
    ensureDir(dir);
    const markerFile = path.join(dir, DEFAULT_MEMORY_MARKER);
    if (fs.existsSync(markerFile) || hasNormalSelfCognitionDoc(dir)) {
      return;
    }
    for (const doc of DEFAULT_SELF_COGNITION_DOCS) {
      const file = path.join(dir, doc.name);
      if (!fs.existsSync(file)) {
        fs.writeFileSync(file, doc.content, "utf8");
      }
    }
    fs.writeFileSync(markerFile, `${new Date().toISOString()}\n`, "utf8");
  } catch (err) {
    // Memory seeding is best-effort; identity creation must not fail because of it.
  }
}

function readIndex() {
  try {
    if (!fs.existsSync(INDEX_FILE)) {
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function writeIndex(index) {
  ensureDir(IDENTITIES_DIR);
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), "utf8");
}

function normalizeBindCode(rawCode) {
  return String(rawCode || "").trim().toUpperCase().replace(/\s+/g, "");
}

function safeUserId(value) {
  const userId = String(value || "").trim();
  return /^u_[a-zA-Z0-9_-]{8,80}$/.test(userId) ? userId : "";
}

function requestUserId(req) {
  return safeUserId(req.headers["x-user-id"] || req.body?.user_id || req.query?.user_id);
}

function verifyIdentity(userId, rawCode) {
  const id = safeUserId(userId);
  const code = normalizeBindCode(rawCode);
  if (!id || !code) {
    return null;
  }
  const index = readIndex();
  const item = index[code];
  if (!item || item.user_id !== id) {
    return null;
  }
  item.last_seen_at = new Date().toISOString();
  writeIndex(index);
  ensureUserDir(id);
  return item;
}

function generateBindCode(index) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 30; attempt += 1) {
    let code = "";
    const bytes = crypto.randomBytes(6);
    for (const byte of bytes) {
      code += alphabet[byte % alphabet.length];
    }
    if (!index[code]) {
      return code;
    }
  }
  return crypto.randomBytes(5).toString("hex").toUpperCase();
}

function ensureUserDir(userId) {
  const id = safeUserId(userId);
  if (!id) {
    const error = new Error("invalid_user_id");
    error.code = "invalid_user_id";
    throw error;
  }
  const root = path.join(USERS_ROOT, id);
  const selfCognitionDir = path.join(root, "self_cognition");
  ensureDir(root);
  ensureDir(path.join(root, "history"));
  ensureDir(selfCognitionDir);
  ensureDir(path.join(root, "skills"));
  ensureDir(path.join(root, "satellite"));
  seedDefaultSelfCognition(selfCognitionDir);
  return root;
}

function userPath(userId, ...segments) {
  const root = ensureUserDir(userId);
  return path.join(root, ...segments);
}

function createIdentity() {
  const index = readIndex();
  const userId = `u_${crypto.randomUUID().replace(/-/g, "")}`;
  const bindCode = generateBindCode(index);
  const now = new Date().toISOString();
  index[bindCode] = {
    user_id: userId,
    bind_code: bindCode,
    created_at: now,
    last_seen_at: now,
  };
  writeIndex(index);
  ensureUserDir(userId);
  return index[bindCode];
}

function restoreIdentity(rawCode) {
  const code = normalizeBindCode(rawCode);
  const index = readIndex();
  const item = index[code];
  if (!item || !safeUserId(item.user_id)) {
    return null;
  }
  item.last_seen_at = new Date().toISOString();
  writeIndex(index);
  ensureUserDir(item.user_id);
  return item;
}

function touchUser(userId) {
  const id = safeUserId(userId);
  if (!id) {
    return null;
  }
  const index = readIndex();
  let found = null;
  for (const code of Object.keys(index)) {
    if (index[code] && index[code].user_id === id) {
      index[code].last_seen_at = new Date().toISOString();
      found = index[code];
      break;
    }
  }
  if (found) {
    writeIndex(index);
  }
  ensureUserDir(id);
  return found;
}

module.exports = {
  RUNTIME_ROOT,
  USERS_ROOT,
  createIdentity,
  restoreIdentity,
  touchUser,
  verifyIdentity,
  requestUserId,
  safeUserId,
  userPath,
};
