const api = require("../../services/apiService");
const conversationStore = require("../../services/conversationService");
const fusionStore = require("../../services/fusionService");
const markdown = require("../../services/markdownService");

const POLL_INTERVAL_MS = 300;

function makeId() {
  return `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

function makeMessage(role, text) {
  return decorateMessage({
    id: makeId(),
    role,
    text: text || "",
  });
}

function decorateMessage(message) {
  const next = Object.assign({}, message);
  next.blocks = next.role === "assistant" ? markdown.parseMarkdown(next.text || "") : [];
  return next;
}

function prepareMessages(messages) {
  return (messages || []).map(decorateMessage);
}

function titleFromMessages(messages) {
  const user = (messages || []).find((item) => item.role === "user" && item.text);
  return user ? String(user.text).slice(0, 28) : "新的对话";
}

function normalizeAgentForChat(value) {
  const id = String(value || "default_butler").replace(/^custom:/, "").toLowerCase();
  const map = {
    main: "default_butler",
    default_butler: "default_butler",
    emma: "emma",
    franziska: "franziska",
    elegant_maid: "elegant_maid",
  };
  return map[id] || id || "default_butler";
}

function imageForAgent(value, label) {
  const key = `${value || ""} ${label || ""}`.toLowerCase();
  if (key.includes("emma")) return "../../images/xhaus/butler-emma.jpg";
  if (key.includes("franziska")) return "../../images/xhaus/butler-franziska.jpg";
  if (key.includes("maid") || key.includes("女仆")) return "../../images/xhaus/butler-maid.jpg";
  return "../../images/xhaus/butler-default.png";
}

function heroForAgent(value, label) {
  return "../../images/xhaus/dog1.jpg";
}

function fusionView(artifact) {
  if (!artifact) return null;
  const progress = fusionStore.progressOf(artifact);
  const active = (artifact.nodes || []).find((item) => item.id === artifact.active_node_id);
  return Object.assign({}, artifact, {
    progress,
    statusLabel: artifact.status === "completed" ? "已完成" : artifact.status === "waiting_confirmation" ? "待确认" : "进行中",
    subtitle: active ? `正在${active.label || active.title}` : "计划已整理完成",
  });
}

function personaErrorMessage(err) {
  const message = err && err.message ? err.message : "";
  if (/request|fail|timeout|ERR|Network/i.test(message)) {
    return "小程序接口暂不可用，请检查 3001 服务";
  }
  if (message === "xhaus_persona_not_found") {
    return "未找到管家预设，请检查 XHAUS_ROOT";
  }
  if (message === "xhaus_main_not_found") {
    return "未找到 XHAUS/main.py";
  }
  if (message === "custom_profile_agent_sync_failed") {
    return "自定义管家同步失败";
  }
  if (message === "persona_switch_failed") {
    return "管家切换失败";
  }
  return "切换失败";
}

function isExpiredSessionError(err) {
  const message = err && err.message ? err.message : "";
  return ["session_not_found", "invalid_token", "token_mismatch", "missing_token"].includes(message);
}

Page({
  data: {
    hasStarted: false,
    safeTop: 80,
    apiBase: "",
    openclawStatus: "连接中",
    xhausStatus: "idle",
    activeAgentId: "default_butler",
    activeAgentLabel: "默认管家",
    agentAvatar: "../../images/xhaus/butler-default.png",
    agentHeroImage: "../../images/xhaus/dog1.jpg",
    activeConversationId: "",
    conversationTitle: "新的对话",
    messages: [],
    inputValue: "",
    isSending: false,
    isSwitchingPersona: false,
    currentTaskId: "",
    lastSeq: 0,
    scrollTarget: "",
    session: null,
    fusionArtifact: null,
    fusionCardCollapsed: false,
    replyingHint: "正在为你细心整理…",
    quickPrompts: [
      {
        label: "餐饮推荐",
        icon: "♨",
        prompt: "帮我规划今晚吃饭，按我的口味选餐厅并安排路线。",
      },
      {
        label: "出行规划",
        icon: "✈",
        prompt: "帮我规划去目的地的最优出行方案。",
      },
      {
        label: "日程安排",
        icon: "▣",
        prompt: "帮我把今天剩下的事情排成一个详细日程。",
      },
      {
        label: "娱乐放松",
        icon: "♫",
        prompt: "给我安排一个放松的周末娱乐计划。",
      },
    ],
  },

  onLoad() {
    this.pollTimer = null;
    this.statusTimer = null;
    this.currentAssistantId = "";
    this.hasReceivedToken = false;
    this.conversation = null;
    this.conversationLaunchId = 0;
    this.updateSafeTop();
    this.setData({
      apiBase: api.getApiBase(),
    });
  },

  onShow() {
    if (this.data.hasStarted) {
      this.ensureConversationForAppOpen();
    }
  },

  onUnload() {
    this.stopPolling();
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
  },

  updateSafeTop() {
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    const statusBarHeight = info && info.statusBarHeight ? info.statusBarHeight : 24;
    this.setData({ safeTop: statusBarHeight + 4 });
  },

  startExperience() {
    if (this.data.hasStarted) {
      return;
    }
    this.setData({ hasStarted: true });
    api.ensureIdentity()
      .then(() => this.ensureConversationForAppOpen())
      .catch(() => {
        // The chat view can still open; the user will see status feedback.
      });
    this.checkOpenClawStatus();
    this.statusTimer = setInterval(() => this.checkOpenClawStatus(), 9000);
  },

  showIdentity() {
    api.ensureIdentity()
      .then((identity) => {
        wx.showModal({
          title: "身份恢复码",
          content: `当前恢复码：${identity.bind_code || "未生成"}\n换设备时输入这个码可以恢复同一份记忆。`,
          editable: true,
          placeholderText: "输入其他恢复码可切换身份",
          confirmText: "恢复",
          cancelText: "关闭",
          success: (result) => {
            if (!result.confirm) {
              return;
            }
            const code = String(result.content || "").trim();
            if (!code) {
              return;
            }
            api.restoreIdentity(code)
              .then((next) => {
                conversationStore.setActiveId("");
                this.conversation = null;
                this.conversationLaunchId = 0;
                const app = typeof getApp === "function" ? getApp() : null;
                if (app && app.globalData) {
                  app.globalData.conversationLaunchId += 1;
                }
                this.setData({
                  session: null,
                  messages: [],
                  fusionArtifact: null,
                  fusionCardCollapsed: false,
                });
                return conversationStore.syncFromServer()
                  .catch(() => 0)
                  .then(() => this.ensureConversationForAppOpen())
                  .then(() => {
                  wx.showToast({ title: `已恢复 ${next.bind_code}`, icon: "none" });
                });
              })
              .catch(() => wx.showToast({ title: "恢复码无效", icon: "none" }));
          },
        });
      })
      .catch(() => wx.showToast({ title: "身份服务不可用", icon: "none" }));
  },

  createBackendSession() {
    return api.request({
      url: "/api/xhaus/web-session",
      method: "POST",
      data: {},
    }).then((response) => {
      if (!response || response.code !== 0) {
        throw new Error((response && response.message) || "session_failed");
      }
      const payload = response.data || {};
      return {
        user_id: payload.user_id,
        session_id: payload.session_id,
        token: payload.token,
        expiresAt: Date.now() + (payload.expires_in || 7200) * 1000,
      };
    });
  },

  ensureConversationForAppOpen() {
    const app = typeof getApp === "function" ? getApp() : null;
    const nextLaunchId = app && app.globalData ? app.globalData.conversationLaunchId : 1;
    if (this.conversation && this.conversationLaunchId === nextLaunchId) {
      return Promise.resolve(this.conversation);
    }
    this.conversationLaunchId = nextLaunchId;
    this.stopPolling();
    this.currentAssistantId = "";
    return this.createNewConversation();
  },

  restoreActiveConversation() {
    const activeId = conversationStore.getActiveId();
    const existing = activeId ? conversationStore.getConversation(activeId) : null;
    const identity = api.getIdentity && api.getIdentity();
    const identityUserId = identity && identity.user_id;
    if (existing) {
      if (existing.session && existing.session.expiresAt > Date.now() && (!identityUserId || existing.session.user_id === identityUserId)) {
        this.conversation = existing;
        this.setConversationData(existing);
        return Promise.resolve(existing);
      }
      return this.createBackendSession().then((session) => {
        const refreshed = conversationStore.saveConversation(Object.assign({}, existing, { session }));
        this.conversation = refreshed;
        this.setConversationData(refreshed);
        return refreshed;
      });
    }
    return this.createNewConversation();
  },

  createNewConversation() {
    return this.createBackendSession().then((session) => {
      const conversation = conversationStore.createConversation({
        session,
        agentId: this.data.activeAgentId,
        agentLabel: this.data.activeAgentLabel,
        agentAvatar: this.data.agentAvatar,
        agentHeroImage: this.data.agentHeroImage,
      });
      this.conversation = conversation;
      this.setConversationData(conversation);
      return conversation;
    });
  },

  setConversationData(conversation) {
    const messages = prepareMessages(conversation.messages || []);
    const fusionArtifact = fusionView(fusionStore.getArtifact(conversation.id));
    const agentId = conversation.agentId || this.data.activeAgentId;
    const agentLabel = conversation.agentLabel || this.data.activeAgentLabel;
    this.setData({
      activeConversationId: conversation.id,
      conversationTitle: conversation.title || titleFromMessages(messages),
      session: conversation.session || null,
      messages,
      activeAgentId: normalizeAgentForChat(agentId),
      activeAgentLabel: agentLabel,
      agentAvatar: normalizeAgentForChat(agentId) === "default_butler"
        ? imageForAgent(agentId, agentLabel)
        : (conversation.agentAvatar || imageForAgent(agentId, agentLabel)),
      agentHeroImage: conversation.agentHeroImage || heroForAgent(agentId, agentLabel),
      fusionArtifact,
      fusionCardCollapsed: false,
      scrollTarget: messages.length ? `msg-${messages[messages.length - 1].id}` : "",
    });
  },

  persistConversation() {
    if (!this.conversation) {
      return;
    }
    const messages = this.data.messages.map((item) => ({
      id: item.id,
      role: item.role,
      text: item.text || "",
    }));
    const autoTitle = titleFromMessages(messages);
    const useCustomTitle = !!this.conversation.customTitle;
    this.conversation = conversationStore.saveConversation(Object.assign({}, this.conversation, {
      title: useCustomTitle ? (this.data.conversationTitle || autoTitle) : autoTitle,
      customTitle: useCustomTitle,
      agentId: this.data.activeAgentId,
      agentLabel: this.data.activeAgentLabel,
      agentAvatar: this.data.agentAvatar,
      agentHeroImage: this.data.agentHeroImage,
      session: this.data.session,
      messages,
    }));
    this.setData({
      conversationTitle: this.conversation.title,
      activeConversationId: this.conversation.id,
    });
  },

  checkOpenClawStatus() {
    api.request({ url: "/api/openclaw/status" })
      .then((response) => {
        const payload = (response && response.data) || {};
        const status = payload.ok ? (payload.writable === false ? "待授权" : "在线") : "离线";
        this.setData({ openclawStatus: status });
      })
      .catch(() => this.setData({ openclawStatus: "离线" }));
  },

  switchPersona(options = {}) {
    const choice = options.choice;
    if (!choice || this.data.isSwitchingPersona) {
      return Promise.resolve();
    }
    const id = normalizeAgentForChat(choice.value || choice.agent_id || "main");
    const label = String(choice.label || choice.name || "默认管家").replace(/（我的管家）$/, "");
    const agentAvatar = String(choice.image || choice.avatar || imageForAgent(id, label));
    const agentHeroImage = String(choice.heroImage || heroForAgent(id, label));
    this.setData({
      activeAgentId: id,
      activeAgentLabel: label,
      agentAvatar,
      agentHeroImage,
      xhausStatus: "已切换",
      isSwitchingPersona: false,
    });
    this.persistConversation();
    if (!options.silent) {
      wx.showToast({ title: `已切换到 ${label}`, icon: "none" });
    }
    return Promise.resolve();
  },

  randomPersona() {
    if (this.data.isSwitchingPersona) {
      return;
    }
    wx.navigateTo({
      url: "/pages/persona/index",
      events: {
        personaSelected: (choice) => {
          if (choice && choice.index) {
            this.switchPersona({ choice });
          }
        },
      },
    });
  },

  newConversation() {
    this.stopPolling();
    this.currentAssistantId = "";
    this.createNewConversation().then(() => {
      wx.showToast({ title: "已新建对话", icon: "none" });
    }).catch(() => wx.showToast({ title: "创建对话失败", icon: "none" }));
  },

  openSkillPage() {
    wx.navigateTo({ url: "/pages/skill/index" });
  },

  openMemoryPage() {
    wx.navigateTo({ url: "/pages/memory/index" });
  },

  openSatellitePage() {
    wx.navigateTo({ url: "/pages/memory/index?tab=satellite" });
  },

  openHomePage() {
    wx.showToast({ title: "已在首页", icon: "none" });
  },

  openMePage() {
    wx.navigateTo({ url: "/pages/me/index" });
  },

  openHistoryPage() {
    this.persistConversation();
    wx.navigateTo({ url: "/pages/history/index" });
  },

  showStatusNotice() {
    wx.showToast({
      title: `OpenClaw ${this.data.openclawStatus} · ${this.data.activeAgentLabel}`,
      icon: "none",
    });
  },

  closeFusionCard() {
    this.setData({ fusionCardCollapsed: true });
  },

  restoreFusionCard() {
    this.setData({ fusionCardCollapsed: false });
  },

  openFusionCenter() {
    const conversationId = this.data.activeConversationId;
    if (!conversationId || !this.data.fusionArtifact) return;
    wx.navigateTo({
      url: `/pages/fusionCenter/index?conversationId=${encodeURIComponent(conversationId)}`,
    });
  },

  applyFusionEvent(event) {
    const normalized = event && typeof event === "object" ? event : {};
    const type = normalized.type || normalized.event;
    if (type !== "fusion.patch") return false;
    const payload = normalized.payload || normalized;
    const saved = fusionStore.saveArtifact(this.data.activeConversationId, Object.assign({}, payload, {
      local_fallback: false,
    }));
    this.setData({
      fusionArtifact: fusionView(saved),
      fusionCardCollapsed: payload.auto_open === false,
    });
    return true;
  },

  editConversationTitle() {
    const current = this.data.conversationTitle || "新的对话";
    wx.showModal({
      title: "编辑对话名称",
      editable: true,
      content: current,
      placeholderText: "输入新的对话名称",
      confirmText: "保存",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        const title = String(result.content || current).trim() || current;
        this.setData({ conversationTitle: title });
        if (this.conversation) {
          this.conversation = conversationStore.saveConversation(Object.assign({}, this.conversation, {
            title,
            customTitle: true,
          }));
        }
      },
    });
  },

  onInputChange(e) {
    this.setData({ inputValue: e.detail.value });
  },

  fillPrompt(e) {
    this.setData({ inputValue: e.currentTarget.dataset.prompt || "" });
  },

  sendMessage() {
    const text = String(this.data.inputValue || "").trim();
    if (!text || this.data.isSending) {
      return;
    }
    if (!this.data.session || this.data.session.expiresAt <= Date.now()) {
      this.createNewConversation().then(() => this.sendMessage());
      return;
    }

    const userMessage = makeMessage("user", text);
    const assistantMessage = makeMessage("assistant", "");
    assistantMessage.pending = true;
    this.currentAssistantId = assistantMessage.id;
    this.hasReceivedToken = false;
    let fusionArtifact = fusionStore.getArtifact(this.data.activeConversationId);
    if (fusionStore.shouldTrigger(text, fusionArtifact)) {
      fusionArtifact = fusionStore.createArtifact({
        conversationId: this.data.activeConversationId,
        message: text,
      });
    }
    this.setData({
      messages: this.data.messages.concat([userMessage, assistantMessage]),
      inputValue: "",
      isSending: true,
      currentTaskId: "",
      lastSeq: 0,
      scrollTarget: `msg-${assistantMessage.id}`,
      fusionArtifact: fusionView(fusionArtifact),
      fusionCardCollapsed: false,
    });
    this.persistConversation();

    const session = this.data.session;
    const sendChatRequest = (currentSession) => api.request({
      url: "/api/chat",
      method: "POST",
      data: {
        user_id: currentSession.user_id,
        session_id: currentSession.session_id,
        token: currentSession.token,
        message: text,
        agent: normalizeAgentForChat(this.data.activeAgentId),
        agent_label: this.data.activeAgentLabel,
        use_active_agent: false,
        client: "wechat_miniprogram",
      },
    });

    sendChatRequest(session)
      .catch((err) => {
        if (isExpiredSessionError(err)) {
          return this.createBackendSession().then((freshSession) => {
            this.setData({ session: freshSession });
            if (this.conversation) {
              this.conversation = conversationStore.saveConversation(Object.assign({}, this.conversation, {
                session: freshSession,
              }));
            }
            return sendChatRequest(freshSession);
          });
        }
        throw err;
      })
      .then((response) => {
        if (!response || response.code !== 0) {
          throw new Error((response && response.message) || "chat_failed");
        }
        const taskId = response.data && response.data.task_id;
        if (!taskId) {
          throw new Error("missing_task_id");
        }
        this.setData({ currentTaskId: taskId, lastSeq: 0 });
        this.startPolling(taskId);
      })
      .catch((err) => this.handleChatError(err));
  },

  startPolling(taskId) {
    this.stopPolling();
    const poll = () => {
      const session = this.data.session;
      if (!session || this.data.currentTaskId !== taskId) {
        return;
      }
      api.request({
        url: `/api/chat/${taskId}?since=${this.data.lastSeq}`,
        headers: {
          Authorization: `Bearer ${session.token}`,
          "x-user-id": session.user_id,
          "x-session-id": session.session_id,
        },
      })
        .then((response) => {
          if (!response || response.code !== 0) {
            throw new Error((response && response.message) || "poll_failed");
          }
          const payload = response.data || {};
          const deltas = payload.deltas || [];
          deltas.forEach((delta) => {
            if (!this.applyFusionEvent(delta)) {
              this.appendAssistantDelta(delta.content || "");
            }
          });
          (payload.events || []).forEach((event) => this.applyFusionEvent(event));
          this.setData({ lastSeq: payload.seq || this.data.lastSeq });

          if (payload.status === "done") {
            this.finishTask();
            return;
          }
          if (payload.status === "error" || payload.status === "cancelled") {
            this.handleChatError(new Error(payload.error || "task_error"));
            return;
          }
          this.pollTimer = setTimeout(poll, POLL_INTERVAL_MS);
        })
        .catch((err) => this.handleChatError(err));
    };
    poll();
  },

  appendAssistantDelta(content) {
    if (!content) return;
    if (!this.hasReceivedToken) {
      this.hasReceivedToken = true;
      const artifact = fusionStore.updateTaskPhase(this.data.activeConversationId, "first_token");
      if (artifact) this.setData({ fusionArtifact: fusionView(artifact) });
    }
    const messages = this.data.messages.map((item) => {
      if (item.id !== this.currentAssistantId) return item;
      return decorateMessage(Object.assign({}, item, { text: `${item.text || ""}${content}`, pending: false }));
    });
    this.setData({
      messages,
      scrollTarget: `msg-${this.currentAssistantId}`,
    });
  },

  finishTask() {
    this.stopPolling();
    this.currentAssistantId = "";
    const artifact = fusionStore.updateTaskPhase(this.data.activeConversationId, "done");
    this.setData({
      isSending: false,
      currentTaskId: "",
      fusionArtifact: fusionView(artifact || this.data.fusionArtifact),
    });
    this.persistConversation();
  },

  handleChatError(err) {
    console.error("chat_error", err);
    this.stopPolling();
    const raw = err && err.message ? err.message : "";
    const detail = /request|fail|timeout|Network/i.test(raw)
      ? "小程序接口暂不可用：请确认 envList.js 指向远程 3001 服务。"
      : /Unknown agent id|404/i.test(raw)
        ? "当前管家还没有在 OpenClaw 注册完成，请先换管家并等待 XHAUS 完成初始化。"
        : raw || "OpenClaw 暂时没有返回，请检查网关与模型服务。";
    const messages = this.data.messages.map((item) => {
      if (item.id !== this.currentAssistantId) return item;
      return decorateMessage(Object.assign({}, item, {
        text: item.text || detail,
      }));
    });
    this.currentAssistantId = "";
    this.setData({
      messages,
      isSending: false,
      currentTaskId: "",
    });
    this.persistConversation();
    wx.showToast({ title: "对话失败", icon: "none" });
  },

  stopPolling() {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  },
});
