const api = require("../../services/apiService");

Page({
  data: {
    safeTop: 80,
    title: "我的偏好与节奏",
    content: "",
    saving: false,
    docs: [],
    satelliteStatus: "状态读取中",
    satelliteRunning: false,
    satelliteActioning: false,
    proposal: null,
  },

  onLoad() {
    this.satelliteTimer = null;
    this.updateSafeTop();
    this.loadDocs();
    this.loadSatelliteStatus();
    this.loadProposal();
  },

  onShow() {
    this.loadProposal();
  },

  onUnload() {
    this.stopSatellitePolling();
  },

  updateSafeTop() {
    if (typeof wx.getMenuButtonBoundingClientRect !== "function") {
      return;
    }
    const rect = wx.getMenuButtonBoundingClientRect();
    if (rect && rect.bottom) {
      this.setData({ safeTop: rect.bottom + 10 });
    }
  },

  onTitleInput(e) {
    this.setData({ title: e.detail.value });
  },

  onContentInput(e) {
    this.setData({ content: e.detail.value });
  },

  saveCognition() {
    const title = String(this.data.title || "").trim();
    const content = String(this.data.content || "").trim();
    if (!content) {
      wx.showToast({ title: "请输入内容", icon: "none" });
      return;
    }
    this.setData({ saving: true });
    api.request({
      url: "/api/xhaus/self-cognition",
      method: "POST",
      data: { title, content },
    })
      .then(() => {
        this.setData({
          saving: false,
          content: "",
        });
        wx.showToast({ title: "已保存", icon: "none" });
        this.loadDocs();
      })
      .catch(() => {
        this.setData({ saving: false });
        wx.showToast({ title: "保存失败", icon: "none" });
      });
  },

  loadDocs() {
    api.request({ url: "/api/xhaus/self-cognition" })
      .then((response) => {
        this.setData({
          docs: ((response && response.data && response.data.documents) || []).slice(0, 20),
        });
      })
      .catch(() => this.setData({ docs: [] }));
  },

  formatSatelliteStatus(data) {
    const turns = typeof data.recent_turns === "number" ? `近两周 ${data.recent_turns} 条` : "近两周统计中";
    const status = data.running ? "运行中" : data.last_message || data.status || "待运行";
    return `${status} · ${turns}`;
  },

  loadSatelliteStatus() {
    return api.request({ url: "/api/xhaus/satellite/status" })
      .then((response) => {
        const data = (response && response.data) || {};
        this.setData({
          satelliteStatus: this.formatSatelliteStatus(data),
          satelliteRunning: !!data.running,
        });
        const terminal = ["proposal_ready", "applied", "rejected", "no_changes", "error"];
        if (terminal.includes(data.status)) {
          this.stopSatellitePolling();
          this.loadProposal();
        }
        if (data.status === "applied") {
          this.loadDocs();
        }
        return data;
      })
      .catch(() => this.setData({ satelliteStatus: "Satellite 不可用" }));
  },

  loadProposal() {
    return api.request({ url: "/api/xhaus/satellite/proposal" })
      .then((response) => {
        const proposal = response && response.data && response.data.proposal;
        const lifecycle = proposal && proposal.lifecycle;
        const spec = (lifecycle && lifecycle.skill_spec) || {};
        const evaluation = (lifecycle && lifecycle.evaluation_summary) || {};
        const evaluationScore = evaluation.score || evaluation;
        const shadow = (lifecycle && lifecycle.shadow_summary) || {};
        const cognition = lifecycle && lifecycle.cognition_proposal;
        const cognitionItems = Array.isArray(cognition) ? cognition : ((cognition && cognition.proposals) || []);
        this.setData({
          proposal: proposal ? {
            runId: proposal.run_id,
            name: spec.display_name || spec.name || (lifecycle.forge_summary && lifecycle.forge_summary.skill_name) || (cognitionItems.length ? "认知文档更新" : "待命名 Skill"),
            purpose: spec.problem || spec.rationale || (lifecycle.capability_decision && lifecycle.capability_decision.reason) || "根据近期历史沉淀可复用能力",
            evaluationText: spec.name
              ? `Evaluation ${evaluationScore.final_score != null ? evaluationScore.final_score : "-"} · ${evaluationScore.allowed_for_shadow === false ? "未通过" : "已通过"}`
              : "本提案不包含 Skill 变更",
            shadowText: spec.name
              ? `Shadow ${shadow.success === false ? "未通过" : "已通过"}${shadow.success_rate != null ? ` · ${(Number(shadow.success_rate) * 100).toFixed(0)}%` : ""}`
              : "无需 Shadow 验证",
            cognitionText: cognitionItems.length ? `包含 ${cognitionItems.length} 项认知文档建议` : "无认知文档变更",
          } : null,
        });
      })
      .catch(() => this.setData({ proposal: null }));
  },

  applyProposal() {
    if (!this.data.proposal || this.data.satelliteActioning) return;
    this.setData({ satelliteActioning: true });
    api.request({ url: "/api/xhaus/satellite/apply", method: "POST", data: { run_id: this.data.proposal.runId } })
      .then(() => {
        this.setData({ satelliteActioning: false, proposal: null, satelliteStatus: "建议已应用并生效" });
        this.loadDocs();
        wx.showToast({ title: "已应用", icon: "none" });
      })
      .catch(() => { this.setData({ satelliteActioning: false }); wx.showToast({ title: "应用失败", icon: "none" }); });
  },

  rejectProposal() {
    if (!this.data.proposal || this.data.satelliteActioning) return;
    this.setData({ satelliteActioning: true });
    api.request({ url: "/api/xhaus/satellite/reject", method: "POST", data: { run_id: this.data.proposal.runId } })
      .then(() => {
        this.setData({ satelliteActioning: false, proposal: null, satelliteStatus: "建议已拒绝，现有内容未改变" });
        wx.showToast({ title: "已拒绝", icon: "none" });
      })
      .catch(() => { this.setData({ satelliteActioning: false }); wx.showToast({ title: "拒绝失败", icon: "none" }); });
  },

  startSatellitePolling() {
    this.stopSatellitePolling();
    this.satelliteTimer = setInterval(() => this.loadSatelliteStatus(), 3000);
  },

  stopSatellitePolling() {
    if (this.satelliteTimer) {
      clearInterval(this.satelliteTimer);
      this.satelliteTimer = null;
    }
  },

  runSatelliteNow() {
    if (this.data.satelliteRunning) {
      return;
    }
    this.setData({
      satelliteRunning: true,
      satelliteStatus: "Satellite 正在整理近两周历史",
    });
    api.request({
      url: "/api/xhaus/satellite/run",
      method: "POST",
      data: { force: true, async: true },
    })
      .then((response) => {
        const data = (response && response.data) || {};
        this.setData({
          satelliteRunning: true,
          satelliteStatus: data.running ? this.formatSatelliteStatus(data) : "Satellite 已提交后台运行",
        });
        wx.showToast({ title: "Satellite 已开始运行", icon: "none" });
        this.startSatellitePolling();
      })
      .catch(() => {
        this.setData({ satelliteStatus: "正在确认后台状态..." });
        this.startSatellitePolling();
        wx.showToast({ title: "正在确认状态", icon: "none" });
      });
  },

  openDocument(e) {
    const name = e.currentTarget.dataset.name;
    if (!name) {
      return;
    }
    wx.navigateTo({
      url: `/pages/document/index?name=${encodeURIComponent(name)}`,
    });
  },

  deleteDocument(e) {
    const name = e.currentTarget.dataset.name;
    if (!name) {
      return;
    }
    wx.showModal({
      title: "删除文档",
      content: `确定删除 ${name} 吗？`,
      confirmText: "删除",
      confirmColor: "#9b5227",
      success: (modal) => {
        if (!modal.confirm) {
          return;
        }
        api.request({
          url: `/api/xhaus/self-cognition/${encodeURIComponent(name)}`,
          method: "DELETE",
        })
          .then(() => {
            wx.showToast({ title: "已删除", icon: "none" });
            this.loadDocs();
          })
          .catch((err) => {
            wx.showToast({
              title: (err && err.message) || "删除失败",
              icon: "none",
            });
          });
      },
    });
  },
});
