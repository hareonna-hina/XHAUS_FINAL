const FUSION_EVENT_INSTRUCTION =
  "本轮右侧 App Fusion 可视化窗口已根据上下文创建。请保持文字回复简洁，不要在聊天消息中插入大型表格或伪 UI；只需自然说明你已把结构化计划放到右侧，并继续给出必要解释。";

function block({ id, source, trust, text, metadata = {} }) {
  return {
    id,
    source,
    trust,
    text: String(text || ""),
    metadata,
  };
}

function createPromptEnvelope({
  run,
  context,
  fusionContext,
  fusionEvent,
  history,
}) {
  const systemBlocks = [
    block({
      id: "persona",
      source: "persona_profile",
      trust: "configured_profile",
      text: run.personaPrompt || run.agent.defaultSystemPrompt,
      metadata: {
        agent_id: run.agent.id,
        persona_id: run.personaId,
        persona_label: run.personaLabel,
        persona_source: run.personaProfile.ok ? run.personaProfile.kind : "fallback",
      },
    }),
  ];

  if (context.skillContext && context.skillContext.prompt) {
    systemBlocks.push(block({
      id: "backend_skill_result",
      source: "xhaus_tool_registry",
      trust: "backend_result",
      text: context.skillContext.prompt,
      metadata: {
        skill: context.skillContext.skill || "",
        mode: context.skillContext.mode || "result",
      },
    }));
  }

  if (fusionEvent) {
    systemBlocks.push(block({
      id: "fusion_event_instruction",
      source: "fusion_orchestrator",
      trust: "runtime_instruction",
      text: FUSION_EVENT_INSTRUCTION,
      metadata: {
        event_type: fusionEvent.type || fusionEvent.event || "",
      },
    }));
  }

  if (fusionContext) {
    systemBlocks.push(block({
      id: "fusion_active_context",
      source: "fusion_workspace",
      trust: "ui_artifact_state",
      text: `Active App Fusion context. Use this as structured state and keep the chat reply natural; do not duplicate the whole canvas in text.\n${fusionContext}`,
    }));
  }

  if (context.memoryContext) {
    systemBlocks.push(block({
      id: "self_cognition_memory",
      source: "xhaus_self_cognition",
      trust: "user_memory",
      text: `以下是用户在网页端保存的自我认知与偏好文档。它们是长期记忆，回答时必须优先参考：\n${context.memoryContext}`,
    }));
  }

  return {
    schema_version: 1,
    trace_id: run.traceId,
    user: {
      user_id: run.auth.userId,
      session_id: run.auth.sessionId,
      conversation_id: run.conversationId,
    },
    agent: {
      runtime_agent_id: run.runtimeAgentId,
      openclaw_session_key: run.openclawSessionKey,
      persona_id: run.personaId,
      persona_label: run.personaLabel,
    },
    input: {
      text: run.message,
    },
    session: {
      history: Array.isArray(history) ? history : [],
    },
    backend_result: context.skillContext || null,
    system_blocks: systemBlocks.filter((item) => item.text),
  };
}

module.exports = {
  createPromptEnvelope,
};
