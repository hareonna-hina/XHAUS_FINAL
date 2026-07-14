const fs = require("fs");
const os = require("os");
const path = require("path");
const identityService = require("./identityService");
const { PROJECT_ROOT, XHAUS_ROOT } = require("./projectPaths");

const PROFILE_DOCS = ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"];
const PRESETS_ROOT = path.join(XHAUS_ROOT, "xhaus", "templates", "profiles", "presets");
const PROMPT_CHAR_LIMIT = 14000;

const PRESET_ALIASES = {
  main: "default_butler",
  default: "default_butler",
  default_butler: "default_butler",
  elegant_maid: "elegant_maid",
  emma: "Emma",
  franziska: "Franziska",
};

function normalizeKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeRuntimeAgentId(value) {
  const key = normalizeKey(value);
  return key || "main";
}

function safeSessionPart(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

function buildOpenClawSessionKey({ runtimeAgentId, sessionId }) {
  const agent = normalizeRuntimeAgentId(runtimeAgentId);
  const session = safeSessionPart(sessionId) || "main";
  return `agent:${agent}:xhaus-${session}`;
}

function resolveRuntimeAgentId(session, selectedAgentId = "") {
  return normalizeRuntimeAgentId(
    selectedAgentId ||
      (session && session.agent) ||
      (session && session.runtimeAgent) ||
      process.env.XHAUS_RUNTIME_AGENT_ID ||
      process.env.OPENCLAW_RUNTIME_AGENT_ID ||
      "main",
  );
}

function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function hasProfileDocument(dir) {
  return PROFILE_DOCS.some((name) => fs.existsSync(path.join(dir, name)));
}

function findProfileDir(root, name) {
  if (!root || !name || !fs.existsSync(root)) {
    return "";
  }
  const direct = path.join(root, name);
  if (fs.existsSync(direct) && fs.statSync(direct).isDirectory() && hasProfileDocument(direct)) {
    return direct;
  }

  const key = normalizeKey(name);
  const match = fs
    .readdirSync(root)
    .find((entry) => normalizeKey(entry) === key);
  if (!match) {
    return "";
  }
  const matched = path.join(root, match);
  return fs.statSync(matched).isDirectory() && hasProfileDocument(matched) ? matched : "";
}

function customProfileRoots(userId = "") {
  const roots = [];
  const safeUserId = identityService.safeUserId(userId);
  if (safeUserId) {
    roots.push(identityService.userPath(safeUserId, "profiles"));
  }
  if (process.env.XHAUS_PROFILES_DIR) {
    roots.push(path.resolve(process.env.XHAUS_PROFILES_DIR));
  }
  roots.push(path.join(os.homedir(), ".xhaus", "profiles"));
  roots.push(path.join(PROJECT_ROOT, ".xhaus", "profiles"));
  return Array.from(new Set(roots.filter(Boolean)));
}

function profileLabel(dir, fallback) {
  const meta = readJson(path.join(dir, "preset.meta.json"));
  return String(meta.label || meta.name || fallback || "").trim() || fallback;
}

function readProfileDocuments(dir) {
  const documents = {};
  for (const file of PROFILE_DOCS) {
    const filePath = path.join(dir, file);
    if (!fs.existsSync(filePath)) {
      documents[file] = "";
      continue;
    }
    documents[file] = fs.readFileSync(filePath, "utf8").trim();
  }
  return documents;
}

function resolvePersonaProfile(ref, userId = "") {
  const raw = String(ref || "").trim() || "main";
  const customMatch = raw.match(/^custom:(.+)$/i);
  const requested = customMatch ? customMatch[1].trim() : raw;

  if (customMatch) {
    for (const root of customProfileRoots(userId)) {
      const dir = findProfileDir(root, requested);
      if (dir) {
        return {
          ok: true,
          kind: "custom_profile",
          id: path.basename(dir),
          value: `custom:${path.basename(dir)}`,
          label: profileLabel(dir, requested),
          dir,
          documents: readProfileDocuments(dir),
        };
      }
    }
    return { ok: false, reason: "custom_profile_not_found", id: requested };
  }

  const presetName = PRESET_ALIASES[normalizeKey(requested)] || requested;
  const presetDir = findProfileDir(PRESETS_ROOT, presetName);
  if (presetDir) {
    return {
      ok: true,
      kind: "preset",
      id: path.basename(presetDir),
      value: path.basename(presetDir),
      label: profileLabel(presetDir, path.basename(presetDir)),
      dir: presetDir,
      documents: readProfileDocuments(presetDir),
    };
  }

  for (const root of customProfileRoots(userId)) {
    const dir = findProfileDir(root, requested);
    if (dir) {
      return {
        ok: true,
        kind: "custom_profile",
        id: path.basename(dir),
        value: `custom:${path.basename(dir)}`,
        label: profileLabel(dir, requested),
        dir,
        documents: readProfileDocuments(dir),
      };
    }
  }

  return { ok: false, reason: "profile_not_found", id: requested };
}

function buildPersonaSystemPrompt(profile) {
  if (!profile || !profile.ok) {
    return "";
  }

  const blocks = PROFILE_DOCS
    .map((file) => {
      const content = String(profile.documents[file] || "").trim();
      return content ? `## ${file}\n${content}` : "";
    })
    .filter(Boolean)
    .join("\n\n");

  return [
    `【当前管家 Profile】${profile.label}（${profile.kind}:${profile.id}）`,
    "本轮开始使用以上 Profile 的身份、性格、协作规则和用户认知。必须继承当前会话已有事实与上下文；切换 Profile 只改变表达风格、身份边界和服务方式，不代表重置记忆。",
    blocks,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, PROMPT_CHAR_LIMIT);
}

function personaRefFromActive(active, fallback = "main") {
  if (!active) {
    return fallback;
  }
  return active.value || active.profile || active.id || fallback;
}

module.exports = {
  PROFILE_DOCS,
  buildOpenClawSessionKey,
  buildPersonaSystemPrompt,
  personaRefFromActive,
  resolvePersonaProfile,
  resolveRuntimeAgentId,
};
