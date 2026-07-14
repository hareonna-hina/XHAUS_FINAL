/* ============================================================
   XHAUS · 纯 UI 动效与交互
   仅负责界面行为：落地页进入、侧边栏/抽屉开合、Tab 切换、
   输入框自增高、滚动等。
   —— 不含任何 fetch / API / 数据逻辑（由 app.js 负责）。
   所有处理都是幂等的 show/hide，可与 app.js 安全共存。
   ============================================================ */
(function () {
  "use strict";

  var $  = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var on = function (el, ev, fn) { if (el) el.addEventListener(ev, fn); };

  /* ---------- 落地页 → 主应用 ---------- */
  // app.js 通常在校验连接后才显示 #appShell；这里只是把切换补全，
  // 让设计本身可独立预览。两者均为幂等 show/hide，不冲突。
  function enterApp() {
    var landing = $("#landing");
    var shell = $("#appShell");
    if (landing) landing.hidden = true;
    if (shell) shell.hidden = false;
    window.scrollTo(0, 0);
    var input = $("#messageInput");
    if (input) try { input.focus(); } catch (e) {}
  }
  on($("#startBtn"), "click", enterApp);
  on($("#startBtnTop"), "click", enterApp);

  /* ---------- 落地页渐入 ---------- */
  requestAnimationFrame(function () {
    var landing = $("#landing");
    if (landing) landing.classList.add("landing-ready");
  });

  /* ---------- 侧边栏：桌面收起 / 移动抽屉 ---------- */
  var grid = function () { return $(".app-grid"); };
  function isMobile() { return window.matchMedia("(max-width: 860px)").matches; }

  on($("#sidebarCollapseBtn"), "click", function () {
    var g = grid(); if (g) g.classList.toggle("sidebar-collapsed");
  });

  function openMobileSidebar() {
    var g = grid(); if (!g) return;
    g.classList.add("sidebar-open");
    if (!$(".sidebar-backdrop")) {
      var bd = document.createElement("div");
      bd.className = "sidebar-backdrop";
      bd.addEventListener("click", closeMobileSidebar);
      g.appendChild(bd);
    }
  }
  function closeMobileSidebar() {
    var g = grid(); if (g) g.classList.remove("sidebar-open");
    var bd = $(".sidebar-backdrop"); if (bd) bd.remove();
  }
  on($("#mobileMenuBtn"), "click", function () {
    var g = grid();
    if (!g) return;
    if (isMobile()) {
      // 移动端：开/合抽屉式侧栏
      if (g.classList.contains("sidebar-open")) closeMobileSidebar();
      else openMobileSidebar();
    } else {
      // 桌面端：作为收起后的展开入口，切换 sidebar-collapsed
      g.classList.toggle("sidebar-collapsed");
    }
  });
  // 移动端选会话 / 新对话后自动收起
  ["#newConversationBtn", "#conversationHistory"].forEach(function (sel) {
    on($(sel), "click", function () { if (isMobile()) closeMobileSidebar(); });
  });

  /* ---------- 设置抽屉 ---------- */
  var drawer = $("#settingsDrawer");
  function openDrawer() { if (drawer) drawer.hidden = false; }
  function closeDrawer() { if (drawer) drawer.hidden = true; }
  on($("#openSettingsBtn"), "click", function () {
    openDrawer();
    if (isMobile()) closeMobileSidebar();
  });
  on($("#closeSettingsBtn"), "click", closeDrawer);
  $$("[data-close-settings]").forEach(function (el) { on(el, "click", closeDrawer); });

  /* ---------- 抽屉内 Tab 切换 ---------- */
  $$(".drawer-tab").forEach(function (tab) {
    on(tab, "click", function () {
      var name = tab.getAttribute("data-tab");
      $$(".drawer-tab").forEach(function (t) { t.classList.toggle("is-active", t === tab); });
      $$(".tab-panel").forEach(function (p) {
        p.classList.toggle("is-active", p.getAttribute("data-panel") === name);
      });
    });
  });

  /* ---------- 文本域自增高 ---------- */
  function autoGrow(el) {
    if (!el) return;
    var max = parseInt(getComputedStyle(el).maxHeight, 10) || 220;
    function resize() {
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, max) + "px";
    }
    el.addEventListener("input", resize);
    resize();
  }
  autoGrow($("#messageInput"));

  // 主输入框：回车发送 / Shift+回车换行（仅触发表单提交，提交由 app.js 处理）
  var msgInput = $("#messageInput");
  on(msgInput, "keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      var form = $("#chatForm");
      if (form && typeof form.requestSubmit === "function") form.requestSubmit();
      else if (form) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    }
  });

  /* ---------- Esc 关闭顶层弹层/抽屉 ---------- */
  on(document, "keydown", function (e) {
    if (e.key !== "Escape") return;
    if (drawer && !drawer.hidden) { closeDrawer(); return; }
    if (isMobile() && grid() && grid().classList.contains("sidebar-open")) closeMobileSidebar();
  });

  /* ---------- 屏宽变化时清理移动态 ---------- */
  window.addEventListener("resize", function () {
    if (!isMobile()) closeMobileSidebar();
  });
})();
