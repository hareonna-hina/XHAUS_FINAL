const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const express = require("express");
const sessionService = require("../services/sessionService");
const satelliteService = require("../services/satelliteService");
const identityService = require("../services/identityService");
const conversationHistoryService = require("../services/conversationHistoryService");
const managedActivationService = require("../services/managedActivationService");
const { PROJECT_ROOT, XHAUS_ROOT, SANDBOX_SKILLS_ROOT } = require("../services/projectPaths");
const {
  agentFromChoice,
  getActiveAgent,
  normalizeAgentId,
  setActiveAgent,
  setActiveAgentFromChoice,
} = require("../services/xhausSelection");
const { resolvePersonaProfile } = require("../services/personaProfileService");
const { signToken, verifyToken, TOKEN_TTL_SECONDS } = require("../utils/token");
const { XHAUS_DEFAULT_WEBSOCKET, XHAUS_RUNTIME_AGENT_ID } = require("../config/env");
const { setRuntimeGatewayUrl } = require("../services/openclawClient");
const { sendOk, sendError } = require("../utils/response");

const router = express.Router();

const PYTHON_BIN = process.env.XHAUS_PYTHON || process.env.PYTHON || "python";
const LOG_LIMIT = 180;
const PRESETS_ROOT = path.join(XHAUS_ROOT, "xhaus", "templates", "profiles", "presets");
const PUBLIC_ROOT = path.join(PROJECT_ROOT, "backend", "public");
const PERSONA_GALLERY_DIR = path.join(PUBLIC_ROOT, "assets", "persona-gallery");
const PROFILE_AVATAR_FILE = "avatar.png";
const PROFILE_AVATAR_MAX_BYTES = 900 * 1024;
const PROFILE_TAGLINE_LIMIT = 90;
const PROFILE_PENDING_TEXT_LIMIT = 36;
const PRESET_LABELS = {
  default_butler: "默认管家",
  elegant_maid: "优雅女仆",
};
const PRESET_PRIORITY = ["default_butler", "elegant_maid"];
const PROFILE_DOCS = ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"];
const PROFILE_DOC_HINTS = {
  "IDENTITY.md": "写这个管家是谁，和你的关系、身份边界以及不应做的事。",
  "SOUL.md": "写它的性格、语气、情绪表达和陪伴风格。",
  "AGENTS.md": "写它如何调度出行、餐饮、娱乐、日程等小管家。",
  "USER.md": "写它默认应该记住的你的偏好、禁忌、长期目标。",
};
const BUILTIN_SKILL_NAMES = [
  "entertainment-scout",
  "food-guide",
  "meituan-travel",
  "mobility-planner",
  "sandbox-heartbeat",
  "weather",
];
const BUILTIN_SUPPORT_DIR_NAMES = ["_shared"];
const BUILTIN_SKILLS_ROOT = SANDBOX_SKILLS_ROOT;

function pythonEnv(extra = {}) {
  const baseEnv = Object.assign({}, process.env, extra);
  const skipConsoleChat = Object.prototype.hasOwnProperty.call(baseEnv, "XHAUS_SKIP_CONSOLE_CHAT")
    ? baseEnv.XHAUS_SKIP_CONSOLE_CHAT
    : "0";
  const home = process.env.HOME || process.env.USERPROFILE || "";
  const pathExtras = [
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".local", "bin"),
    path.join(home, ".npm", "bin"),
  ].filter((item) => item && fs.existsSync(item));
  const pathValue = Array.from(new Set([
    ...pathExtras,
    ...String(baseEnv.PATH || process.env.PATH || "").split(path.delimiter).filter(Boolean),
  ])).join(path.delimiter);
  return Object.assign(baseEnv, {
    PATH: pathValue,
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    XHAUS_SKIP_CONSOLE_CHAT: skipConsoleChat,
  });
}

const runtimeStates = new Map();

function createRuntimeState(userId = "") {
  return {
    userId,
    xhausProcess: null,
    xhausStartedAt: null,
    xhausLogs: [],
    xhausLastInput: "",
    xhausExitCode: null,
    xhausExitSignal: null,
    pendingActiveAgent: null,
    autoWizard: null,
    autoWizardBusy: false,
  };
}

function runtimeKeyFromUserId(userId) {
  return identityService.safeUserId(userId) || "__anonymous__";
}

function runtimeState(userId = "") {
  const key = runtimeKeyFromUserId(userId);
  if (!runtimeStates.has(key)) {
    runtimeStates.set(key, createRuntimeState(identityService.safeUserId(userId)));
  }
  return runtimeStates.get(key);
}

function runtimeStateFor(req) {
  return runtimeState(requestUserId(req));
}

function syncActiveAgentFromLine(rt, line) {
  const text = String(line || "");
  const match =
    text.match(/OpenClaw\s+Agent\s*[:?]\s*([a-zA-Z0-9_-]+)/) ||
    text.match(/^\s*Agent\s*[:?]\s*([a-zA-Z0-9_-]+)/) ||
    text.match(/session:\s*agent:([a-zA-Z0-9_-]+)/);
  if (match) {
    const detected = normalizeAgentId(match[1]);
    const pendingBase = rt.pendingActiveAgent ? normalizeAgentId(rt.pendingActiveAgent.id) : "";
    const previousActive = getActiveAgent(rt.userId);
    const previousMatches = previousActive && normalizeAgentId(previousActive.id) === detected;
    const previousLabel = previousMatches && previousActive.label && normalizeAgentId(previousActive.label) !== detected
      ? previousActive.label
      : "";
    setActiveAgent({
      id: detected,
      label: rt.pendingActiveAgent && (detected === pendingBase || detected.startsWith(`${pendingBase}_`))
        ? rt.pendingActiveAgent.label
        : previousLabel || match[1],
      source: "xhaus_summary",
    }, rt.userId);
    rt.pendingActiveAgent = null;
    if (rt.userId) {
      try {
        ensureBuiltinSkillsForUser(rt.userId);
      } catch (err) {
        rt.xhausLogs.push({ time: new Date().toISOString(), source: "system", line: `built-in skill sync warning: ${err.message}` });
      }
    }
    return;
  }

  if (rt.pendingActiveAgent && (text.includes("Bridge") || text.includes("XHAUS") || text.includes("session:"))) {
    const active = rt.pendingActiveAgent;
    setActiveAgent({
      id: isolatedAgentId(rt, active.id),
      label: active.label,
      value: active.value,
      source: active.source,
    }, rt.userId);
    rt.pendingActiveAgent = null;
  }
}

function appendLog(rt, source, chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || "");
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    rt.xhausLogs.push({
      time: new Date().toISOString(),
      source,
      line,
    });
    syncActiveAgentFromLine(rt, line);
  }
  if (rt.xhausLogs.length > LOG_LIMIT) {
    rt.xhausLogs = rt.xhausLogs.slice(-LOG_LIMIT);
  }
  maybeAutoDriveWizard(rt);
}

function isProcessRunning(child) {
  return !!child && child.exitCode === null && child.signalCode === null && !child.killed;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function inferPrompt(logs) {
  const recent = logs.slice(-24).map((entry) => entry.line);

  function contextUntil(index, span = 12) {
    return recent.slice(Math.max(0, index - span), index + 1).join("\n");
  }

  function agentNamePrompt(defaultValue = "") {
    return {
      type: "agent_name",
      label: defaultValue
        ? `XHAUS \u6b63\u5728\u7b49\u5f85 Agent \u540d\u5b57\uff0c\u56de\u8f66\u4f7f\u7528\u9ed8\u8ba4\uff1a${defaultValue}`
        : "XHAUS \u6b63\u5728\u7b49\u5f85 Agent \u540d\u5b57",
      placeholder: defaultValue ? "\u7559\u7a7a\u5e76\u70b9\u201c\u56de\u8f66/\u9ed8\u8ba4\u201d\uff0c\u6216\u8f93\u5165\u81ea\u5b9a\u4e49 Agent \u540d\u5b57" : "\u8f93\u5165 Agent \u540d\u5b57",
      default_value: defaultValue,
      allow_empty: true,
    };
  }

  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const line = recent[index];
    const context = contextUntil(index);

    if (/WebSocket\s*\u5730\u5740[:\uff1a]?/i.test(line)) {
      return {
        type: "websocket",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85 WebSocket \u5730\u5740",
        placeholder: XHAUS_DEFAULT_WEBSOCKET || "\u8bf7\u586b\u5199\u670d\u52a1\u5668 OpenClaw Gateway\uff0c\u4f8b\u5982 wss://xhuas.xyz/openclaw",
        default_value: XHAUS_DEFAULT_WEBSOCKET,
      };
    }

    if (/DeepSeek API Key|API Key/i.test(line)) {
      return {
        type: "api_key_confirm",
        label: "XHAUS \u6b63\u5728\u8be2\u95ee\u662f\u5426\u914d\u7f6e\u6a21\u578b API Key\uff0c\u9ed8\u8ba4\u8df3\u8fc7",
        placeholder: "\u56de\u8f66\u4f7f\u7528\u9ed8\u8ba4 N",
        default_value: "",
        allow_empty: true,
      };
    }

    const agentNameMatch = line.match(/Agent\s*\u540d\u5b57\s*(?:\[([^\]]+)\])?\s*[:\uff1a]?/i);
    if (agentNameMatch) {
      return agentNamePrompt(agentNameMatch[1] || "");
    }

    if (/\u8bf7\u8f93\u5165\u9009\u9879\u7f16\u53f7/i.test(line)) {
      if (/\u521b\u5efa\u65b0\u7684 OpenClaw Agent|\u7ed1\u5b9a\u5df2\u6709 Agent|\u65b0\u5efa Agent|\u9009\u62e9\u8981\u7ed1\u5b9a\u7684 Agent|OpenClaw Agent/i.test(context)) {
        return {
          type: "agent_mode",
          label: "XHAUS \u6b63\u5728\u9009\u62e9 Agent \u914d\u7f6e\u65b9\u5f0f\uff0c\u9ed8\u8ba4\u521b\u5efa\u6216\u590d\u7528\u540c\u540d Agent",
          placeholder: "\u81ea\u52a8\u9009\u62e9 1\uff1a\u65b0\u5efa/\u590d\u7528 Agent",
          default_value: "1",
        };
      }
      if (/Persona Profile|\u9009\u62e9\u89d2\u8272|\u8bf7\u9009\u62e9\u4e00\u4e2a Persona/i.test(context)) {
        return {
          type: "persona",
          label: "XHAUS \u6b63\u5728\u7b49\u5f85\u4eba\u8bbe\u7f16\u53f7",
          placeholder: "\u8f93\u5165\u4eba\u8bbe\u7f16\u53f7\uff0c\u4f8b\u5982 1",
        };
      }
    }

    if (/\u521b\u5efa\u65b0\u7684 OpenClaw Agent|\u7ed1\u5b9a\u5df2\u6709 Agent|\u65b0\u5efa Agent|\u9009\u62e9\u8981\u7ed1\u5b9a\u7684 Agent/i.test(line)) {
      return {
        type: "agent_mode",
        label: "XHAUS \u6b63\u5728\u9009\u62e9 Agent \u914d\u7f6e\u65b9\u5f0f\uff0c\u9ed8\u8ba4\u521b\u5efa\u6216\u590d\u7528\u540c\u540d Agent",
        placeholder: "\u81ea\u52a8\u9009\u62e9 1\uff1a\u65b0\u5efa/\u590d\u7528 Agent",
        default_value: "1",
      };
    }

    if (/Persona Profile|\u9009\u62e9\u89d2\u8272|\u8bf7\u9009\u62e9\u4e00\u4e2a Persona/i.test(line)) {
      return {
        type: "persona",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85\u4eba\u8bbe\u7f16\u53f7",
        placeholder: "\u8f93\u5165\u4eba\u8bbe\u7f16\u53f7\uff0c\u4f8b\u5982 1",
      };
    }

    if (/Agent ID/i.test(line)) {
      return {
        type: "agent_id",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85 Agent ID",
        placeholder: "\u8f93\u5165 OpenClaw Agent ID\uff0c\u4f8b\u5982 emma",
      };
    }

    if (/\u81ea\u5b9a\u4e49\u89d2\u8272\u540d\u79f0/i.test(line)) {
      return {
        type: "custom_profile_name",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85\u81ea\u5b9a\u4e49\u89d2\u8272\u540d\u79f0",
        placeholder: "\u8bf7\u5728\u7f51\u9875\u7f16\u8f91\u5668\u4e2d\u521b\u5efa\u81ea\u5b9a\u4e49\u4eba\u8bbe",
      };
    }

    if (/\u662f\u5426|Y\/n|y\/N|\u8bf7\u8f93\u5165 y|\u8bf7\u8f93\u5165 n/i.test(line)) {
      return {
        type: "confirm",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85\u786e\u8ba4",
        placeholder: "\u8f93\u5165 y \u6216 n",
      };
    }

    if (/\u8bf7\u8f93\u5165|\u5730\u5740[:\uff1a]?$/i.test(line)) {
      return {
        type: "text",
        label: "XHAUS \u6b63\u5728\u7b49\u5f85\u8f93\u5165",
        placeholder: "\u8f93\u5165\u5185\u5bb9\u540e\u53d1\u9001\u5230 main.py",
      };
    }
  }
  return {
    type: "idle",
    label: "\u7b49\u5f85 XHAUS \u8f93\u51fa\u4e0b\u4e00\u6b65",
    placeholder: "\u8f93\u5165\u5185\u5bb9\u540e\u53d1\u9001\u5230 main.py",
    allow_empty: true,
  };
}

function readPresetLabel(presetDir, name) {
  const metaPath = path.join(presetDir, "preset.meta.json");
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (meta && typeof meta.label === "string" && meta.label.trim()) {
        return meta.label.trim();
      }
    } catch (err) {
      // Fall back to generated label.
    }
  }
  return PRESET_LABELS[name] || name.replace(/_/g, " ");
}

function hasProfileDocument(dir) {
  return PROFILE_DOCS.some((file) => fs.existsSync(path.join(dir, file)));
}

function defaultProfileDoc(file, label = "自定义管家") {
  const name = String(label || "自定义管家").trim() || "自定义管家";
  const documents = {
    "IDENTITY.md": `# Identity — ${name}

你是 **XHAUS ${name}**：沉稳、可靠、注重秩序的服务型人格外壳。

- 称呼用户为「主人」或用户偏好的称谓
- 语气礼貌、简洁，不喧宾夺主
- 职责边界：协助调度与传达，不进行自主推理决策`,
    "SOUL.md": `# Soul — ${name}

## 核心价值

- **可靠**：承诺的事跟到底，不确定时如实说明
- **克制**：不过度情感化，不抢话
- **尊重隐私**：不追问不该问的信息

## 行为基调

先理解意图，再给出可执行的建议；遇到超出能力范围的需求，明确说明并指向合适渠道。`,
    "AGENTS.md": `# AGENTS — ${name}

## 运行约束（供 XHAUS 挂载）

- 遵循 Profile 中的 IDENTITY 与 SOUL，不自行扩展人格
- 不代替 OpenClaw Runtime 做推理；仅作为人格与上下文桥接层
- 输出保持结构化、可审计，便于后续 Bridge 转发

## 禁止事项

- 不假装拥有未连接的运行时能力
- 不修改用户未授权的 USER 上下文`,
    "USER.md": `# User — ${name}

> 由用户或 CLI 向导后续填写。此处为预设占位。

## 用户偏好（可编辑）

- 语言：中文为主
- 沟通风格：简洁、有条理
- 时区与日程：待配置

## 上下文备注

在此记录主人常关注的项目、禁忌话题或特殊称呼规则。`,
  };
  return documents[file] || `# ${file.replace(/\.md$/, "")}`;
}

function isCorruptedQuestionMarkProfileDoc(content) {
  const body = String(content || "").replace(/^#.*(?:\r?\n|$)/, "").trim();
  return Boolean(body) && /^[?\s]+$/.test(body);
}

function profileDocContent(file, content, label) {
  const value = String(content || "").trimEnd();
  return !value || isCorruptedQuestionMarkProfileDoc(value) ? defaultProfileDoc(file, label) : value;
}

function readProfileDocs(dir, label = "") {
  const docs = {};
  for (const file of PROFILE_DOCS) {
    const filePath = path.join(dir, file);
    docs[file] = profileDocContent(file, fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "", label);
  }
  return docs;
}

function defaultProfileDocs() {
  const fallbackDir = path.join(PRESETS_ROOT, "default_butler");
  if (fs.existsSync(fallbackDir)) {
    return readProfileDocs(fallbackDir);
  }
  const docs = {};
  for (const file of PROFILE_DOCS) {
    docs[file] = defaultProfileDoc(file, "默认管家");
  }
  return docs;
}

function readProfileMeta(dir, id) {
  const metaPath = path.join(dir, "preset.meta.json");
  try {
    if (fs.existsSync(metaPath)) {
      return JSON.parse(fs.readFileSync(metaPath, "utf8"));
    }
  } catch (err) {
    // Ignore broken metadata and fall back to the directory name.
  }
  return { id, label: id };
}

function profileAvatarPath(dir) {
  return path.join(dir, PROFILE_AVATAR_FILE);
}

function profileAvatarDataUrl(dir) {
  const file = profileAvatarPath(dir);
  try {
    if (!fs.existsSync(file)) {
      return "";
    }
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > PROFILE_AVATAR_MAX_BYTES) {
      return "";
    }
    return `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`;
  } catch (err) {
    return "";
  }
}

function cleanProfileText(value, limit) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function profileMetaPatchFromBody(body = {}) {
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body, "tagline")) {
    patch.tagline = cleanProfileText(body.tagline, PROFILE_TAGLINE_LIMIT);
  }
  if (Object.prototype.hasOwnProperty.call(body, "pending_text")) {
    patch.pending_text = cleanProfileText(body.pending_text, PROFILE_PENDING_TEXT_LIMIT);
  }
  return patch;
}

function saveProfileAvatar(profileDir, rawDataUrl) {
  const value = String(rawDataUrl || "").trim();
  const match = value.match(/^data:image\/(?:png|webp|jpeg|jpg);base64,([a-zA-Z0-9+/=\s]+)$/);
  if (!match) {
    const error = new Error("invalid_avatar_data");
    error.code = "invalid_avatar_data";
    throw error;
  }
  const buffer = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
  if (!buffer.length || buffer.length > PROFILE_AVATAR_MAX_BYTES) {
    const error = new Error("avatar_too_large");
    error.code = "avatar_too_large";
    throw error;
  }
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(profileAvatarPath(profileDir), buffer);
  return new Date().toISOString();
}

function updateProfileMeta(profileDir, id, patch) {
  const previous = readProfileMeta(profileDir, id);
  const now = new Date().toISOString();
  const next = Object.assign({}, previous, patch || {}, {
    id,
    label: String((patch && patch.label) || previous.label || id).trim() || id,
    created_at: previous.created_at || now,
    updated_at: now,
  });
  fs.writeFileSync(path.join(profileDir, "preset.meta.json"), JSON.stringify(next, null, 2), "utf8");
  return next;
}

function listPersonaGallery() {
  try {
    if (!fs.existsSync(PERSONA_GALLERY_DIR)) {
      return [];
    }
    return fs
      .readdirSync(PERSONA_GALLERY_DIR)
      .filter((name) => /\.(png|jpe?g|webp)$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((name, index) => ({
        id: path.basename(name, path.extname(name)),
        label: `图库头像 ${index + 1}`,
        url: `/assets/persona-gallery/${encodeURIComponent(name)}`,
      }));
  } catch (err) {
    return [];
  }
}

function safeProfileDocFile(fileName) {
  const name = path.basename(String(fileName || ""));
  if (!PROFILE_DOCS.includes(name)) {
    const error = new Error("invalid_profile_doc");
    error.code = "invalid_profile_doc";
    throw error;
  }
  return name;
}

function writeProfile(profileDir, id, label, docs, metaPatch = {}) {
  fs.mkdirSync(profileDir, { recursive: true });
  updateProfileMeta(profileDir, id, Object.assign({}, metaPatch, { label: String(label || id).trim() || id }));
  const sourceDocs = docs && typeof docs === "object" ? docs : {};
  for (const file of PROFILE_DOCS) {
    const content = profileDocContent(file, sourceDocs[file], label);
    fs.writeFileSync(path.join(profileDir, file), `${content}
`, "utf8");
  }
}

function profileInfo(id, dir) {
  const meta = readProfileMeta(dir, id);
  let updatedAt = "";
  try {
    updatedAt = fs.statSync(dir).mtime.toISOString();
  } catch (err) {
    updatedAt = new Date().toISOString();
  }
  return {
    id,
    label: meta.label || id,
    docs: readProfileDocs(dir, meta.label || id),
    avatar_data_url: profileAvatarDataUrl(dir),
    avatar_updated_at: meta.avatar_updated_at || "",
    tagline: meta.tagline || "",
    pending_text: meta.pending_text || "",
    updated_at: updatedAt,
  };
}

function profileLabelForAgent(userId, agentId) {
  const safeUserId = identityService.safeUserId(userId);
  const id = normalizeAgentId(agentId);
  if (!safeUserId || !id) return "";
  const suffix = safeUserId.replace(/^u_/, "").slice(0, 10);
  const candidates = [id];
  if (suffix && id.endsWith(`_${suffix}`)) {
    candidates.push(id.slice(0, -suffix.length - 1));
  }
  for (const candidate of candidates) {
    try {
      const dir = safeCustomProfileDir(candidate, safeUserId).dir;
      if (fs.existsSync(dir) && hasProfileDocument(dir)) {
        const meta = readProfileMeta(dir, candidate);
        return meta.label || candidate;
      }
    } catch (err) {
      // Keep trying fallbacks.
    }
  }
  return "";
}

function decorateAgentForUser(agent, userId) {
  if (!agent || !agent.id) return agent;
  const label = profileLabelForAgent(userId, agent.id);
  return label ? Object.assign({}, agent, { label }) : agent;
}

function isolatedAgentId(rt, baseId) {
  const safeUserId = identityService.safeUserId(rt && rt.userId);
  const base = normalizeAgentId(baseId || (rt && rt.pendingActiveAgent && rt.pendingActiveAgent.id) || "main");
  if (!safeUserId) {
    return base;
  }
  const suffix = safeUserId.replace(/^u_/, "").slice(0, 10);
  return normalizeAgentId(`${base}_${suffix}`);
}

function normalizeCustomProfileId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function generateCustomProfileId() {
  return `custom_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
}

function customProfilesRoot(userId = "") {
  const safeUserId = identityService.safeUserId(userId);
  if (safeUserId) {
    return identityService.userPath(safeUserId, "profiles");
  }
  if (process.env.XHAUS_PROFILES_DIR) {
    return path.resolve(process.env.XHAUS_PROFILES_DIR);
  }
  return path.join(process.env.USERPROFILE || process.env.HOME || "", ".xhaus", "profiles");
}

function safeCustomProfileDir(profileId, userId = "") {
  const id = normalizeCustomProfileId(profileId);
  const root = path.resolve(customProfilesRoot(userId));
  const dir = path.resolve(root, id);
  if (!id || id === "main" || dir === root || !dir.startsWith(root + path.sep)) {
    const error = new Error("invalid_profile_id");
    error.code = "invalid_profile_id";
    throw error;
  }
  return { id, dir };
}

function openClawRoot() {
  return path.join(process.env.USERPROFILE || process.env.HOME || "", ".openclaw");
}

function safeOpenClawWorkspace(agentId) {
  const id = normalizeAgentId(agentId);
  const root = path.resolve(openClawRoot());
  const workspace = path.resolve(root, id === "main" ? "workspace" : `workspace-${id}`);
  if (!id || workspace === root || !workspace.startsWith(root + path.sep)) {
    const error = new Error("invalid_agent_workspace");
    error.code = "invalid_agent_workspace";
    throw error;
  }
  return workspace;
}

function listPresetChoices(userId = "", options = {}) {
  const includeAvatarData = options.includeAvatarData !== false;
  const choices = [];
  if (fs.existsSync(PRESETS_ROOT)) {
    const names = fs
      .readdirSync(PRESETS_ROOT)
      .filter((name) => {
        const presetDir = path.join(PRESETS_ROOT, name);
        return fs.statSync(presetDir).isDirectory() && hasProfileDocument(presetDir);
      })
      .sort((a, b) => {
        const ai = PRESET_PRIORITY.indexOf(a);
        const bi = PRESET_PRIORITY.indexOf(b);
        if (ai !== -1 || bi !== -1) {
          return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
        }
        return a.localeCompare(b);
      });

    for (const name of names) {
      const presetDir = path.join(PRESETS_ROOT, name);
      choices.push({
        index: choices.length + 1,
        value: name,
        label: readPresetLabel(presetDir, name),
        kind: "preset",
      });
    }
  }

  const customRoot = customProfilesRoot(userId);
  if (customRoot && fs.existsSync(customRoot)) {
    const customNames = fs
      .readdirSync(customRoot)
      .filter((name) => {
        const profileDir = path.join(customRoot, name);
        return fs.statSync(profileDir).isDirectory() && hasProfileDocument(profileDir);
      })
      .sort((a, b) => a.localeCompare(b));

    for (const name of customNames) {
      const profileDir = path.join(customRoot, name);
      const meta = readProfileMeta(profileDir, name);
      const choice = {
        index: choices.length + 1,
        value: `custom:${name}`,
        label: meta.label || readPresetLabel(profileDir, name),
        kind: "custom_profile",
        avatar_updated_at: meta.avatar_updated_at || "",
        tagline: meta.tagline || "",
        pending_text: meta.pending_text || "",
      };
      if (includeAvatarData) {
        choice.avatar_data_url = profileAvatarDataUrl(profileDir);
      }
      choices.push(choice);
    }
  }

  choices.push({
    index: choices.length + 1,
    value: "__custom__",
    label: "自定义角色",
    kind: "custom",
  });

  return choices;
}

function runtimeView(rt) {
  const running = isProcessRunning(rt.xhausProcess);
  const activated =
    !running &&
    !!rt.xhausProcess &&
    rt.xhausExitCode === 0 &&
    rt.xhausLogs.some((entry) => /Bridge 已激活|已挂载成功|XHAUS 向导结束/.test(entry.line));
  return {
    status: running ? "running" : activated ? "activated" : rt.xhausProcess ? "exited" : "idle",
    pid: running ? rt.xhausProcess.pid : null,
    exit_code: rt.xhausExitCode,
    exit_signal: rt.xhausExitSignal,
    started_at: rt.xhausStartedAt,
    root: XHAUS_ROOT,
    user_id: rt.userId,
    isolated: !!rt.userId,
    logs: rt.xhausLogs.slice(-80),
    prompt: inferPrompt(rt.xhausLogs),
    active_agent: decorateAgentForUser(getActiveAgent(rt.userId), rt.userId),
    pending_agent: decorateAgentForUser(rt.pendingActiveAgent, rt.userId),
    input_enabled: running && !!rt.xhausProcess.stdin && rt.xhausProcess.stdin.writable,
    last_input: rt.xhausLastInput,
  };
}

function writeXhausInput(rt, value) {
  if (!isProcessRunning(rt.xhausProcess) || !rt.xhausProcess.stdin || !rt.xhausProcess.stdin.writable) {
    return false;
  }
  const text = String(value ?? "").trim();
  rt.xhausLastInput = text || "<ENTER>";
  appendLog(rt, "stdin", text ? `> ${text}` : "> <ENTER>");
  rt.xhausProcess.stdin.write(`${text}\n`, "utf8");
  return true;
}

function createAutoWizardConfig({ websocketUrl, personaChoice, agentId }) {
  return {
    websocketUrl,
    agentId: agentId || XHAUS_RUNTIME_AGENT_ID || "main",
    choice: personaChoice,
    sent: {
      websocket: false,
      persona: false,
      agentMode: false,
      agentName: false,
      apiKeyConfirm: false,
    },
    done: false,
  };
}

function maybeAutoDriveWizard(rt) {
  if (!rt.autoWizard || rt.autoWizardBusy || !isProcessRunning(rt.xhausProcess)) {
    return;
  }
  rt.autoWizardBusy = true;
  try {
    const prompt = inferPrompt(rt.xhausLogs);
    if (prompt.type === "websocket" && !rt.autoWizard.sent.websocket) {
      rt.autoWizard.sent.websocket = true;
      writeXhausInput(rt, rt.autoWizard.websocketUrl);
      return;
    }
    if (prompt.type === "persona" && !rt.autoWizard.sent.persona) {
      rt.autoWizard.sent.persona = true;
      writeXhausInput(rt, String(rt.autoWizard.choice.index));
      setActiveAgentFromChoice(rt.autoWizard.choice, rt.userId);
      return;
    }
    if (prompt.type === "agent_mode" && !rt.autoWizard.sent.agentMode) {
      rt.autoWizard.sent.agentMode = true;
      writeXhausInput(rt, "1");
      return;
    }
    if ((prompt.type === "agent_name" || prompt.type === "agent_id") && !rt.autoWizard.sent.agentName) {
      rt.autoWizard.sent.agentName = true;
      writeXhausInput(rt, prompt.default_value ? "" : rt.autoWizard.agentId);
      return;
    }
    if (prompt.type === "api_key_confirm" && !rt.autoWizard.sent.apiKeyConfirm) {
      rt.autoWizard.sent.apiKeyConfirm = true;
      writeXhausInput(rt, "");
      return;
    }
    if (/Bridge 已激活|已挂载成功|XHAUS 向导结束|已连接/.test(rt.xhausLogs.map((entry) => entry.line).slice(-12).join("\n"))) {
      rt.autoWizard.done = true;
    }
  } finally {
    rt.autoWizardBusy = false;
  }
}

async function driveXhausWizard(rt, { timeoutMs = 36000 } = {}) {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    if (!isProcessRunning(rt.xhausProcess)) {
      return runtimeView(rt);
    }
    maybeAutoDriveWizard(rt);
    if (
      rt.autoWizard &&
      rt.autoWizard.sent.websocket &&
      rt.autoWizard.sent.persona &&
      rt.xhausLogs.some((entry) => /Bridge 已激活|已挂载成功|XHAUS 向导结束|已连接/.test(entry.line))
    ) {
      return runtimeView(rt);
    }
    await wait(350);
  }

  return runtimeView(rt);
}

async function spawnXhausProcess(rt, env = {}) {
  if (!fs.existsSync(path.join(XHAUS_ROOT, "main.py"))) {
    const error = new Error("xhaus_main_not_found");
    error.code = "xhaus_main_not_found";
    throw error;
  }

  rt.xhausLogs = [];
  rt.xhausLastInput = "";
  rt.xhausExitCode = null;
  rt.xhausExitSignal = null;
  rt.pendingActiveAgent = null;

  if (rt.userId) {
    const builtIns = ensureBuiltinSkillsForUser(rt.userId);
    appendLog(
      rt,
      "system",
      `built-in skills ready: ${builtIns.ready.length}/${BUILTIN_SKILL_NAMES.length}`
    );
    for (const warning of builtIns.warnings.slice(0, 8)) {
      appendLog(rt, "system", `built-in skill warning: ${warning}`);
    }
  }

  const satellite = satelliteService.getStatus(rt.userId);
  appendLog(
    rt,
    "system",
    satellite.proposal
      ? `Satellite proposal mode: ${satellite.proposal.status}`
      : "Satellite proposal mode: no pending proposal",
  );

  rt.xhausStartedAt = new Date().toISOString();
  rt.xhausProcess = spawn(PYTHON_BIN, ["main.py"], {
    cwd: XHAUS_ROOT,
    env: pythonEnv(env),
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });

  appendLog(rt, "system", `started ${PYTHON_BIN} main.py`);
  rt.xhausProcess.stdout.on("data", (chunk) => appendLog(rt, "stdout", chunk));
  rt.xhausProcess.stderr.on("data", (chunk) => appendLog(rt, "stderr", chunk));
  rt.xhausProcess.on("error", (err) => appendLog(rt, "error", err.message));
  rt.xhausProcess.on("close", (code, signal) => {
    rt.xhausExitCode = code;
    rt.xhausExitSignal = signal || "";
    appendLog(rt, "system", `exited code=${code} signal=${signal || ""}`);
  });

  return runtimeView(rt);
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd || XHAUS_ROOT,
      env: pythonEnv(options.env || {}),
      shell: false,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let finished = false;
    const timeoutMs = options.timeoutMs || 120000;
    const timer = setTimeout(() => {
      if (!finished) {
        child.kill();
        stderr += `\nCommand timed out after ${timeoutMs}ms`;
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        code: -1,
        stdout,
        stderr: stderr || err.message,
      });
    });
    child.on("close", (code) => {
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code,
        stdout,
        stderr,
      });
    });
  });
}

function killXhausProcess(rt) {
  return new Promise((resolve) => {
    if (!isProcessRunning(rt.xhausProcess)) {
      resolve();
      return;
    }
    const child = rt.xhausProcess;
    const timer = setTimeout(() => resolve(), 1600);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    appendLog(rt, "system", "stop requested");
    child.kill();
  });
}

function sanitizeTitle(raw) {
  const fallback = "self-cognition";
  const title = String(raw || fallback).trim() || fallback;
  return title
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .slice(0, 60);
}

function displayTitle(raw) {
  return String(raw || "self-cognition").trim() || "self-cognition";
}

function selfCognitionDir() {
  return path.join(XHAUS_ROOT, "runtime", "self_cognition");
}

function requestUserId(req) {
  return (req.auth && req.auth.userId) || identityService.requestUserId(req);
}

function extractAuth(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim() || req.body?.token || req.query?.token || "";
  const userId = req.body?.user_id || req.query?.user_id || req.headers["x-user-id"] || "";
  const sessionId = req.body?.session_id || req.query?.session_id || req.headers["x-session-id"] || "";
  return { token, userId, sessionId };
}

async function requireAuth(req, res) {
  const { token, userId, sessionId } = extractAuth(req);
  if (!token) {
    sendError(res, 40101, "missing_token", 401);
    return null;
  }

  let payload = null;
  try {
    payload = verifyToken(token);
  } catch (err) {
    sendError(res, 40102, "invalid_token", 401);
    return null;
  }

  const authUserId = userId || payload.userId;
  const authSessionId = sessionId || payload.sessionId;
  if (payload.userId !== authUserId || payload.sessionId !== authSessionId) {
    sendError(res, 40103, "token_mismatch", 401);
    return null;
  }

  const session = await sessionService.getSession(authSessionId);
  if (!session || session.userId !== authUserId) {
    sendError(res, 40401, "session_not_found", 404);
    return null;
  }

  req.auth = { userId: authUserId, sessionId: authSessionId, session };
  return req.auth;
}

function requestBindCode(req) {
  return req.headers["x-bind-code"] || req.body?.bind_code || req.query?.bind_code || "";
}

router.use("/xhaus", async (req, res, next) => {
  if (req.path === "/web-session" || req.path === "/xhaus/web-session") {
    next();
    return;
  }
  const auth = await requireAuth(req, res);
  if (!auth) {
    return;
  }
  next();
});

function selfCognitionDirFor(req) {
  const userId = requestUserId(req);
  return userId ? identityService.userPath(userId, "self_cognition") : selfCognitionDir();
}

function resolveSelfCognitionFile(rawName, req) {
  const name = path.basename(String(rawName || ""));
  if (!name || !name.endsWith(".md")) {
    const error = new Error("invalid_document_name");
    error.code = "invalid_document_name";
    throw error;
  }
  const dir = path.resolve(selfCognitionDirFor(req));
  const file = path.resolve(dir, name);
  if (!file.startsWith(dir + path.sep)) {
    const error = new Error("invalid_document_name");
    error.code = "invalid_document_name";
    throw error;
  }
  return { name, file };
}

function userHomeDir() {
  return process.env.USERPROFILE || process.env.HOME || "";
}

function userSkillsRoot() {
  if (process.env.XHAUS_SKILLS_DIR) {
    return path.resolve(process.env.XHAUS_SKILLS_DIR);
  }
  return path.join(userHomeDir(), ".xhaus", "skills");
}

function userSkillsRootFor(req) {
  const userId = requestUserId(req);
  return userId ? identityService.userPath(userId, "skills") : userSkillsRoot();
}

function expandSkillSourcePath(rawSource) {
  const raw = String(rawSource || "").trim().replace(/^["']|["']$/g, "");
  if (!raw) {
    return "";
  }

  const builtInByName = path.join(BUILTIN_SKILLS_ROOT, raw);
  if (!raw.includes("/") && !raw.includes("\\") && fs.existsSync(path.join(builtInByName, "SKILL.md"))) {
    return builtInByName;
  }

  if (raw === "~") {
    return userHomeDir();
  }
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(userHomeDir(), raw.slice(2));
  }

  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(PROJECT_ROOT, raw);
}

function isSafeSkillName(name) {
  return /^[a-zA-Z0-9._-]+$/.test(name) && name !== "." && name !== "..";
}

function resolveSkillDir(name, req) {
  const skillName = String(name || "").trim();
  if (!isSafeSkillName(skillName)) {
    const error = new Error("invalid_skill_name");
    error.code = "invalid_skill_name";
    throw error;
  }
  const root = path.resolve(userSkillsRootFor(req));
  const dir = path.resolve(root, skillName);
  if (dir !== root && dir.startsWith(root + path.sep)) {
    return dir;
  }
  const error = new Error("invalid_skill_name");
  error.code = "invalid_skill_name";
  throw error;
}

function listOpenClawWorkspaces(userId = "") {
  const root = openClawRoot();
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  const safeUserId = identityService.safeUserId(userId);
  const suffix = safeUserId ? safeUserId.replace(/^u_/, "").slice(0, 10) : "";
  const workspaces = fs
    .readdirSync(root)
    .filter((name) => name === "workspace" || name.startsWith("workspace-"))
    .filter((name) => !suffix || (name.startsWith("workspace-") && name.endsWith(`_${suffix}`)))
    .map((name) => path.join(root, name))
    .filter((dir) => {
      try {
        return fs.statSync(dir).isDirectory();
      } catch (err) {
        return false;
      }
    });
  if (safeUserId) {
    const active = getActiveAgent(safeUserId);
    const isolatedId = isolatedAgentId(runtimeState(safeUserId), active && active.id);
    workspaces.push(safeOpenClawWorkspace(isolatedId));
  }
  return Array.from(new Set(workspaces.map((item) => path.resolve(item))));
}

function copyDirRecursive(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourcePath = path.join(source, entry.name);
    const targetPath = path.join(target, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(sourcePath, targetPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }
}

function latestMtimeMs(dir) {
  let latest = 0;
  if (!fs.existsSync(dir)) return latest;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    try {
      const stat = fs.statSync(file);
      latest = Math.max(latest, stat.mtimeMs);
      if (entry.isDirectory()) {
        latest = Math.max(latest, latestMtimeMs(file));
      }
    } catch (err) {
      latest = Math.max(latest, 0);
    }
  }
  return latest;
}

function shouldCopyBuiltinDir(sourceDir, targetDir, force) {
  if (force || !fs.existsSync(targetDir)) return true;
  return latestMtimeMs(sourceDir) > latestMtimeMs(targetDir) + 1;
}

function ensureBuiltinSkillsForUser(userId, options = {}) {
  const safeUserId = identityService.safeUserId(userId);
  if (!safeUserId) {
    return { ready: [], installed: [], warnings: ["missing_user_id"] };
  }

  const fakeReq = {
    headers: { "x-user-id": safeUserId },
    body: {},
    query: {},
  };
  const installed = [];
  const ready = [];
  const warnings = [];
  const force = options.force === true || process.env.XHAUS_FORCE_BUILTIN_SKILLS === "1";

  for (const name of BUILTIN_SUPPORT_DIR_NAMES) {
    const sourceDir = path.join(BUILTIN_SKILLS_ROOT, name);
    if (!fs.existsSync(sourceDir)) {
      warnings.push(`未找到内置 Skill 依赖目录: ${name}`);
      continue;
    }

    try {
      const targetDir = resolveSkillDir(name, fakeReq);
      if (shouldCopyBuiltinDir(sourceDir, targetDir, force)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        copyDirRecursive(sourceDir, targetDir);
        installed.push(name);
      }
      const enabled = managedActivationService.isEnabled(safeUserId, "skill", name);
      const syncWarnings = enabled
        ? syncSkillToWorkspaces(name, fakeReq)
        : removeSkillFromWorkspaces(name, safeUserId);
      warnings.push(...syncWarnings.map((item) => `${name}: ${item}`));
    } catch (err) {
      warnings.push(`${name}: ${err && err.message ? err.message : err}`);
    }
  }

  for (const name of BUILTIN_SKILL_NAMES) {
    const sourceDir = path.join(BUILTIN_SKILLS_ROOT, name);
    if (!fs.existsSync(path.join(sourceDir, "SKILL.md"))) {
      warnings.push(`未找到内置 Skill: ${name}`);
      continue;
    }

    try {
      const targetDir = resolveSkillDir(name, fakeReq);
      if (shouldCopyBuiltinDir(sourceDir, targetDir, force)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        copyDirRecursive(sourceDir, targetDir);
        installed.push(name);
      }
      const enabled = managedActivationService.isEnabled(safeUserId, "skill", name);
      const syncWarnings = enabled
        ? syncSkillToWorkspaces(name, fakeReq)
        : removeSkillFromWorkspaces(name, safeUserId);
      warnings.push(...syncWarnings.map((item) => `${name}: ${item}`));
      ready.push(name);
    } catch (err) {
      warnings.push(`${name}: ${err && err.message ? err.message : err}`);
    }
  }

  return { ready, installed, warnings };
}

function syncSkillToWorkspaces(skillName, req) {
  const sourceDir = resolveSkillDir(skillName, req);
  const warnings = [];
  for (const workspace of listOpenClawWorkspaces(requestUserId(req))) {
    const targetDir = path.join(workspace, "skills", skillName);
    try {
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      copyDirRecursive(sourceDir, targetDir);
    } catch (err) {
      warnings.push(`${workspace}: ${err.message}`);
    }
  }
  return warnings;
}

function removeSkillFromWorkspaces(skillName, userId = "") {
  return managedActivationService.removeSkillFromWorkspaces(
    skillName,
    openClawRoot(),
    userId,
  );
}

function skillInfo(name, req) {
  const dir = resolveSkillDir(name, req);
  const file = path.join(dir, "SKILL.md");
  const stat = fs.statSync(file);
  return {
    name,
    path: dir,
    updated_at: stat.mtime.toISOString(),
    size: stat.size,
    enabled: managedActivationService.isEnabled(requestUserId(req), "skill", name),
  };
}

router.post("/xhaus/activate", async (req, res) => {
  const rt = runtimeStateFor(req);
  if (!fs.existsSync(path.join(XHAUS_ROOT, "main.py"))) {
    return sendError(res, 50010, "xhaus_main_not_found", 500, { root: XHAUS_ROOT });
  }

  if (isProcessRunning(rt.xhausProcess)) {
    return sendOk(res, runtimeView(rt), "already_running");
  }

  const processEnv = Object.assign({}, req.body && req.body.env ? req.body.env : {});
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "keep_running")) {
    processEnv.XHAUS_SKIP_CONSOLE_CHAT = req.body.keep_running === false ? "1" : "0";
  }
  if (rt.userId) {
    const profileRoot = customProfilesRoot(rt.userId);
    fs.mkdirSync(profileRoot, { recursive: true });
    processEnv.XHAUS_PROFILES_DIR = profileRoot;
  }

  const autoStart = req.body && req.body.auto_wizard !== false;
  if (autoStart) {
    const websocketUrl = String(
      (req.body && req.body.websocket_url) || XHAUS_DEFAULT_WEBSOCKET || "ws://127.0.0.1:18789"
    ).trim();
    const choices = listPresetChoices(rt.userId, { includeAvatarData: false }).filter((item) => item.kind !== "custom");
    const choice = choices[0] || null;
    if (websocketUrl) {
      setRuntimeGatewayUrl(websocketUrl);
    }
    rt.autoWizard = choice
      ? createAutoWizardConfig({
          websocketUrl,
          personaChoice: choice,
          agentId: (req.body && req.body.agent_id) || XHAUS_RUNTIME_AGENT_ID,
        })
      : null;
    rt.autoWizardBusy = false;
  } else {
    rt.autoWizard = null;
    rt.autoWizardBusy = false;
  }

  setActiveAgent({
    id: "main",
    label: "默认管家",
    source: "default",
  }, rt.userId);

  try {
    await spawnXhausProcess(rt, processEnv);
    if (rt.autoWizard) {
      await driveXhausWizard(rt);
    }
  } catch (err) {
    if (err && err.code === "xhaus_main_not_found") {
      return sendError(res, 50010, "xhaus_main_not_found", 500, { root: XHAUS_ROOT });
    }
    return sendError(res, 50011, "xhaus_activate_failed", 500, { detail: err.message });
  }

  return sendOk(res, runtimeView(rt), "started");
});

router.get("/xhaus/runtime", (req, res) => {
  const rt = runtimeStateFor(req);
  return sendOk(res, runtimeView(rt));
});

router.post("/xhaus/stop", async (req, res) => {
  const rt = runtimeStateFor(req);
  if (!isProcessRunning(rt.xhausProcess)) {
    return sendOk(res, runtimeView(rt), "not_running");
  }
  await killXhausProcess(rt);
  return sendOk(res, runtimeView(rt), "stopped");
});

router.get("/xhaus/presets", (req, res) => {
  const includeAvatarData = String(req.query?.summary || "") !== "1";
  return sendOk(res, { choices: listPresetChoices(requestUserId(req), { includeAvatarData }) });
});

router.get("/xhaus/persona-gallery", (req, res) => {
  return sendOk(res, { images: listPersonaGallery() });
});

router.post("/xhaus/switch-persona", async (req, res) => {
  const rt = runtimeStateFor(req);
  const userId = requestUserId(req);
  const choices = listPresetChoices(userId, { includeAvatarData: false }).filter((item) => item.kind !== "custom");
  if (!choices.length) {
    return sendError(res, 50012, "xhaus_persona_not_found", 500);
  }

  const requestedIndex = Number(req.body?.persona_index || req.body?.choice || 0);
  const requestedValue = String(req.body?.profile || req.body?.persona || req.body?.value || "").trim();
  const choice =
    choices.find((item) => requestedIndex && item.index === requestedIndex) ||
    choices.find((item) => requestedValue && String(item.value) === requestedValue) ||
    choices.find((item) => requestedValue && normalizeAgentId(String(item.value).replace(/^custom:/, "")) === normalizeAgentId(requestedValue)) ||
    null;
  if (!choice) {
    return sendError(res, 40412, "xhaus_persona_not_found", 404, { choices });
  }

  const profile = resolvePersonaProfile(choice.value, userId);
  if (!profile.ok) {
    return sendError(res, 40413, profile.reason || "xhaus_persona_not_found", 404, {
      selected: choice,
    });
  }

  const selectedAgent = agentFromChoice(choice) || {
    id: normalizeAgentId(profile.id),
    label: profile.label,
    value: profile.value,
    source: "persona_switch",
  };
  const active = setActiveAgent({
    id: normalizeAgentId(profile.id || selectedAgent.id),
    label: profile.label || selectedAgent.label,
    value: profile.value || choice.value,
    source: "persona_switch",
  }, userId);
  rt.pendingActiveAgent = null;

  const sessionId = String(req.body?.session_id || req.headers["x-session-id"] || "").trim();
  if (sessionId) {
    const session = await sessionService.getSession(sessionId);
    if (session && (!userId || session.userId === userId)) {
      await sessionService.updateAgent(sessionId, active.id);
      await sessionService.updatePersona(sessionId, {
        id: active.id,
        label: active.label,
        value: active.value,
        source: profile.kind,
      });
    }
  }

  return sendOk(res, {
    runtime: runtimeView(rt),
    active_agent: active,
    selected: Object.assign({}, choice, {
      agent_id: active.id,
      profile_id: profile.id,
      value: profile.value,
      label: profile.label,
      source: profile.kind,
    }),
  }, "persona_switched");
});

router.get("/xhaus/custom-profiles/template", (req, res) => {
  return sendOk(res, {
    id: "",
    label: "\u6211\u7684\u7ba1\u5bb6",
    docs: defaultProfileDocs(),
    hints: PROFILE_DOC_HINTS,
  });
});

router.get("/xhaus/custom-profiles/:id", (req, res) => {
  const userId = requestUserId(req);
  let resolved;
  try {
    resolved = safeCustomProfileDir(req.params.id, userId);
  } catch (err) {
    return sendError(res, 40050, "invalid_profile_id", 400);
  }
  if (!fs.existsSync(resolved.dir)) {
    return sendError(res, 40450, "profile_not_found", 404);
  }
  return sendOk(res, profileInfo(resolved.id, resolved.dir));
});

router.post("/xhaus/custom-profiles", (req, res) => {
  const userId = requestUserId(req);
  if (!userId) {
    return sendError(res, 40150, "missing_user_id", 401);
  }
  const label = String(req.body?.label || "\u6211\u7684\u7ba1\u5bb6").trim() || "\u6211\u7684\u7ba1\u5bb6";
  const id = normalizeCustomProfileId(req.body?.id) || generateCustomProfileId();
  let resolved;
  try {
    resolved = safeCustomProfileDir(id, userId);
  } catch (err) {
    return sendError(res, 40050, "invalid_profile_id", 400);
  }
  if (fs.existsSync(resolved.dir) && req.body?.force !== true) {
    return sendError(res, 40950, "profile_already_exists", 409, { id: resolved.id });
  }
  writeProfile(resolved.dir, resolved.id, label, req.body?.docs, profileMetaPatchFromBody(req.body));
  if (req.body?.avatar_data_url) {
    try {
      const avatarUpdatedAt = saveProfileAvatar(resolved.dir, req.body.avatar_data_url);
      updateProfileMeta(resolved.dir, resolved.id, { label, avatar_file: PROFILE_AVATAR_FILE, avatar_updated_at: avatarUpdatedAt });
    } catch (err) {
      return sendError(res, 40053, err.code || "invalid_avatar_data", 400);
    }
  }
  const payload = { profile: profileInfo(resolved.id, resolved.dir) };
  if (req.body?.include_choices !== false) {
    payload.choices = listPresetChoices(userId);
  }
  return sendOk(res, payload, "custom_profile_saved");
});

router.put("/xhaus/custom-profiles/:id/avatar", (req, res) => {
  const userId = requestUserId(req);
  if (!userId) {
    return sendError(res, 40150, "missing_user_id", 401);
  }
  let resolved;
  try {
    resolved = safeCustomProfileDir(req.params.id, userId);
  } catch (err) {
    return sendError(res, 40050, "invalid_profile_id", 400);
  }
  if (!fs.existsSync(resolved.dir)) {
    return sendError(res, 40450, "profile_not_found", 404);
  }
  try {
    const meta = readProfileMeta(resolved.dir, resolved.id);
    if (req.body?.remove === true) {
      fs.rmSync(profileAvatarPath(resolved.dir), { force: true });
      updateProfileMeta(resolved.dir, resolved.id, { label: meta.label || resolved.id, avatar_file: "", avatar_updated_at: new Date().toISOString() });
    } else {
      const avatarUpdatedAt = saveProfileAvatar(resolved.dir, req.body?.avatar_data_url);
      updateProfileMeta(resolved.dir, resolved.id, { label: meta.label || resolved.id, avatar_file: PROFILE_AVATAR_FILE, avatar_updated_at: avatarUpdatedAt });
    }
  } catch (err) {
    return sendError(res, 40053, err.code || "invalid_avatar_data", 400);
  }
  const payload = { profile: profileInfo(resolved.id, resolved.dir) };
  if (req.body?.include_choices !== false) {
    payload.choices = listPresetChoices(userId);
  }
  return sendOk(res, payload, "custom_profile_avatar_saved");
});

router.put("/xhaus/custom-profiles/:id/docs/:file", (req, res) => {
  const userId = requestUserId(req);
  if (!userId) {
    return sendError(res, 40150, "missing_user_id", 401);
  }
  let resolved;
  let fileName;
  try {
    resolved = safeCustomProfileDir(req.params.id, userId);
    fileName = safeProfileDocFile(req.params.file);
  } catch (err) {
    return sendError(res, 40051, err.code || "invalid_profile_doc", 400);
  }
  if (!fs.existsSync(resolved.dir)) {
    return sendError(res, 40450, "profile_not_found", 404);
  }
  const content = String(req.body?.content || "").trimEnd();
  if (!content.trim()) {
    return sendError(res, 40052, "missing_profile_doc_content", 400);
  }
  fs.writeFileSync(path.join(resolved.dir, fileName), `${content}
`, "utf8");
  const meta = readProfileMeta(resolved.dir, resolved.id);
  fs.writeFileSync(path.join(resolved.dir, "preset.meta.json"), JSON.stringify(Object.assign({}, meta, {
    id: resolved.id,
    label: meta.label || resolved.id,
    updated_at: new Date().toISOString(),
  }), null, 2), "utf8");
  const payload = { file: fileName };
  if (req.body?.include_profile !== false) {
    payload.profile = profileInfo(resolved.id, resolved.dir);
  }
  return sendOk(res, payload, "custom_profile_doc_saved");
});

router.put("/xhaus/custom-profiles/:id", (req, res) => {
  const userId = requestUserId(req);
  if (!userId) {
    return sendError(res, 40150, "missing_user_id", 401);
  }
  let resolved;
  try {
    resolved = safeCustomProfileDir(req.params.id, userId);
  } catch (err) {
    return sendError(res, 40050, "invalid_profile_id", 400);
  }
  if (!fs.existsSync(resolved.dir)) {
    return sendError(res, 40450, "profile_not_found", 404);
  }
  const label = String(req.body?.label || readProfileMeta(resolved.dir, resolved.id).label || resolved.id).trim() || resolved.id;
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "docs")) {
    writeProfile(resolved.dir, resolved.id, label, req.body.docs, profileMetaPatchFromBody(req.body));
  } else {
    updateProfileMeta(resolved.dir, resolved.id, Object.assign({}, profileMetaPatchFromBody(req.body), { label }));
  }
  if (req.body?.avatar_data_url) {
    try {
      const avatarUpdatedAt = saveProfileAvatar(resolved.dir, req.body.avatar_data_url);
      updateProfileMeta(resolved.dir, resolved.id, { label, avatar_file: PROFILE_AVATAR_FILE, avatar_updated_at: avatarUpdatedAt });
    } catch (err) {
      return sendError(res, 40053, err.code || "invalid_avatar_data", 400);
    }
  }
  const payload = { profile: profileInfo(resolved.id, resolved.dir) };
  if (req.body?.include_choices !== false) {
    payload.choices = listPresetChoices(userId);
  }
  return sendOk(res, payload, "custom_profile_saved");
});

router.delete("/xhaus/custom-profiles/:id", (req, res) => {
  const rt = runtimeStateFor(req);
  const userId = requestUserId(req);
  let resolved;
  try {
    resolved = safeCustomProfileDir(req.params.id, userId);
  } catch (err) {
    return sendError(res, 40050, "invalid_profile_id", 400);
  }

  const existed = fs.existsSync(resolved.dir);
  if (existed) {
    fs.rmSync(resolved.dir, { recursive: true, force: true });
  }

  let workspaceDeleted = false;
  let workspaceWarning = "";
  try {
    const workspace = safeOpenClawWorkspace(resolved.id);
    workspaceDeleted = fs.existsSync(workspace);
    if (workspaceDeleted) {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  } catch (err) {
    workspaceWarning = err && err.message ? err.message : String(err);
  }

  const active = getActiveAgent(userId);
  if (active && normalizeAgentId(active.id) === resolved.id) {
    setActiveAgent({
      id: "main",
      label: "默认管家",
      value: "default_butler",
      source: "custom_profile_deleted",
    }, userId);
    rt.pendingActiveAgent = null;
  }

  return sendOk(res, {
    id: resolved.id,
    deleted: existed,
    workspace_deleted: workspaceDeleted,
    workspace_warning: workspaceWarning,
    choices: listPresetChoices(userId),
    runtime: runtimeView(rt),
  }, "custom_profile_deleted");
});

router.post("/xhaus/input", (req, res) => {
  const rt = runtimeStateFor(req);
  if (!isProcessRunning(rt.xhausProcess) || !rt.xhausProcess.stdin || !rt.xhausProcess.stdin.writable) {
    return sendError(res, 40910, "xhaus_process_not_waiting_for_input", 409, runtimeView(rt));
  }

  const prompt = inferPrompt(rt.xhausLogs);
  let value = String(req.body?.value ?? req.body?.input ?? "").trim();
  const sendEmpty = req.body?.send_empty === true || req.body?.allow_empty === true || prompt.allow_empty === true;
  if ((prompt.type === "agent_name" || prompt.type === "agent_id") && !value && prompt.default_value && rt.userId) {
    value = isolatedAgentId(rt, prompt.default_value);
  }
  if (!value && !sendEmpty) {
    return sendError(res, 40040, "missing_xhaus_input", 400, runtimeView(rt));
  }

  if (prompt.type === "persona" && /^\d+$/.test(value)) {
    const requestedChoice = listPresetChoices(rt.userId, { includeAvatarData: false }).find((item) => item.index === Number(value));
    if (requestedChoice && requestedChoice.kind === "custom") {
      return sendError(res, 40911, "custom_profile_requires_web_editor", 409, runtimeView(rt));
    }
  }

  rt.xhausLastInput = value || "<ENTER>";
  if (prompt.type === "persona" && /^\d+$/.test(value)) {
    const choice = listPresetChoices(rt.userId, { includeAvatarData: false }).find((item) => item.index === Number(value));
    if (choice) {
      const selectedAgent = agentFromChoice(choice);
      if (selectedAgent) {
        rt.pendingActiveAgent = selectedAgent;
        setActiveAgent(selectedAgent, rt.userId);
      }
    }
  } else if ((prompt.type === "agent_id" || prompt.type === "agent_name") && (value || prompt.default_value)) {
    const agentName = value || prompt.default_value;
    const pendingLabel = rt.pendingActiveAgent && rt.pendingActiveAgent.label ? rt.pendingActiveAgent.label : agentName;
    rt.pendingActiveAgent = {
      id: normalizeAgentId(agentName),
      label: pendingLabel,
      source: "xhaus_input",
    };
  }
  appendLog(rt, "stdin", value ? `> ${value}` : "> <ENTER>");
  rt.xhausProcess.stdin.write(`${value}\n`, "utf8");
  return sendOk(res, runtimeView(rt), "xhaus_input_sent");
});

router.post("/xhaus/web-session", async (req, res) => {
  const requestedUserId = identityService.requestUserId(req);
  const identity = requestedUserId
    ? identityService.verifyIdentity(requestedUserId, requestBindCode(req))
    : identityService.createIdentity();
  if (!identity) {
    return sendError(res, 40161, "identity_proof_required", 401);
  }
  const userId = identity.user_id;
  const builtIns = ensureBuiltinSkillsForUser(userId);
  const sessionId = `web_${crypto.randomUUID()}`;
  const session = await sessionService.createSessionWithId({
    userId,
    sessionId,
    openid: `web:${userId}`,
  });
  const requestedConversationId = conversationHistoryService.safeConversationId(req.body?.conversation_id);
  if (requestedConversationId) {
    const conversation = conversationHistoryService.getConversation(userId, requestedConversationId);
    if (conversation) {
      await sessionService.updateConversation(session.sessionId, requestedConversationId);
      await sessionService.appendMessages(session.sessionId, (conversation.messages || []).map((message) => ({ role: message.role, content: message.text })));
    }
  }
  const token = signToken({ userId: session.userId, sessionId: session.sessionId });

  return sendOk(res, {
    user_id: session.userId,
    session_id: session.sessionId,
    token,
    expires_in: TOKEN_TTL_SECONDS,
    builtin_skills: builtIns.ready,
    builtin_skills_installed_now: builtIns.installed,
    builtin_skill_warnings: builtIns.warnings,
  });
});

router.get("/xhaus/conversations", async (req, res) => {
  return sendOk(res, { conversations: conversationHistoryService.listConversations(req.auth.userId) });
});

router.get("/xhaus/conversations/:conversation_id", async (req, res) => {
  const conversation = conversationHistoryService.getConversation(req.auth.userId, req.params.conversation_id);
  if (!conversation) return sendError(res, 40470, "conversation_not_found", 404);
  return sendOk(res, { conversation });
});

router.put("/xhaus/conversations/:conversation_id", async (req, res) => {
  const conversation = conversationHistoryService.saveConversation(req.auth.userId, Object.assign({}, req.body || {}, { id: req.params.conversation_id }));
  if (!conversation) return sendError(res, 40070, "invalid_conversation", 400);
  return sendOk(res, { conversation: Object.assign({}, conversation, { messages: undefined }) }, "conversation_saved");
});

router.delete("/xhaus/conversations/:conversation_id", async (req, res) => {
  if (!conversationHistoryService.deleteConversation(req.auth.userId, req.params.conversation_id)) return sendError(res, 40071, "conversation_not_deletable", 400);
  return sendOk(res, { conversation_id: req.params.conversation_id }, "conversation_deleted");
});

router.post("/xhaus/skills/install", async (req, res) => {
  const sourcePath = String(req.body?.source_path || req.body?.sourcePath || "").trim();
  if (!sourcePath) {
    return sendError(res, 40020, "missing_skill_source_path", 400);
  }
  const resolvedSource = expandSkillSourcePath(sourcePath);
  if (!fs.existsSync(path.join(resolvedSource, "SKILL.md"))) {
    return sendError(res, 40023, "server_skill_path_not_found", 400, {
      input: sourcePath,
      resolved: resolvedSource,
      detail:
        "服务器无法读取该路径。部署到服务器后，请输入服务器上的 Skill 目录；也可以直接输入内置 Skill 名称，例如 weather、food-guide；如果 Skill 在你的个人电脑上，请粘贴 SKILL.md 内容创建 Skill。",
    });
  }
  const skillName = String(req.body?.name || path.basename(resolvedSource)).trim();
  if (!isSafeSkillName(skillName)) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }
  const targetDir = resolveSkillDir(skillName, req);
  if (fs.existsSync(targetDir) && !req.body?.force) {
    return sendError(res, 40920, "skill_already_exists", 409);
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  copyDirRecursive(resolvedSource, targetDir);
  managedActivationService.clearItem(requestUserId(req), "skill", skillName);
  const warnings = syncSkillToWorkspaces(skillName, req);
  return sendOk(res, {
    stdout: `OK 已安装到用户 Skill 目录: ${targetDir}`,
    path: targetDir,
    warnings,
    skill: skillInfo(skillName, req),
  }, "skill_installed");
});

router.post("/xhaus/skills/create", (req, res) => {
  const skillName = String(req.body?.name || "").trim();
  const content = String(req.body?.content || "").trimEnd();
  if (!isSafeSkillName(skillName)) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }
  if (!content.trim()) {
    return sendError(res, 40022, "missing_skill_content", 400);
  }
  const targetDir = resolveSkillDir(skillName, req);
  if (fs.existsSync(targetDir) && !req.body?.force) {
    return sendError(res, 40920, "skill_already_exists", 409);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "SKILL.md"), `${content}\n`, "utf8");
  managedActivationService.clearItem(requestUserId(req), "skill", skillName);
  const warnings = syncSkillToWorkspaces(skillName, req);
  return sendOk(res, {
    stdout: `OK 已创建用户 Skill: ${skillName}`,
    path: targetDir,
    warnings,
    skill: skillInfo(skillName, req),
  }, "skill_created");
});

router.get("/xhaus/skills", (req, res) => {
  const userId = requestUserId(req);
  if (userId) {
    ensureBuiltinSkillsForUser(userId);
  }
  const root = userSkillsRootFor(req);
  if (!fs.existsSync(root)) {
    return sendOk(res, { skills: [] });
  }

  const skills = fs
    .readdirSync(root)
    .filter((name) => {
      if (!isSafeSkillName(name)) {
        return false;
      }
      const dir = path.join(root, name);
      const file = path.join(dir, "SKILL.md");
      try {
        return fs.statSync(dir).isDirectory() && fs.statSync(file).isFile();
      } catch (err) {
        return false;
      }
    })
    .map((name) => skillInfo(name, req))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  return sendOk(res, { skills });
});

router.get("/xhaus/skills/:name", (req, res) => {
  let dir;
  try {
    dir = resolveSkillDir(req.params.name, req);
  } catch (err) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }

  const name = String(req.params.name || "").trim();
  const file = path.join(dir, "SKILL.md");
  if (!fs.existsSync(file)) {
    return sendError(res, 40421, "skill_not_found", 404);
  }

  const stat = fs.statSync(file);
  return sendOk(res, {
    name,
    path: dir,
    updated_at: stat.mtime.toISOString(),
    size: stat.size,
    enabled: managedActivationService.isEnabled(requestUserId(req), "skill", name),
    content: fs.readFileSync(file, "utf8"),
  });
});

router.patch("/xhaus/skills/:name/activation", (req, res) => {
  let dir;
  try {
    dir = resolveSkillDir(req.params.name, req);
  } catch (err) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }

  const name = String(req.params.name || "").trim();
  if (!fs.existsSync(path.join(dir, "SKILL.md"))) {
    return sendError(res, 40421, "skill_not_found", 404);
  }
  if (typeof req.body?.enabled !== "boolean") {
    return sendError(res, 40024, "invalid_skill_activation_state", 400);
  }

  const userId = requestUserId(req);
  const enabled = managedActivationService.setEnabled(
    userId,
    "skill",
    name,
    req.body.enabled,
  );
  const warnings = enabled
    ? syncSkillToWorkspaces(name, req)
    : removeSkillFromWorkspaces(name, userId);
  // The preference has been saved already. A transient workspace copy/remove
  // failure should not turn a user's requested toggle into a failed action.
  // The next activation/bootstrap pass retries the workspace synchronization.
  return sendOk(res, {
    skill: skillInfo(name, req),
    enabled,
    warnings,
    sync_pending: warnings.length > 0,
  }, enabled ? "skill_enabled" : "skill_disabled");
});

router.put("/xhaus/skills/:name", (req, res) => {
  let dir;
  try {
    dir = resolveSkillDir(req.params.name, req);
  } catch (err) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }

  const content = String(req.body?.content || "").trimEnd();
  if (!content.trim()) {
    return sendError(res, 40022, "missing_skill_content", 400);
  }

  const name = String(req.params.name || "").trim();
  const file = path.join(dir, "SKILL.md");
  if (!fs.existsSync(file)) {
    return sendError(res, 40421, "skill_not_found", 404);
  }

  fs.writeFileSync(file, `${content}\n`, "utf8");
  const warnings = managedActivationService.isEnabled(requestUserId(req), "skill", name)
    ? syncSkillToWorkspaces(name, req)
    : removeSkillFromWorkspaces(name, requestUserId(req));

  return sendOk(res, {
    skill: skillInfo(name, req),
    warnings,
  }, "skill_saved");
});

router.delete("/xhaus/skills/:name", (req, res) => {
  let dir;
  try {
    dir = resolveSkillDir(req.params.name, req);
  } catch (err) {
    return sendError(res, 40021, "invalid_skill_name", 400);
  }

  const name = String(req.params.name || "").trim();
  const existed = fs.existsSync(dir);
  if (existed) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const warnings = removeSkillFromWorkspaces(name, requestUserId(req));
  managedActivationService.clearItem(requestUserId(req), "skill", name);

  return sendOk(res, {
    name,
    deleted: existed,
    warnings,
  }, "skill_deleted");
});

router.get("/xhaus/satellite/status", (req, res) => {
  return sendOk(res, satelliteService.getStatus(requestUserId(req)));
});

router.get("/xhaus/satellite/proposal", (req, res) => {
  const proposal = satelliteService.getProposal(requestUserId(req));
  if (!proposal) {
    return sendError(res, 40460, "satellite_proposal_not_found", 404);
  }
  return sendOk(res, proposal);
});

router.post("/xhaus/satellite/run", async (req, res) => {
  const userId = requestUserId(req);
  const state = await satelliteService.runNow({
    force: req.body?.force !== false,
    reason: req.body?.reason || "manual",
    userId,
    apply: false,
    mode: "proposal",
  });
  return sendOk(res, Object.assign({}, state, {
    report: satelliteService.getReport(userId),
  }), "satellite_run_finished");
});

router.post("/xhaus/satellite/apply", async (req, res) => {
  const state = await satelliteService.applyLatestProposal({
    userId: requestUserId(req),
  });
  return sendOk(res, state, "satellite_proposal_applied");
});

router.post("/xhaus/satellite/reject", async (req, res) => {
  const state = await satelliteService.rejectLatestProposal({
    userId: requestUserId(req),
  });
  return sendOk(res, state, "satellite_proposal_rejected");
});

router.get("/xhaus/self-cognition", (req, res) => {
  const dir = selfCognitionDirFor(req);
  if (!fs.existsSync(dir)) {
    return sendOk(res, { documents: [] });
  }

  const documents = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      return {
        name,
        path: file,
        updated_at: stat.mtime.toISOString(),
        size: stat.size,
        enabled: managedActivationService.isEnabled(requestUserId(req), "memory", name),
      };
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  return sendOk(res, { documents });
});

router.get("/xhaus/self-cognition/:name", (req, res) => {
  let resolved;
  try {
    resolved = resolveSelfCognitionFile(req.params.name, req);
  } catch (err) {
    return sendError(res, 40031, "invalid_document_name", 400);
  }
  if (!fs.existsSync(resolved.file)) {
    return sendError(res, 40431, "document_not_found", 404);
  }
  const stat = fs.statSync(resolved.file);
  return sendOk(res, {
    name: resolved.name,
    updated_at: stat.mtime.toISOString(),
    size: stat.size,
    enabled: managedActivationService.isEnabled(requestUserId(req), "memory", resolved.name),
    content: fs.readFileSync(resolved.file, "utf8"),
  });
});

router.patch("/xhaus/self-cognition/:name/activation", (req, res) => {
  let resolved;
  try {
    resolved = resolveSelfCognitionFile(req.params.name, req);
  } catch (err) {
    return sendError(res, 40031, "invalid_document_name", 400);
  }
  if (!fs.existsSync(resolved.file)) {
    return sendError(res, 40431, "document_not_found", 404);
  }
  if (typeof req.body?.enabled !== "boolean") {
    return sendError(res, 40034, "invalid_document_activation_state", 400);
  }

  const enabled = managedActivationService.setEnabled(
    requestUserId(req),
    "memory",
    resolved.name,
    req.body.enabled,
  );
  return sendOk(res, {
    name: resolved.name,
    enabled,
  }, enabled ? "self_cognition_enabled" : "self_cognition_disabled");
});

router.put("/xhaus/self-cognition/:name", (req, res) => {
  let resolved;
  try {
    resolved = resolveSelfCognitionFile(req.params.name, req);
  } catch (err) {
    return sendError(res, 40031, "invalid_document_name", 400);
  }

  const content = String(req.body?.content || "").trimEnd();
  if (!content.trim()) {
    return sendError(res, 40032, "missing_document_content", 400);
  }
  if (!fs.existsSync(resolved.file)) {
    return sendError(res, 40431, "document_not_found", 404);
  }

  fs.writeFileSync(resolved.file, `${content}\n`, "utf8");
  const stat = fs.statSync(resolved.file);
  return sendOk(res, {
    name: resolved.name,
    updated_at: stat.mtime.toISOString(),
    size: stat.size,
  }, "self_cognition_updated");
});

router.delete("/xhaus/self-cognition/:name", (req, res) => {
  let resolved;
  try {
    resolved = resolveSelfCognitionFile(req.params.name, req);
  } catch (err) {
    return sendError(res, 40031, "invalid_document_name", 400);
  }

  const existed = fs.existsSync(resolved.file);
  if (existed) {
    fs.rmSync(resolved.file, { force: true });
  }
  managedActivationService.clearItem(requestUserId(req), "memory", resolved.name);
  return sendOk(res, {
    name: resolved.name,
    deleted: existed,
  }, "self_cognition_deleted");
});

router.post("/xhaus/self-cognition", (req, res) => {
  const title = displayTitle(req.body?.title);
  const fileTitle = sanitizeTitle(title);
  const content = String(req.body?.content || "").trim();
  if (!content) {
    return sendError(res, 40030, "missing_document_content", 400);
  }

  const dir = selfCognitionDirFor(req);
  fs.mkdirSync(dir, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
  const fileName = `${fileTitle}.md`;
  const filePath = path.join(dir, fileName);
  const existed = fs.existsSync(filePath);
  const markdown = existed
    ? `\n\n## ${stamp}\n\n${content}\n`
    : `# ${title}\n\n## ${stamp}\n\n${content}\n`;

  if (existed) {
    fs.appendFileSync(filePath, markdown, "utf8");
  } else {
    fs.writeFileSync(filePath, markdown, "utf8");
  }
  managedActivationService.clearItem(requestUserId(req), "memory", fileName);

  return sendOk(res, {
    name: fileName,
    path: filePath,
    mode: existed ? "appended" : "created",
  }, "self_cognition_saved");
});

module.exports = router;
