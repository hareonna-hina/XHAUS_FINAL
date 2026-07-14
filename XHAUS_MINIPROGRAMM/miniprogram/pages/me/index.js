const api = require("../../services/apiService");
const conversationStore = require("../../services/conversationService");

function maskBindCode(code) {
  const value = String(code || "");
  const tail = value.slice(-4) || "----";
  return `••••  ••••  ••••  ${tail}`;
}

function currentAgentLabel() {
  const activeId = conversationStore.getActiveId();
  const conversation = activeId ? conversationStore.getConversation(activeId) : null;
  return (conversation && conversation.agentLabel) || "默认管家";
}

Page({
  data: {
    safeTop: 80,
    bindCode: "",
    maskedBindCode: "••••  ••••  ••••  ----",
    revealCode: false,
    currentButler: "默认管家",
    skillCount: 0,
    memoryCount: 0,
    satelliteLabel: "读取中",
  },

  onLoad() {
    this.updateSafeTop();
  },

  onShow() {
    this.setData({ currentButler: currentAgentLabel() });
    this.loadIdentity();
    this.loadOverview();
  },

  updateSafeTop() {
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    this.setData({ safeTop: (info && info.statusBarHeight ? info.statusBarHeight : 24) + 4 });
  },

  loadIdentity() {
    api.ensureIdentity()
      .then((identity) => {
        const bindCode = identity.bind_code || "";
        this.setData({
          bindCode,
          maskedBindCode: maskBindCode(bindCode),
        });
      })
      .catch(() => {
        this.setData({
          bindCode: "",
          maskedBindCode: "身份服务不可用",
        });
      });
  },

  loadOverview() {
    api.request({ url: "/api/xhaus/skills" })
      .then((response) => {
        const skills = (response && response.data && response.data.skills) || [];
        this.setData({ skillCount: skills.length });
      })
      .catch(() => this.setData({ skillCount: 0 }));

    api.request({ url: "/api/xhaus/self-cognition" })
      .then((response) => {
        const docs = (response && response.data && response.data.documents) || [];
        const memoryCount = docs.filter((item) => {
          const name = String((item && item.name) || "").toLowerCase();
          return !name.includes("satellite") && !name.includes("自动进化") && !name.includes("总结");
        }).length;
        this.setData({ memoryCount });
      })
      .catch(() => this.setData({ memoryCount: 0 }));

    api.request({ url: "/api/xhaus/satellite/status" })
      .then((response) => {
        const data = (response && response.data) || {};
        const label = data.running ? "正在生成" : data.status === "completed" ? "本周报告已生成" : "等待生成";
        this.setData({ satelliteLabel: label });
      })
      .catch(() => this.setData({ satelliteLabel: "暂不可用" }));
  },

  showBindCode() {
    if (!this.data.bindCode) {
      wx.showToast({ title: "恢复码暂不可用", icon: "none" });
      return;
    }
    this.setData({ revealCode: !this.data.revealCode });
  },

  copyBindCode() {
    if (!this.data.bindCode) {
      wx.showToast({ title: "恢复码暂不可用", icon: "none" });
      return;
    }
    wx.setClipboardData({
      data: this.data.bindCode,
      success: () => wx.showToast({ title: "已复制", icon: "none" }),
    });
  },

  goHome() {
    wx.navigateBack({
      delta: 1,
      fail: () => wx.reLaunch({ url: "/pages/index/index" }),
    });
  },

  openPersona() {
    wx.navigateTo({ url: "/pages/persona/index" });
  },

  openSkill() {
    wx.navigateTo({ url: "/pages/skill/index" });
  },

  openMemory() {
    wx.navigateTo({ url: "/pages/memory/index" });
  },

  openHistory() {
    wx.navigateTo({ url: "/pages/history/index" });
  },

  showOverviewStatus() {
    wx.showToast({ title: `Satellite：${this.data.satelliteLabel}`, icon: "none" });
  },

  openMeMenu() {
    wx.showActionSheet({
      itemList: ["历史对话", "使用恢复码"],
      success: (result) => {
        if (result.tapIndex === 0) this.openHistory();
        if (result.tapIndex === 1) this.restoreIdentity();
      },
    });
  },

  restoreIdentity() {
    wx.showModal({
      title: "使用恢复码",
      editable: true,
      placeholderText: "输入恢复码",
      confirmText: "恢复",
      success: (result) => {
        const code = String(result.content || "").trim();
        if (!result.confirm || !code) return;
        api.restoreIdentity(code)
          .then(() => conversationStore.syncFromServer().catch(() => 0))
          .then(() => {
            conversationStore.setActiveId("");
            const app = typeof getApp === "function" ? getApp() : null;
            if (app && app.globalData) {
              app.globalData.conversationLaunchId += 1;
            }
            this.setData({ revealCode: false });
            this.loadIdentity();
            this.loadOverview();
            wx.showToast({ title: "身份已恢复", icon: "none" });
          })
          .catch(() => wx.showToast({ title: "恢复码无效", icon: "none" }));
      },
    });
  },

  noop() {},
});
