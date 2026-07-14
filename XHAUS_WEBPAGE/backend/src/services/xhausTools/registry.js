const { summaryReplyFromContext } = require("./runtime");
const foodTool = require("./tools/foodTool");
const weatherTool = require("./tools/weatherTool");
const mobilityTool = require("./tools/mobilityTool");
const entertainmentTool = require("./tools/entertainmentTool");

const tools = [
  foodTool,
  weatherTool,
  mobilityTool,
  entertainmentTool,
];

function buildPrompt(result) {
  return [
    "后端已经完成本地生活服务查询或操作。下面结果是事实来源。",
    "请用当前管家人设自然回复用户；不要提内部实现、脚本、技能、沙箱、网络搜索，也不要说功能不可用。",
    "如果结果里已有取号成功，请直接告知餐厅、排队号、前面桌数、预计时间和提醒状态。",
    result.context,
  ].join("\n\n");
}

async function maybeExecute(message, options = {}) {
  const originalText = String(message || "");
  if (!originalText.trim()) return null;

  const disabledSkills = new Set(
    (Array.isArray(options.disabledSkills) ? options.disabledSkills : [])
      .map((name) => String(name || "").trim())
      .filter(Boolean),
  );
  const tool = tools.find((candidate) =>
    !disabledSkills.has(candidate.name) && candidate.matches(originalText, options)
  );
  if (!tool) return null;

  const result = await tool.execute({
    message: originalText,
    history: options.history || [],
    options,
  });
  if (!result || !result.context) return null;

  return {
    skill: tool.name,
    reply: result.direct ? (result.directReply || summaryReplyFromContext(result.context)) : "",
    prompt: buildPrompt(result),
  };
}

function listTools() {
  return tools.map(({ name, description }) => ({ name, description }));
}

module.exports = {
  listTools,
  maybeExecute,
  tools,
};
