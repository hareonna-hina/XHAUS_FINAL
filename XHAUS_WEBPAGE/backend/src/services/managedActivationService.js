const fs = require("fs");
const path = require("path");
const identityService = require("./identityService");

const STATE_FILE = "managed-activation.json";
const KIND_KEYS = {
  skill: "skills",
  memory: "memories",
};

function emptyState() {
  return {
    version: 1,
    disabled: {
      skills: [],
      memories: [],
    },
  };
}

function kindKey(kind) {
  const key = KIND_KEYS[String(kind || "").trim()];
  if (!key) {
    const error = new Error("invalid_managed_item_kind");
    error.code = "invalid_managed_item_kind";
    throw error;
  }
  return key;
}

function activationFile(userId) {
  return identityService.userPath(userId, STATE_FILE);
}

function normalizeNames(value) {
  return Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((item) => String(item || "").trim())
      .filter(Boolean),
  )).sort((a, b) => a.localeCompare(b));
}

function normalizeState(value) {
  const source = value && typeof value === "object" ? value : {};
  const disabled = source.disabled && typeof source.disabled === "object" ? source.disabled : {};
  return {
    version: 1,
    disabled: {
      skills: normalizeNames(disabled.skills),
      memories: normalizeNames(disabled.memories),
    },
  };
}

function readState(userId) {
  const safeUserId = identityService.safeUserId(userId);
  if (!safeUserId) {
    return emptyState();
  }
  const file = activationFile(safeUserId);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return emptyState();
    }
    const error = new Error("managed_activation_state_unreadable");
    error.code = "managed_activation_state_unreadable";
    error.cause = err;
    throw error;
  }
  try {
    return normalizeState(JSON.parse(raw));
  } catch (err) {
    // A partially written preference file must not make every Skill and
    // Memory switch unusable. The next successful toggle rewrites it using
    // the normalized state in writeState().
    return emptyState();
  }
}

function writeState(userId, value) {
  const file = activationFile(userId);
  const state = normalizeState(value);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
  return state;
}

function disabledNames(userId, kind) {
  return readState(userId).disabled[kindKey(kind)].slice();
}

function isEnabled(userId, kind, name) {
  const normalizedName = String(name || "").trim();
  if (!normalizedName) {
    return true;
  }
  return !disabledNames(userId, kind).includes(normalizedName);
}

function setEnabled(userId, kind, name, enabled) {
  const normalizedName = String(name || "").trim();
  if (!normalizedName) {
    const error = new Error("missing_managed_item_name");
    error.code = "missing_managed_item_name";
    throw error;
  }

  const key = kindKey(kind);
  const state = readState(userId);
  const names = new Set(state.disabled[key]);
  if (enabled) {
    names.delete(normalizedName);
  } else {
    names.add(normalizedName);
  }
  state.disabled[key] = Array.from(names);
  writeState(userId, state);
  return enabled !== false;
}

function clearItem(userId, kind, name) {
  return setEnabled(userId, kind, name, true);
}

function openClawWorkspaces(openClawRoot, userId = "") {
  const root = path.resolve(
    openClawRoot || path.join(process.env.USERPROFILE || process.env.HOME || "", ".openclaw"),
  );
  if (!fs.existsSync(root)) {
    return [];
  }
  const safeUserId = identityService.safeUserId(userId);
  const suffix = safeUserId ? safeUserId.replace(/^u_/, "").slice(0, 10) : "";
  return fs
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
}

function removeSkillFromWorkspaces(skillName, openClawRoot, userId = "") {
  const name = String(skillName || "").trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(name) || name === "." || name === "..") {
    return ["invalid_skill_name"];
  }

  const warnings = [];
  for (const workspace of openClawWorkspaces(openClawRoot, userId)) {
    const targetDir = path.join(workspace, "skills", name);
    try {
      fs.rmSync(targetDir, { recursive: true, force: true });
    } catch (err) {
      warnings.push(`${workspace}: ${err.message}`);
    }
  }
  return warnings;
}

function pruneDisabledSkills(userId, openClawRoot) {
  return disabledNames(userId, "skill").flatMap((name) =>
    removeSkillFromWorkspaces(name, openClawRoot, userId).map((warning) => `${name}: ${warning}`),
  );
}

module.exports = {
  clearItem,
  disabledNames,
  isEnabled,
  pruneDisabledSkills,
  removeSkillFromWorkspaces,
  setEnabled,
};
