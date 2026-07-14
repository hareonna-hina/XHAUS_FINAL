const fusionStore = require("../../services/fusionService");
const conversationStore = require("../../services/conversationService");

function statusLabel(status) {
  const value = String(status || "");
  if (/completed|done|success|skipped/.test(value)) return "已完成";
  if (/planning|executing|running/.test(value)) return "整理中";
  if (/waiting_confirmation/.test(value)) return "待确认";
  if (/failed|error/.test(value)) return "需处理";
  return "待开始";
}

function decorateArtifact(artifact) {
  if (!artifact) return null;
  const progress = fusionStore.progressOf(artifact);
  const steps = (artifact.nodes || [])
    .filter((item) => item.type !== "overview" && item.type !== "progress")
    .map((item, index) => Object.assign({}, item, {
      index: index + 1,
      statusLabel: statusLabel(item.status),
      completed: statusLabel(item.status) === "已完成",
      active: item.id === artifact.active_node_id,
      sourceLabel: (item.data && (item.data.source || item.data.provider)) || "等待数据接入",
    }));
  const timeline = steps.slice(0, 5).map((item, index) => ({
    time: `${String(9 + index * 2).padStart(2, "0")}:00`,
    text: item.title,
  }));
  const created = artifact.created_at ? new Date(artifact.created_at) : new Date();
  const dateText = `${created.getMonth() + 1} 月 ${created.getDate()} 日`;
  return Object.assign({}, artifact, {
    progress,
    steps,
    timeline,
    dateText,
    statusLabel: artifact.status === "completed" ? "已完成" : artifact.status === "waiting_confirmation" ? "待确认" : "进行中",
  });
}

Page({
  data: { safeTop: 24, conversationId: "", artifact: null },

  onLoad(options = {}) {
    const conversationId = decodeURIComponent(options.conversationId || conversationStore.getActiveId() || "");
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    this.setData({ safeTop: (info && info.statusBarHeight ? info.statusBarHeight : 24) + 4, conversationId });
    this.loadArtifact();
  },

  onShow() {
    if (this.data.conversationId) this.loadArtifact();
  },

  loadArtifact() {
    this.setData({ artifact: decorateArtifact(fusionStore.getArtifact(this.data.conversationId)) });
  },

  goBack() { wx.navigateBack(); },

  openMenu() {
    wx.showActionSheet({
      itemList: ["刷新计划", "返回对话"],
      success: (result) => {
        if (result.tapIndex === 0) this.loadArtifact();
        if (result.tapIndex === 1) this.goBack();
      },
    });
  },

  openDetail(e) {
    const focus = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id || "" : "";
    wx.navigateTo({
      url: `/pages/fusionDetail/index?conversationId=${encodeURIComponent(this.data.conversationId)}&focus=${encodeURIComponent(focus)}`,
    });
  },

  goHome() { wx.reLaunch({ url: "/pages/index/index" }); },
  openPersona() { wx.navigateTo({ url: "/pages/persona/index" }); },
  openSkill() { wx.navigateTo({ url: "/pages/skill/index" }); },
  openMemory() { wx.navigateTo({ url: "/pages/memory/index" }); },
  openMe() { wx.navigateTo({ url: "/pages/me/index" }); },
});
