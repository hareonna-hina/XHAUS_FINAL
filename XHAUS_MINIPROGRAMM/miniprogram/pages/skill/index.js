const api = require("../../services/apiService");

const BASE_ABILITIES = [
  {
    icon: "🚗",
    title: "交通方案",
    description: "比较出行方式，估算路线与时间",
    enabled: true,
  },
  {
    icon: "🧳",
    title: "旅行规划",
    description: "规划行程、景点、住宿与预算",
    enabled: true,
  },
  {
    icon: "🍽",
    title: "餐厅预订",
    description: "帮你搜索、预订心仪餐厅",
    enabled: true,
  },
  {
    icon: "🎵",
    title: "娱乐推荐",
    description: "推荐电影、演出、活动等娱乐内容",
    enabled: false,
  },
];

const MORE_ABILITIES = [
  {
    icon: "📅",
    title: "日程提醒",
    description: "重要日程及时提醒，不错过每一个安排",
    enabled: true,
  },
  {
    icon: "🎁",
    title: "送礼建议",
    description: "根据场景和对象，推荐合适的礼物",
    enabled: false,
  },
];

const SKILL_ICONS = ["⭐", "🧩", "💡", "🪄", "📌", "🔧"];
const ABILITY_SETTINGS_KEY_PREFIX = "xhaus_skill_ability_settings_v2";

function abilitySettingsKey() {
  const identity = api.getIdentity && api.getIdentity();
  const userId = identity && identity.user_id ? String(identity.user_id) : "anonymous";
  return `${ABILITY_SETTINGS_KEY_PREFIX}:${encodeURIComponent(userId)}`;
}

function decorateSkill(item, index) {
  const rawName = String(item.name || "未命名 Skill");
  return Object.assign({}, item, {
    icon: SKILL_ICONS[index % SKILL_ICONS.length],
    title: rawName.replace(/[-_]+/g, " "),
    description: item.updated_at ? `最近更新 ${String(item.updated_at).slice(0, 10)}` : "点击查看详情与编辑",
    enabled: item.enabled !== false,
  });
}

Page({
  data: {
    safeTop: 80,
    skillName: "",
    skillContent: "",
    forceSkill: false,
    installing: false,
    loadingSkills: false,
    skills: [],
    moreAbilities: MORE_ABILITIES,
    enabledCount: 0,
    showManager: false,
  },

  onLoad() {
    this.updateSafeTop();
    this.loadAbilitySettings();
    this.loadSkills();
  },

  onShow() {
    this.loadAbilitySettings();
    this.loadSkills();
  },

  updateSafeTop() {
    const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : null;
    this.setData({ safeTop: (info && info.statusBarHeight ? info.statusBarHeight : 24) + 4 });
  },

  goBack() {
    wx.navigateBack();
  },

  onSkillNameInput(e) {
    this.setData({ skillName: e.detail.value });
  },

  onSkillContentInput(e) {
    this.setData({ skillContent: e.detail.value });
  },

  onForceSkillChange(e) {
    this.setData({ forceSkill: e.detail.value });
  },

  loadAbilitySettings() {
    let settings = {};
    try {
      settings = wx.getStorageSync(abilitySettingsKey()) || {};
    } catch (err) {
      settings = {};
    }
    this.setData({
      moreAbilities: MORE_ABILITIES.map((item) => Object.assign({}, item, {
        enabled: Object.prototype.hasOwnProperty.call(settings, item.title) ? !!settings[item.title] : item.enabled,
      })),
    });
  },

  toggleAbility(e) {
    const title = e.currentTarget.dataset.title;
    const enabled = !!(e.detail && e.detail.value);
    if (!title) return;
    const moreAbilities = this.data.moreAbilities.map((item) => (
      item.title === title ? Object.assign({}, item, { enabled }) : item
    ));
    const settings = {};
    moreAbilities.forEach((item) => { settings[item.title] = !!item.enabled; });
    try {
      wx.setStorageSync(abilitySettingsKey(), settings);
    } catch (err) {
      // Keep the current state even if persistence is unavailable.
    }
    this.setData({ moreAbilities });
    wx.showToast({ title: enabled ? `已开启${title}` : `已关闭${title}`, icon: "none" });
  },

  toggleSkill(e) {
    const name = String(e.currentTarget.dataset.name || "");
    const enabled = !!(e.detail && e.detail.value);
    if (!name) return;
    const skills = this.data.skills.map((item) => (
      item.name === name ? Object.assign({}, item, { enabled }) : item
    ));
    this.setData({ skills });
    api.request({
      url: `/api/xhaus/skills/${encodeURIComponent(name)}/enabled`,
      method: "POST",
      data: { enabled },
    })
      .then((response) => {
        const saved = response && response.data && response.data.skill;
        if (!saved) return;
        this.setData({
          skills: this.data.skills.map((item, index) => (
            item.name === name ? decorateSkill(saved, index) : item
          )),
        });
      })
      .catch(() => {
        this.loadSkills();
        wx.showToast({ title: "Skill 状态保存失败", icon: "none" });
      });
  },

  useExampleSkill() {
    wx.showModal({
      title: "能力使用指南",
      content: "已启用的 Skill 会自动参与管家的任务判断。点击能力可查看和编辑，长按或进入管理区可以删除；管理区支持直接填写并创建 SKILL.md。",
      confirmText: "管理 Skill",
      cancelText: "知道了",
      success: (result) => {
        if (result.confirm) this.setData({ showManager: true });
      },
    });
  },

  toggleManager() {
    this.setData({ showManager: !this.data.showManager });
  },

  loadSkills() {
    this.setData({ loadingSkills: true });
    api.request({
      url: "/api/xhaus/skills",
    })
      .then((response) => {
        const data = (response && response.data) || {};
        const skills = (data.skills || []).map(decorateSkill);
        this.setData({
          loadingSkills: false,
          skills,
          enabledCount: skills.length,
        });
      })
      .catch(() => {
        this.setData({ loadingSkills: false, skills: [] });
      });
  },

  openSkill(e) {
    const name = e.currentTarget.dataset.name;
    if (!name) {
      return;
    }
    wx.navigateTo({
      url: `/pages/skillDetail/index?name=${encodeURIComponent(name)}`,
    });
  },

  deleteSkill(e) {
    const name = e.currentTarget.dataset.name;
    if (!name) {
      return;
    }
    wx.showModal({
      title: "删除 Skill",
      content: `确定删除 ${name} 吗？OpenClaw workspace 里的副本也会一起清理。`,
      confirmText: "删除",
      confirmColor: "#9b5227",
      success: (modal) => {
        if (!modal.confirm) {
          return;
        }
        api.request({
          url: `/api/xhaus/skills/${encodeURIComponent(name)}`,
          method: "DELETE",
        })
          .then(() => {
            wx.showToast({ title: "已删除", icon: "none" });
            this.loadSkills();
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

  createSkill() {
    const skillName = String(this.data.skillName || "").trim();
    const skillContent = String(this.data.skillContent || "").trim();
    if (!skillName) {
      wx.showToast({ title: "请输入 Skill 名称", icon: "none" });
      return;
    }
    if (!skillContent) {
      wx.showToast({ title: "请输入 Skill 内容", icon: "none" });
      return;
    }
    this.setData({ installing: true });
    api.request({
      url: "/api/xhaus/skills/create",
      method: "POST",
      data: {
        name: skillName,
        content: skillContent,
        force: this.data.forceSkill,
      },
    })
      .then(() => {
        this.setData({
          installing: false,
          skillName: "",
          skillContent: "",
          showManager: false,
        });
        this.loadSkills();
        wx.showToast({ title: "Skill 已创建", icon: "none" });
      })
      .catch((err) => {
        this.setData({ installing: false });
        const message = err && err.message;
        const title = message === "invalid_skill_name"
          ? "名称仅可含中文、字母、数字或 -_ ."
          : message === "skill_already_exists"
            ? "同名 Skill 已存在，请开启覆盖"
            : message === "missing_skill_content"
              ? "请输入 Skill 内容"
              : "创建失败";
        wx.showToast({ title, icon: "none" });
      });
  },
});
