const fs = require("fs");
const path = require("path");
const builtinSkillExecutor = require("../builtinSkillExecutor");
const fusionArtifactService = require("../fusionArtifactService");
const fusionContextService = require("../fusionContextService");
const identityService = require("../identityService");
const managedActivationService = require("../managedActivationService");
const { XHAUS_ROOT } = require("../projectPaths");

const MAX_MEMORY_CHARS = 8000;

function selfCognitionDir(userId) {
  return identityService.safeUserId(userId)
    ? identityService.userPath(userId, "self_cognition")
    : path.join(XHAUS_ROOT, "runtime", "self_cognition");
}

function loadSelfCognitionContext(userId) {
  const dir = selfCognitionDir(userId);
  if (!fs.existsSync(dir)) {
    return "";
  }
  const disabledMemories = new Set(
    managedActivationService.disabledNames(userId, "memory"),
  );

  const docs = fs
    .readdirSync(dir)
    .filter((name) =>
      name.endsWith(".md") &&
      name !== "Satellite-自动进化报告.md" &&
      !disabledMemories.has(name)
    )
    .map((name) => {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      return { name, file, updated: stat.mtimeMs };
    })
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 8);

  const chunks = [];
  let total = 0;
  for (const doc of docs) {
    try {
      const content = fs.readFileSync(doc.file, "utf8").trim();
      if (!content) {
        continue;
      }
      const block = `【${doc.name}】\n${content}`;
      chunks.push(block);
      total += block.length;
      if (total >= MAX_MEMORY_CHARS) {
        break;
      }
    } catch (err) {
      // Skip unreadable documents; memory is supplemental context.
    }
  }
  return chunks.join("\n\n").slice(0, MAX_MEMORY_CHARS);
}

async function loadFusionContext({ userId, sessionId, conversationId }) {
  try {
    const activeResult = await fusionArtifactService.getActiveArtifact({
      userId,
      sessionId,
      conversationId,
    });
    const fusionContext = await fusionContextService.loadActiveContext({
      userId,
      sessionId,
      conversationId,
    });
    return {
      fusionActive: activeResult.artifact || null,
      fusionContext,
    };
  } catch (err) {
    console.error("fusion_context_load_failed", err);
    return {
      fusionActive: null,
      fusionContext: "",
    };
  }
}

async function loadSkillContext(message, history, userId) {
  try {
    return await builtinSkillExecutor.maybeExecute(message, {
      history,
      disabledSkills: managedActivationService.disabledNames(userId, "skill"),
    });
  } catch (err) {
    console.error("builtin_skill_execute_failed", err);
    return {
      skill: "unknown",
      reply: "餐厅服务暂时没有返回完整结果，我会先记下这次需求，建议稍后再试。",
    };
  }
}

async function loadRunContext({ message, history, userId, sessionId, conversationId }) {
  const memoryContext = loadSelfCognitionContext(userId);
  const fusion = await loadFusionContext({ userId, sessionId, conversationId });
  const skillContext = await loadSkillContext(message, history, userId);

  return {
    memoryContext,
    skillContext,
    ...fusion,
  };
}

module.exports = {
  loadRunContext,
  loadSelfCognitionContext,
};
