const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const PROJECT_ROOT = path.resolve(BACKEND_ROOT, "..");
const RUNTIME_ROOT = path.resolve(process.env.XHUAS_SERVER_RUNTIME_ROOT || path.join(PROJECT_ROOT, "server_runtime"));
const IDENTITIES_DIR = path.join(RUNTIME_ROOT, "identities");
const INDEX_FILE = path.join(IDENTITIES_DIR, "index.json");
const USERS_ROOT = path.join(RUNTIME_ROOT, "users");
const WEB_RUNTIME_ROOT = path.resolve(process.env.XHUAS_WEB_RUNTIME_ROOT || path.join(PROJECT_ROOT, "..", "XHUAS_WEBPAGE", "server_runtime"));
const WEB_INDEX_FILE = path.join(WEB_RUNTIME_ROOT, "identities", "index.json");
const WEB_USERS_ROOT = path.join(WEB_RUNTIME_ROOT, "users");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readIndexFile(file) {
  try {
    if (!fs.existsSync(file)) {
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function readIndex() {
  return readIndexFile(INDEX_FILE);
}

function readWebIndex() {
  return readIndexFile(WEB_INDEX_FILE);
}

function writeIndex(index) {
  ensureDir(IDENTITIES_DIR);
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), "utf8");
}

function safeUserId(value) {
  const userId = String(value || "").trim();
  return /^u_[a-zA-Z0-9_-]{8,80}$/.test(userId) ? userId : "";
}

function validIdentity(item) {
  return item && safeUserId(item.user_id) ? item : null;
}

function userRoot(userId) {
  const id = safeUserId(userId);
  if (!id) {
    return "";
  }
  const webRoot = path.join(WEB_USERS_ROOT, id);
  try {
    if (fs.statSync(webRoot).isDirectory()) {
      return webRoot;
    }
  } catch (err) {
    // The identity was created by the mini program and has no web directory yet.
  }
  return path.join(USERS_ROOT, id);
}

function requestUserId(req) {
  return safeUserId(req.headers["x-user-id"] || req.body?.user_id || req.query?.user_id);
}

function normalizeBindCode(rawCode) {
  return String(rawCode || "").trim().toUpperCase().replace(/\s+/g, "");
}

function verifyIdentity(userId, rawCode) {
  const id = safeUserId(userId);
  const code = normalizeBindCode(rawCode);
  if (!id || !code) {
    return null;
  }
  const index = readIndex();
  const item = validIdentity(index[code]) || validIdentity(readWebIndex()[code]);
  if (!item || item.user_id !== id) {
    return null;
  }
  const next = Object.assign({}, item, {
    bind_code: code,
    last_seen_at: new Date().toISOString(),
  });
  index[code] = next;
  writeIndex(index);
  ensureUserDir(id);
  return next;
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
  const root = userRoot(id);
  ensureDir(root);
  ensureDir(path.join(root, "history"));
  ensureDir(path.join(root, "self_cognition"));
  ensureDir(path.join(root, "skills"));
  ensureDir(path.join(root, "satellite"));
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
  const code = String(rawCode || "").trim().toUpperCase().replace(/\s+/g, "");
  const index = readIndex();
  // A recovery code issued by the web console is the source of truth. Copy its
  // identity into the mini-program index while keeping the user files in place.
  const item = validIdentity(readWebIndex()[code]) || validIdentity(index[code]);
  if (!item) {
    return null;
  }
  const next = Object.assign({}, item, {
    bind_code: code,
    last_seen_at: new Date().toISOString(),
  });
  index[code] = next;
  writeIndex(index);
  ensureUserDir(next.user_id);
  return next;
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
  if (!found) {
    const webIndex = readWebIndex();
    for (const code of Object.keys(webIndex)) {
      if (webIndex[code] && webIndex[code].user_id === id) {
        found = Object.assign({}, webIndex[code], { bind_code: code });
        index[code] = found;
        break;
      }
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
