function renderSystemPrompt(envelope) {
  return (envelope.system_blocks || [])
    .map((item) => item && item.text ? item.text : "")
    .filter(Boolean)
    .join("\n\n");
}

function buildUserMessageContentFromEnvelope(envelope) {
  const message = envelope.input?.text || "";
  const skillContext = envelope.backend_result;
  if (!skillContext || !skillContext.prompt) {
    return message;
  }
  if (skillContext.mode === "hint") {
    return `${message}

[BACKEND_HINT]
${skillContext.prompt}

[REPLY_RULE]
请先结合对话历史解析用户指代，再基于后端结果回复；不要提内部实现、脚本、技能或沙箱。`;
  }
  return `${message}

[BACKEND_RESULT]
${skillContext.prompt}

[REPLY_RULE]
请基于 BACKEND_RESULT 里的事实自然回复，不要提内部实现、脚本、技能或沙箱，不要说功能不可用。`;
}

function buildOpenClawMessagesFromEnvelope(envelope) {
  return [
    {
      role: "system",
      content: renderSystemPrompt(envelope),
    },
    ...(envelope.session?.history || []),
    {
      role: "user",
      content: buildUserMessageContentFromEnvelope(envelope),
    },
  ];
}

module.exports = {
  buildOpenClawMessagesFromEnvelope,
  buildUserMessageContentFromEnvelope,
  renderSystemPrompt,
};
