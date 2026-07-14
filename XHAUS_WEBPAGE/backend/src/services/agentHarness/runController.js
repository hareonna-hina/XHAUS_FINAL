const openclawClient = require("../openclawClient");
const historyArchive = require("../historyArchiveService");
const sessionService = require("../sessionService");
const satelliteService = require("../satelliteService");
const taskService = require("../taskService");
const fusionOrchestrator = require("../fusionOrchestratorService");
const fusionArtifactService = require("../fusionArtifactService");
const fusionContextService = require("../fusionContextService");
const {
  buildOpenClawSessionKey,
  buildPersonaSystemPrompt,
  personaRefFromActive,
  resolvePersonaProfile,
  resolveRuntimeAgentId,
} = require("../personaProfileService");
const { getActiveAgent, normalizeAgentId } = require("../xhausSelection");
const { createTraceId } = require("./traceManager");
const runEvents = require("./runEvents");
const { DEFAULT_AGENT, resolveAgent } = require("./agentDirectory");
const { loadRunContext } = require("./contextManager");
const { readableOpenClawError } = require("./openclawError");
const { readableModelError } = require("../llm/modelErrors");
const { resolveModelSelection, ModelRouterError } = require("../llm/modelRouter");
const {
  applyTaskModelContext,
  createTaskModelContext,
  taskModelSessionKey,
} = require("../llm/taskModelContext");
const { createPromptEnvelope } = require("./promptEnvelope");
const { buildOpenClawMessagesFromEnvelope } = require("./promptBuilder");

function encodeFusionEvent(event) {
  const encoded = Buffer.from(JSON.stringify(event), "utf8").toString("base64");
  return `__XHAUS_FUSION_EVENT__${encoded}__END_XHAUS_FUSION_EVENT__`;
}

function appendTaskEvent(taskId, event) {
  if (!event) {
    return;
  }
  if (typeof taskService.appendEvent === "function") {
    taskService.appendEvent(taskId, event);
    return;
  }
  if (typeof taskService.appendDelta === "function") {
    taskService.appendDelta(taskId, encodeFusionEvent(event));
  }
}

function errorResult(code, message, status = 400, data = null) {
  return {
    ok: false,
    error: {
      code,
      message,
      status,
      data,
    },
  };
}

async function persistConversation({
  auth,
  conversationId,
  personaId,
  personaLabel,
  personaProfile,
  personaRef,
  message,
  assistantText,
  satelliteReason,
  traceId,
}) {
  try {
    runEvents.emitRunEvent(traceId, {
      type: "persistence.history.start",
      phase: "persisting",
      message: "Persisting conversation history",
    });
    historyArchive.appendConversation({
      userId: auth.userId,
      sessionId: auth.sessionId,
      agent: personaId,
      userMessage: message,
      assistantMessage: assistantText || "",
    });
    satelliteService.maybeRun(satelliteReason, auth.userId);
    runEvents.emitRunEvent(traceId, {
      type: "persistence.history.done",
      phase: "persisting",
      message: "Conversation history persisted",
      data: {
        satellite_reason: satelliteReason,
      },
    });
  } catch (err) {
    console.error("history_archive_failed", err);
    runEvents.emitRunEvent(traceId, {
      type: "persistence.history.failed",
      phase: "persisting",
      level: "warn",
      message: err && err.message ? err.message : "history_archive_failed",
    });
  }

  try {
    runEvents.emitRunEvent(traceId, {
      type: "persistence.session.start",
      phase: "persisting",
      message: "Persisting session state",
    });
    await sessionService.updateAgent(auth.sessionId, personaId);
    await sessionService.updateConversation(auth.sessionId, conversationId);
    await sessionService.updatePersona(auth.sessionId, {
      id: personaId,
      label: personaLabel,
      value: personaProfile.ok ? personaProfile.value : personaRef,
      source: personaProfile.ok ? personaProfile.kind : "fallback",
    });
    await sessionService.appendMessages(auth.sessionId, [
      { role: "user", content: message },
      { role: "assistant", content: assistantText || "" },
    ]);
    runEvents.emitRunEvent(traceId, {
      type: "persistence.session.done",
      phase: "persisting",
      message: "Session state persisted",
    });
  } catch (err) {
    console.error("session_append_failed", err);
    runEvents.emitRunEvent(traceId, {
      type: "persistence.session.failed",
      phase: "persisting",
      level: "warn",
      message: err && err.message ? err.message : "session_append_failed",
    });
  }
}

async function maybeBuildFusion({
  message,
  history,
  context,
  personaId,
  personaLabel,
  auth,
  conversationId,
  taskId,
  runtimeAgentId,
  taskModelContext,
  traceId,
}) {
  let fusionContext = context.fusionContext || "";
  let fusionEvent = null;
  try {
    runEvents.emitRunEvent(traceId, {
      type: "fusion.plan.start",
      phase: "fusion_planning",
      message: "Building Fusion patch",
      data: {
        has_existing_artifact: Boolean(context.fusionActive),
        task_model_id: taskModelContext?.publicModelId || "agent-default",
        provider_model: taskModelContext?.providerModel || "",
      },
    });
    const fusionPlan = await fusionOrchestrator.buildFusionPatch({
      message,
      history,
      skillContext: context.skillContext,
      persona: {
        id: personaId,
        label: personaLabel,
      },
      userId: auth.userId,
      sessionId: auth.sessionId,
      conversationId,
      taskId,
      runtimeAgentId,
      taskModelContext,
      existingArtifact: context.fusionActive,
      activeContext: fusionContext,
    });
    if (fusionPlan && fusionPlan.type === "fusion.patch" && fusionPlan.payload) {
      const saved = await fusionArtifactService.createOrUpdateArtifact(
        {
          userId: auth.userId,
          sessionId: auth.sessionId,
          conversationId,
          taskId,
        },
        fusionPlan.payload,
      );
      fusionEvent = saved.event;
      appendTaskEvent(taskId, fusionEvent);
      fusionContext = fusionContextService.summarizeArtifact(saved.artifact);
      runEvents.emitRunEvent(traceId, {
        type: "fusion.patch.applied",
        phase: "fusion_planned",
        message: "Fusion patch applied",
        data: {
          event_type: fusionEvent.type || fusionEvent.event || "",
        },
      });
    } else {
      runEvents.emitRunEvent(traceId, {
        type: "fusion.patch.skipped",
        phase: "fusion_planned",
        message: "No Fusion patch produced",
      });
    }
  } catch (err) {
    console.error("fusion_plan_failed", err);
    runEvents.emitRunEvent(traceId, {
      type: "fusion.plan.failed",
      phase: "fusion_planned",
      level: "warn",
      message: err && err.message ? err.message : "fusion_plan_failed",
    });
  }
  return { fusionContext, fusionEvent };
}

async function emitDirectReply({ taskId, directText }) {
  const chunkSize = 24;
  for (let index = 0; index < directText.length; index += chunkSize) {
    taskService.appendDelta(taskId, directText.slice(index, index + chunkSize));
  }
}

async function executeChatRun(run) {
  const {
    auth,
    message,
    session,
    conversationId,
    agent,
    personaId,
    personaLabel,
    personaProfile,
    personaPrompt,
    personaRef,
    runtimeAgentId,
    openclawSessionKey,
    modelSelection,
    taskModelContext,
    task,
    controller,
    traceId,
  } = run;

  const history = session.messages || [];
  runEvents.emitRunEvent(traceId, {
    type: "run.started",
    phase: "starting",
    status: "running",
    message: "Run execution started",
    started_at: new Date().toISOString(),
  });

  runEvents.emitRunEvent(traceId, {
    type: "context.load.start",
    phase: "context_loading",
    message: "Loading run context",
  });
  const context = await loadRunContext({
    message,
    history,
    userId: auth.userId,
    sessionId: auth.sessionId,
    conversationId,
  });
  runEvents.emitRunEvent(traceId, {
    type: "context.load.done",
    phase: "context_loaded",
    message: "Run context loaded",
    data: {
      history_count: history.length,
      skill: context.skillContext ? context.skillContext.skill || "unknown" : "",
      has_memory_context: Boolean(context.memoryContext),
      has_fusion_context: Boolean(context.fusionContext),
      has_fusion_active: Boolean(context.fusionActive),
      direct_reply: Boolean(context.skillContext && context.skillContext.reply),
    },
  });

  const { fusionContext, fusionEvent } = await maybeBuildFusion({
    message,
    history,
    context,
    personaId,
    personaLabel,
    auth,
    conversationId,
    taskId: task.taskId,
    runtimeAgentId,
    taskModelContext,
    traceId,
  });

  const promptEnvelope = createPromptEnvelope({
    run,
    context,
    fusionContext,
    fusionEvent,
    history,
  });
  runEvents.emitRunEvent(traceId, {
    type: "prompt.ready",
    phase: "prompt_ready",
    message: "Prompt envelope created",
    data: {
      schema_version: promptEnvelope.schema_version,
      system_blocks: promptEnvelope.system_blocks.length,
      history_count: promptEnvelope.session.history.length,
      has_backend_result: Boolean(promptEnvelope.backend_result),
    },
  });

  if (context.skillContext && context.skillContext.reply) {
    const directText = context.skillContext.reply;
    try {
      runEvents.emitRunEvent(traceId, {
        type: "direct_reply.start",
        phase: "direct_reply",
        message: "Emitting direct backend reply",
        data: {
          skill: context.skillContext.skill || "",
          chars: directText.length,
        },
      });
      await emitDirectReply({ taskId: task.taskId, directText });
      await persistConversation({
        auth,
        conversationId,
        personaId,
        personaLabel,
        personaProfile,
        personaRef,
        message,
        assistantText: directText,
        satelliteReason: "direct_builtin_skill_reply",
        traceId,
      });
      taskService.finishTask(task.taskId);
      runEvents.completeRun(traceId, {
        mode: "direct_reply",
        assistant_chars: directText.length,
      });
    } catch (err) {
      taskService.failTask(task.taskId, err && err.message ? err.message : "builtin_skill_reply_failed");
      runEvents.failRun(traceId, err, {
        mode: "direct_reply",
      });
    }
    return;
  }

  const openclawMessages = buildOpenClawMessagesFromEnvelope(promptEnvelope);

  let assistantText = "";
  let deltaEvents = 0;
  runEvents.emitRunEvent(traceId, {
    type: "llm.request.start",
    phase: "llm_running",
    message: "OpenClaw chat request started",
    data: {
      model: modelSelection ? modelSelection.id : `openclaw/${runtimeAgentId}`,
      provider_model: modelSelection ? modelSelection.gatewayModelRef : "",
      openclaw_session_key: taskModelSessionKey(taskModelContext),
    },
  });
  openclawClient
    .chatCompletions(applyTaskModelContext({
      messages: openclawMessages,
      metadata: {
        trace_id: traceId,
        prompt_schema_version: promptEnvelope.schema_version,
        task_id: task.taskId,
        session_id: auth.sessionId,
        session_key: openclawSessionKey,
        user_id: auth.userId,
        agent: runtimeAgentId,
        persona: personaId,
      },
      stream: true,
      signal: controller.signal,
      onDelta(delta) {
        assistantText += delta;
        deltaEvents += 1;
        runEvents.incrementCounter(traceId, {
          assistant_delta_events: 1,
          assistant_delta_chars: String(delta || "").length,
        });
        if (deltaEvents === 1) {
          runEvents.emitRunEvent(traceId, {
            type: "llm.delta.first",
            phase: "llm_streaming",
            message: "First assistant delta received",
          });
        }
        taskService.appendDelta(task.taskId, delta);
      },
      onDone() {
        (async () => {
          runEvents.emitRunEvent(traceId, {
            type: "llm.response.done",
            phase: "llm_done",
            message: "OpenClaw chat stream completed",
            data: {
              assistant_chars: assistantText.length,
              delta_events: deltaEvents,
            },
          });
          await persistConversation({
            auth,
            conversationId,
            personaId,
            personaLabel,
            personaProfile,
            personaRef,
            message,
            assistantText,
            satelliteReason: "chat_completed",
            traceId,
          });
          taskService.finishTask(task.taskId);
          runEvents.completeRun(traceId, {
            mode: "openclaw",
            assistant_chars: assistantText.length,
            delta_events: deltaEvents,
          });
        })().catch((err) => {
          console.error("chat_done_finalize_failed", err);
          taskService.finishTask(task.taskId);
          runEvents.failRun(traceId, err, {
            mode: "openclaw_finalize",
          });
        });
      },
    }, taskModelContext))
    .catch((err) => {
      if (controller.signal.aborted) {
        runEvents.emitRunEvent(traceId, {
          type: "run.abort.confirmed",
          phase: "cancelled",
          status: "cancelled",
          message: "OpenClaw request aborted after cancellation",
          ended_at: new Date().toISOString(),
        });
        return;
      }
      const detail = modelSelection
        ? readableModelError(err, modelSelection)
        : readableOpenClawError(err, runtimeAgentId);
      console.error("openclaw_error", detail);
      taskService.failTask(task.taskId, detail);
      runEvents.failRun(traceId, detail, {
        mode: "openclaw",
      });
    });
}

async function createChatRun({ req, auth, message }) {
  const session = await sessionService.getSession(auth.sessionId);
  if (!session || session.userId !== auth.userId) {
    return errorResult(40401, "session_not_found", 404);
  }

  const conversationId = req.body?.conversation_id || session.conversationId || auth.sessionId;
  const activePersona = getActiveAgent(auth.userId);
  const agent = resolveAgent(req, session);
  const personaRef =
    req.body.profile ||
    req.body.persona ||
    personaRefFromActive(activePersona, session.persona?.value || session.agent || DEFAULT_AGENT);
  const personaProfile = resolvePersonaProfile(personaRef, auth.userId);
  const personaPrompt = buildPersonaSystemPrompt(personaProfile);
  const personaId = personaProfile.ok ? normalizeAgentId(personaProfile.id) : agent.id;
  const personaLabel = personaProfile.ok ? personaProfile.label : agent.name;
  let modelSelection = null;
  try {
    modelSelection = resolveModelSelection(req.body?.model);
  } catch (err) {
    if (err instanceof ModelRouterError) {
      return errorResult(err.code, err.message, err.status, err.data);
    }
    throw err;
  }
  const runtimeAgentId = resolveRuntimeAgentId(session, personaId);
  const openclawSessionKey = buildOpenClawSessionKey({
    runtimeAgentId,
    sessionId: auth.sessionId,
  });
  const traceId = createTraceId("xhaus");

  const task = taskService.createTask({
    userId: auth.userId,
    sessionId: auth.sessionId,
    conversationId,
    agent: personaId,
  });
  const controller = new AbortController();
  taskService.attachController(task.taskId, controller);
  const taskModelContext = createTaskModelContext({
    selection: modelSelection,
    runtimeAgentId,
    openclawSessionKey,
    taskId: task.taskId,
  });

  const run = {
    auth,
    message,
    session,
    conversationId,
    agent,
    personaId,
    personaLabel,
    personaProfile,
    personaPrompt,
    personaRef,
    runtimeAgentId,
    openclawSessionKey,
    modelSelection,
    taskModelContext,
    task,
    controller,
    traceId,
  };
  runEvents.registerRun({
    trace_id: traceId,
    task_id: task.taskId,
    user_id: auth.userId,
    session_id: auth.sessionId,
    conversation_id: conversationId,
    runtime_agent_id: runtimeAgentId,
    persona_id: personaId,
    model_id: modelSelection ? modelSelection.id : "agent-default",
  });

  return {
    ok: true,
    response: {
      task_id: task.taskId,
      trace_id: traceId,
      session_id: auth.sessionId,
      agent: personaId,
      runtime_agent: runtimeAgentId,
      model: modelSelection ? modelSelection.id : "agent-default",
      persona: {
        id: personaId,
        label: personaLabel,
        value: personaProfile.ok ? personaProfile.value : personaRef,
        source: personaProfile.ok ? personaProfile.kind : "fallback",
      },
      status: task.status,
    },
    start() {
      runEvents.emitRunEvent(traceId, {
        type: "run.scheduled",
        phase: "scheduled",
        status: "running",
        message: "Run scheduled on event loop",
      });
      setImmediate(() => {
        executeChatRun(run).catch((err) => {
          console.error("agent_harness_run_failed", err);
          taskService.failTask(task.taskId, err && err.message ? err.message : "agent_harness_run_failed");
          runEvents.failRun(traceId, err, {
            mode: "harness",
          });
        });
      });
    },
  };
}

module.exports = {
  createChatRun,
};
