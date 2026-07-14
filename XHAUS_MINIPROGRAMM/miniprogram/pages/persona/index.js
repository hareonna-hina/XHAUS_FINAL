const api = require("../../services/apiService");
const conversationStore = require("../../services/conversationService");

const FALLBACK_CHOICES = [
  { index: 1, value: "default_butler", label: "默认管家", kind: "preset" },
  { index: 2, value: "elegant_maid", label: "优雅女仆", kind: "preset" },
  { index: 3, value: "Emma", label: "Emma", kind: "preset" },
  { index: 4, value: "Franziska", label: "Franziska", kind: "preset" },
];

function imageForChoice(item) {
  const avatarUrl = String(item.avatar_url || item.avatarUrl || "").trim();
  if (avatarUrl) {
    return /^(https?:|data:)/i.test(avatarUrl)
      ? avatarUrl
      : `${api.getApiBase()}${avatarUrl.startsWith("/") ? "" : "/"}${avatarUrl}`;
  }
  const key = `${item.value || ""} ${item.label || ""}`.toLowerCase();
  if (key.includes("emma")) return "../../images/xhaus/butler-emma.jpg";
  if (key.includes("franziska")) return "../../images/xhaus/butler-franziska.jpg";
  if (key.includes("maid") || key.includes("女仆")) return "../../images/xhaus/butler-maid.jpg";
  if (item.kind === "custom_profile") return "../../images/xhaus/dog2.jpg";
  return "../../images/xhaus/butler-default.png";
}

function displayLabel(item) {
  const label = String(item.label || "").trim();
  return item.kind === "custom_profile"
    ? label.replace(/[（(]我的管家[）)]$/, "").trim()
    : label;
}

function heroForChoice(item) {
  return "../../images/xhaus/dog1.jpg";
}

function descriptionForChoice(item) {
  const key = `${item.value || ""} ${item.label || ""}`.toLowerCase();
  if (key.includes("emma")) return "温柔、细致、注重陪伴与秩序感的私人管家。";
  if (key.includes("franziska")) return "聪明、有锋芒的私人管家，适合生活安排、偏好记忆与任务拆解。";
  if (key.includes("maid") || key.includes("女仆")) return "优雅细致、富有仪式感的侍人格。";
  if (item.kind === "custom_profile") return "你的专属自定义管家，使用你亲手设定的人设文件。";
  return "沉稳可靠的服务型管家人格。";
}

function skillForChoice(item) {
  const key = `${item.value || ""} ${item.label || ""}`.toLowerCase();
  if (key.includes("emma")) return "擅长：陪伴、秩序感、日程整理";
  if (key.includes("franziska")) return "擅长：任务拆解、偏好记忆、生活安排";
  if (key.includes("maid") || key.includes("女仆")) return "擅长：细节照料、仪式感、生活服务";
  if (item.kind === "custom_profile") return "擅长：你的专属设定";
  return "擅长：稳定执行、服务协助、日常陪伴";
}

function normalizedKey(value) {
  return String(value || "")
    .replace(/^custom:/, "")
    .replace(/^main$/, "default_butler")
    .toLowerCase();
}

function currentConversationAgent() {
  const activeId = conversationStore.getActiveId();
  const conversation = activeId ? conversationStore.getConversation(activeId) : null;
  return {
    id: normalizedKey(conversation && conversation.agentId),
    label: String((conversation && conversation.agentLabel) || ""),
  };
}

function chooseFeatured(choices) {
  const active = currentConversationAgent();
  return choices.find((item) => {
    const key = normalizedKey(item.value);
    const label = String(item.label || "");
    return key === active.id || (active.label && label.includes(active.label));
  }) || choices[0] || null;
}

function decorateChoice(item) {
  const decorated = Object.assign({}, item, {
    label: displayLabel(item),
    kindLabel: item.kind === "custom_profile" ? "我的自定义管家" : "系统预设管家",
    canDelete: item.kind === "custom_profile",
    profileId: String(item.value || "").replace(/^custom:/, ""),
    image: imageForChoice(item),
    heroImage: heroForChoice(item),
    description: descriptionForChoice(item),
    skillText: skillForChoice(item),
    tag: item.kind === "custom_profile" ? "自定义" : (item.index === 2 ? "人气" : ""),
    isCreate: item.kind === "custom_create",
  });
  decorated.image = imageForChoice(decorated);
  return decorated;
}

Page({
  data: {
    safeTop: 80,
    loading: true,
    choices: [],
    otherChoices: [],
    featured: null,
  },

  onLoad() {
    this.updateSafeTop();
    this.loadChoices();
  },

  onShow() {
    if (!this.data.loading) {
      this.loadChoices();
    }
  },

  updateSafeTop() {
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    this.setData({ safeTop: (info && info.statusBarHeight ? info.statusBarHeight : 24) + 4 });
  },

  loadChoices() {
    this.setData({ loading: true });
    api.request({ url: "/api/xhaus/presets" })
      .then((response) => {
        const choices = ((response && response.data && response.data.choices) || [])
          .filter((item) => item.kind !== "custom")
          .map(decorateChoice);
        const finalChoices = choices.length ? choices : FALLBACK_CHOICES.map(decorateChoice);
        const featured = chooseFeatured(finalChoices);
        this.setData({
          loading: false,
          choices: finalChoices,
          otherChoices: finalChoices.filter((item) => !featured || item.index !== featured.index),
          featured,
        });
      })
      .catch((err) => {
        console.error("persona_presets_failed", err);
        const fallback = FALLBACK_CHOICES.map(decorateChoice);
        this.setData({ loading: false, choices: fallback, otherChoices: fallback.slice(1), featured: fallback[0] });
        wx.showToast({ title: "管家列表加载失败，请检查 3001 接口", icon: "none" });
      });
  },

  goBack() {
    wx.navigateBack();
  },

  selectPersona(e) {
    const index = Number(e.currentTarget.dataset.index || 0);
    const choice = this.data.choices.find((item) => item.index === index);
    if (!choice) {
      return;
    }
    const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
    if (channel && channel.emit) {
      channel.emit("personaSelected", choice);
    }
    wx.navigateBack();
  },

  createProfile() {
    wx.navigateTo({ url: "/pages/customProfile/index?fresh=1" });
  },

  deletePersona(e) {
    const profileId = e.currentTarget.dataset.id;
    const label = e.currentTarget.dataset.label || "这个管家";
    if (!profileId) {
      return;
    }
    wx.showModal({
      title: "删除管家",
      content: `确定删除「${label}」吗？这会删除它的自定义人设文件和对应 workspace，不会影响系统预设。`,
      confirmText: "删除",
      confirmColor: "#9b5227",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        wx.showLoading({ title: "删除中" });
        api.request({
          url: `/api/xhaus/custom-profiles/${encodeURIComponent(profileId)}`,
          method: "DELETE",
        })
          .then(() => {
            wx.hideLoading();
            wx.showToast({ title: "已删除", icon: "success" });
            this.loadChoices();
          })
          .catch((err) => {
            wx.hideLoading();
            wx.showToast({
              title: (err && err.message) || "删除失败",
              icon: "none",
            });
          });
      },
    });
  },
});
