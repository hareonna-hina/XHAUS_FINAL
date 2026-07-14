const fs = require("fs");
const path = require("path");
const identityService = require("./identityService");
const {
  ACTIONS_FILE,
  ACTIVATIONS_DIR,
  ACTIVE_CONTEXT_FILE,
  ACTIVE_FILE,
  ARCHIVE_DIR,
  ARTIFACT_FILE,
  COMPONENT_CACHE_FILE,
  CONVERSATIONS_DIR,
  EVENTS_FILE,
  FUSION_DIR,
  FUSION_SCHEMA_VERSION,
  INDEX_FILE,
  MANIFEST_FILE,
  SUMMARY_FILE,
} = require("../fusion/storageSchema");
const { isoNow } = require("../fusion/contracts");
const { safeKey, stableHash } = require("../fusion/validators");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function devSafeUserId(value) {
  const userId = String(value || "").trim();
  return /^u_[a-zA-Z0-9_-]{3,80}$/.test(userId) ? userId : "";
}

function requestUserIdFromContext(context = {}) {
  if (context.userId) {
    return context.userId;
  }
  if (context.auth && context.auth.userId) {
    return context.auth.userId;
  }
  if (context.session && context.session.userId) {
    return context.session.userId;
  }
  if (context.req) {
    return (
      context.req.auth?.userId ||
      context.req.body?.user_id ||
      context.req.query?.user_id ||
      context.req.headers?.["x-user-id"] ||
      ""
    );
  }
  return "";
}

function resolveUserId(context = {}) {
  const raw = requestUserIdFromContext(context);
  const safe = identityService.safeUserId(raw);
  if (safe) {
    return safe;
  }
  if (process.env.FUSION_DEV_USERS_ROOT) {
    return devSafeUserId(raw);
  }
  return "";
}

function resolveConversationId(context = {}) {
  return (
    context.conversationId ||
    context.conversation_id ||
    context.req?.body?.conversation_id ||
    context.req?.query?.conversation_id ||
    context.sessionId ||
    context.session_id ||
    context.req?.body?.session_id ||
    context.req?.headers?.["x-session-id"] ||
    "default"
  );
}

function resolveFusionUserWorkspace(context = {}) {
  const userId = resolveUserId(context);
  if (!userId) {
    const error = new Error("invalid_fusion_user");
    error.code = "invalid_fusion_user";
    throw error;
  }

  const devUsersRoot = process.env.FUSION_DEV_USERS_ROOT
    ? path.resolve(process.env.FUSION_DEV_USERS_ROOT)
    : "";
  const userRoot = devUsersRoot ? path.join(devUsersRoot, userId) : identityService.userPath(userId);
  const fusionRoot = path.join(userRoot, FUSION_DIR);
  return {
    userId,
    userRoot,
    fusionRoot,
  };
}

function conversationKey(conversationId) {
  return safeKey(conversationId, "conversation");
}

function artifactKey(artifactId) {
  return safeKey(artifactId, `fusion_${stableHash(artifactId || Date.now())}`);
}

function activationIdFor(artifactId, date = new Date()) {
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  return `${stamp}_${artifactKey(artifactId)}`;
}

async function atomicWriteFile(file, content) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.promises.writeFile(tmp, content, "utf8");
  await fs.promises.rename(tmp, file);
}

async function atomicWriteJson(file, value) {
  await atomicWriteFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

function readJsonSafe(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) {
      return { value: fallback, error: null };
    }
    return { value: JSON.parse(fs.readFileSync(file, "utf8")), error: null };
  } catch (err) {
    return {
      value: fallback,
      error: {
        file,
        message: err && err.message ? err.message : "json_parse_failed",
      },
    };
  }
}

async function appendNdjson(file, value) {
  ensureDir(path.dirname(file));
  await fs.promises.appendFile(file, `${JSON.stringify(value)}\n`, "utf8");
}

async function ensureWorkspace(context = {}) {
  const workspace = resolveFusionUserWorkspace(context);
  ensureDir(workspace.userRoot);
  ensureDir(workspace.fusionRoot);
  ensureDir(path.join(workspace.fusionRoot, CONVERSATIONS_DIR));
  ensureDir(path.join(workspace.fusionRoot, ARCHIVE_DIR));

  const manifestFile = path.join(workspace.fusionRoot, MANIFEST_FILE);
  const existing = readJsonSafe(manifestFile, null).value;
  const now = isoNow();
  const manifest = Object.assign(
    {
      schema_version: FUSION_SCHEMA_VERSION,
      user_id: workspace.userId,
      created_at: now,
      updated_at: now,
    },
    existing && typeof existing === "object" ? existing : {},
    {
      schema_version: FUSION_SCHEMA_VERSION,
      user_id: workspace.userId,
      updated_at: now,
    },
  );
  await atomicWriteJson(manifestFile, manifest);

  const contextFile = path.join(workspace.fusionRoot, ACTIVE_CONTEXT_FILE);
  if (!fs.existsSync(contextFile)) {
    await atomicWriteFile(contextFile, "# App Fusion Context\n\nNo active Fusion artifact.\n");
  }
  return workspace;
}

function conversationPaths(workspace, conversationId) {
  const key = conversationKey(conversationId);
  const dir = path.join(workspace.fusionRoot, CONVERSATIONS_DIR, key);
  return {
    key,
    dir,
    indexFile: path.join(dir, INDEX_FILE),
    activeFile: path.join(dir, ACTIVE_FILE),
    activationsDir: path.join(dir, ACTIVATIONS_DIR),
  };
}

function activationPaths(conversation, activationId) {
  const dir = path.join(conversation.activationsDir, safeKey(activationId, "activation"));
  return {
    id: path.basename(dir),
    dir,
    artifactFile: path.join(dir, ARTIFACT_FILE),
    eventsFile: path.join(dir, EVENTS_FILE),
    componentCacheFile: path.join(dir, COMPONENT_CACHE_FILE),
    summaryFile: path.join(dir, SUMMARY_FILE),
    actionsFile: path.join(dir, ACTIONS_FILE),
  };
}

async function ensureConversation(workspace, conversationId) {
  const paths = conversationPaths(workspace, conversationId);
  ensureDir(paths.dir);
  ensureDir(paths.activationsDir);
  if (!fs.existsSync(paths.indexFile)) {
    await atomicWriteJson(paths.indexFile, {
      conversation_id: String(conversationId || ""),
      conversation_key: paths.key,
      artifacts: [],
      updated_at: isoNow(),
    });
  }
  return paths;
}

function readActiveContext(workspace) {
  const file = path.join(workspace.fusionRoot, ACTIVE_CONTEXT_FILE);
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  } catch (err) {
    return "";
  }
}

async function writeActiveContext(workspace, content) {
  await atomicWriteFile(path.join(workspace.fusionRoot, ACTIVE_CONTEXT_FILE), String(content || ""));
}

module.exports = {
  activationIdFor,
  activationPaths,
  appendNdjson,
  artifactKey,
  atomicWriteFile,
  atomicWriteJson,
  conversationKey,
  conversationPaths,
  ensureConversation,
  ensureDir,
  ensureWorkspace,
  readActiveContext,
  readJsonSafe,
  resolveConversationId,
  resolveFusionUserWorkspace,
  resolveUserId,
  writeActiveContext,
};
