const api = require("../../services/apiService");
const fusionStore = require("../../services/fusionService");
const conversationStore = require("../../services/conversationService");

const LABELS = {
  request: "需求",
  source: "数据来源",
  provider: "服务来源",
  from: "起点",
  to: "终点",
  distance: "距离",
  eta: "预计时间",
  budget: "预算",
  people: "人数",
  time: "时间",
  status: "状态",
  current: "当前",
  next: "下一步",
  note: "备注",
  availability: "可用性",
  wait_time: "等待时间",
};

function valueText(value) {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join("、");
  if (value && typeof value === "object") return Object.values(value).map(valueText).filter(Boolean).join("、");
  return String(value === undefined || value === null ? "" : value);
}

function nodeItems(node) {
  const data = node && node.data && typeof node.data === "object" ? node.data : {};
  return Object.entries(data)
    .filter(([key, value]) => key !== "request" && valueText(value))
    .slice(0, 6)
    .map(([key, value]) => ({ label: LABELS[key] || key, value: valueText(value) }));
}

function phaseFor(node, artifact) {
  const status = String(node.status || "");
  if (/completed|done|success|skipped/.test(status)) return "completed";
  if (node.id === artifact.active_node_id || /planning|executing|running|waiting_confirmation/.test(status)) return "active";
  if (/failed|error/.test(status)) return "issue";
  return "pending";
}

function decorate(artifact) {
  if (!artifact) return null;
  const nodes = (artifact.nodes || [])
    .filter((item) => item.type !== "progress")
    .map((item, index) => Object.assign({}, item, {
      index: index + 1,
      phase: phaseFor(item, artifact),
      items: nodeItems(item),
    }));
  const issues = nodes.filter((item) => item.phase === "issue");
  return Object.assign({}, artifact, {
    nodes,
    issues,
    progress: fusionStore.progressOf(artifact),
    statusLabel: artifact.status === "completed" ? "已完成" : artifact.status === "waiting_confirmation" ? "待确认" : "进行中",
  });
}

Page({
  data: {
    safeTop: 24,
    conversationId: "",
    focus: "",
    activeTab: "overview",
    artifact: null,
    visibleNodes: [],
    saving: false,
  },

  onLoad(options = {}) {
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    this.setData({
      safeTop: (info && info.statusBarHeight ? info.statusBarHeight : 24) + 4,
      conversationId: decodeURIComponent(options.conversationId || conversationStore.getActiveId() || ""),
      focus: decodeURIComponent(options.focus || ""),
    });
    this.loadArtifact();
  },

  loadArtifact() {
    const artifact = decorate(fusionStore.getArtifact(this.data.conversationId));
    this.setData({ artifact }, () => this.updateVisibleNodes());
  },

  updateVisibleNodes() {
    const artifact = this.data.artifact;
    if (!artifact) return;
    const tab = this.data.activeTab;
    let nodes = artifact.nodes || [];
    if (tab === "schedule") nodes = nodes.filter((item) => ["schedule", "navigation"].includes(item.type));
    if (tab === "list") nodes = nodes.filter((item) => ["location", "price_compare", "reservation", "queue"].includes(item.type));
    if (tab === "notes") nodes = nodes.filter((item) => ["overview", "confirmation", "risk"].includes(item.type));
    this.setData({ visibleNodes: nodes.length ? nodes : artifact.nodes });
  },

  switchTab(e) {
    this.setData({ activeTab: e.currentTarget.dataset.tab || "overview" }, () => this.updateVisibleNodes());
  },

  goBack() { wx.navigateBack(); },

  openMenu() {
    wx.showActionSheet({
      itemList: ["刷新计划", "返回计划中心"],
      success: (result) => {
        if (result.tapIndex === 0) this.loadArtifact();
        if (result.tapIndex === 1) this.goBack();
      },
    });
  },

  confirmPlan() {
    if (this.data.saving || !this.data.artifact) return;
    const conversation = conversationStore.getConversation(this.data.conversationId);
    const session = conversation && conversation.session;
    if (!this.data.artifact.local_fallback && session) {
      this.setData({ saving: true });
      api.request({
        url: "/api/fusion/action",
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.token}`,
          "x-user-id": session.user_id,
          "x-session-id": session.session_id,
        },
        data: {
          conversation_id: this.data.conversationId,
          artifact_id: this.data.artifact.artifact_id,
          action_id: "confirm-plan",
          action_type: "generic",
          label: "确认并保存计划",
          expected_revision: this.data.artifact.revision,
        },
      }).then((response) => {
        const payload = response && response.data && response.data.artifact;
        if (payload) fusionStore.saveArtifact(this.data.conversationId, Object.assign({}, payload, { local_fallback: false }));
        this.setData({ saving: false });
        this.loadArtifact();
        wx.showToast({ title: "计划已保存", icon: "none" });
      }).catch(() => {
        this.setData({ saving: false });
        wx.showToast({ title: "计划保存失败", icon: "none" });
      });
      return;
    }
    fusionStore.confirmArtifact(this.data.conversationId);
    this.loadArtifact();
    wx.showToast({ title: "计划已保存", icon: "none" });
  },
});
