const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xhuas-fusion-"));
process.env.FUSION_DEV_USERS_ROOT = tmpRoot;
process.env.FUSION_RELATION_AI_ENABLED = "0";

const artifactService = require("../services/fusionArtifactService");
const fusionOrchestrator = require("../services/fusionOrchestratorService");
const navigationAdapter = require("../services/adapters/navigationAdapter");
const priceAdapter = require("../services/adapters/priceAdapter");
const scheduleAdapter = require("../services/adapters/scheduleAdapter");
const openclawClient = require("../services/openclawClient");
const fusionRoutes = require("../routes/fusion");
const sessionService = require("../services/sessionService");
const { signToken } = require("../utils/token");
const workspaceService = require("../services/fusionWorkspaceService");

function loadPublicAppForRenderTest() {
  const source = fs
    .readFileSync(path.join(__dirname, "../../public/app.js"), "utf8")
    .replace(/\nboot\(\);\s*$/, "\n");
  const classList = {
    add() {},
    remove() {},
    toggle() {},
    contains() { return false; },
  };
  const element = {
    style: {},
    classList,
    appendChild() {},
    setAttribute() {},
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const context = {
    console,
    URL,
    Date,
    Math,
    crypto: { randomUUID: () => "test-id" },
    window: { innerWidth: 1200, addEventListener() {} },
    document: {
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement() { return Object.assign({}, element, { classList: Object.assign({}, classList) }); },
      head: { appendChild() {} },
      body: Object.assign({}, element, { contains() { return true; } }),
      addEventListener() {},
    },
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {},
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.runInAppContext = (script) => vm.runInContext(script, context);
  return context;
}

function patch(title) {
  return {
    artifact_id: "fusion_same",
    title,
    nodes: [
      {
        id: "overview",
        type: "overview",
        title: "Overview",
        data: { title },
      },
    ],
    edges: [],
  };
}

async function fusionRouteRequest(pathname, headers = {}) {
  const url = new URL(pathname, "http://xhaus.local");
  return new Promise((resolve, reject) => {
    const normalizedHeaders = Object.fromEntries(
      Object.entries(headers).map(([key, value]) => [String(key).toLowerCase(), value]),
    );
    const req = {
      method: "GET",
      url: url.pathname.replace(/^\/api/, "") + url.search,
      originalUrl: url.pathname + url.search,
      headers: normalizedHeaders,
      query: Object.fromEntries(url.searchParams.entries()),
      body: {},
    };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
        return this;
      },
      setHeader() {
        return this;
      },
      end() {
        resolve({ status: this.statusCode, body: null });
        return this;
      },
    };
    fusionRoutes.handle(req, res, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({ status: 404, body: { code: 404, message: "not_found", data: null } });
    });
  });
}

async function fusionAuthHeaders(seed) {
  const session = await sessionService.createSessionWithId({
    sessionId: `s_${seed}`,
    userId: `u_${seed}`,
    openid: `openid_${seed}`,
  });
  const token = signToken({
    userId: session.userId,
    sessionId: session.sessionId,
  });
  return {
    Authorization: `Bearer ${token}`,
    "x-user-id": session.userId,
    "x-session-id": session.sessionId,
  };
}

test("stores fusion artifacts under isolated user workspaces", async () => {
  await artifactService.createOrUpdateArtifact(
    { userId: "u_user_a", sessionId: "s_a", conversationId: "conv_shared", taskId: "t_a" },
    patch("User A plan"),
  );
  await artifactService.createOrUpdateArtifact(
    { userId: "u_user_b", sessionId: "s_b", conversationId: "conv_shared", taskId: "t_b" },
    patch("User B plan"),
  );

  const aWorkspace = workspaceService.resolveFusionUserWorkspace({ userId: "u_user_a" });
  const bWorkspace = workspaceService.resolveFusionUserWorkspace({ userId: "u_user_b" });
  assert.ok(fs.existsSync(path.join(aWorkspace.userRoot, ".fusion")));
  assert.ok(fs.existsSync(path.join(bWorkspace.userRoot, ".fusion")));

  const a = await artifactService.getActiveArtifact({ userId: "u_user_a", sessionId: "s_a", conversationId: "conv_shared" });
  const b = await artifactService.getActiveArtifact({ userId: "u_user_b", sessionId: "s_b", conversationId: "conv_shared" });
  assert.equal(a.artifact.title, "User A plan");
  assert.equal(b.artifact.title, "User B plan");
});

test("serializes concurrent patches by user conversation and artifact", async () => {
  const context = { userId: "u_user_a", sessionId: "s_a", conversationId: "conv_parallel", taskId: "t_parallel" };
  const results = await Promise.all([
    artifactService.createOrUpdateArtifact(context, patch("First")),
    artifactService.createOrUpdateArtifact(context, {
      artifact_id: "fusion_same",
      title: "Second",
      operations: [{ op: "patch_node_data", node_id: "overview", data: { step: "second" } }],
    }),
  ]);

  const active = await artifactService.getActiveArtifact(context);
  assert.equal(results.length, 2);
  assert.equal(active.artifact.revision, 2);
  assert.equal(active.artifact.nodes.find((node) => node.id === "overview").data.step, "second");
});

test("falls back when artifact json is damaged", async () => {
  const context = { userId: "u_user_a", sessionId: "s_a", conversationId: "conv_corrupt", taskId: "t_corrupt" };
  await artifactService.createOrUpdateArtifact(context, patch("Corruptible"));
  const workspace = workspaceService.resolveFusionUserWorkspace(context);
  const conversation = workspaceService.conversationPaths(workspace, "conv_corrupt");
  const active = workspaceService.readJsonSafe(conversation.activeFile, null).value;
  const activation = workspaceService.activationPaths(conversation, active.activation_id);
  fs.writeFileSync(activation.artifactFile, "{bad json", "utf8");
  const result = await artifactService.getActiveArtifact(context);
  assert.equal(result.artifact, null);
  assert.ok(result.error);
});

test("detects planning from conversational context without relying on explicit plan words", async () => {
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "附近有没有安静一点、适合聊天的推荐？",
    history: [{ role: "user", content: "今晚想带两个朋友吃清淡一点，人均别太高。" }],
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_context",
    taskId: "t_context",
  });

  assert.ok(patchEvent);
  assert.equal(patchEvent.decision, "create");
  assert.ok(patchEvent.payload.nodes.some((node) => node.type === "location"));
});

test("fills location candidates from the butler restaurant reply on a follow-up turn", async () => {
  const restaurantReply = [
    "主人，以下是目前的规划情况：",
    "晚饭方面，望京附近为你找到 5 家推荐餐厅：",
    "| # | 餐厅 | 评分 | 人均 |",
    "|---|------|:----:|:----:|",
    "| 1 | **松子日本料理**（日料） | ⭐4.8 | ¥168 |",
    "| 2 | **金鲷居酒屋**（日料·刺身·清酒） | ⭐4.7 | ¥128 |",
    "| 3 | **四季民福烤鸭·望京店**（北京菜） | ⭐4.7 | ¥145 |",
    "| 4 | **海底捞火锅·望京店**（24h营业） | ⭐4.6 | ¥135 |",
    "| 5 | **大桶韩国烤肉**（韩式烤肉） | ⭐4.6 | ¥118 |",
  ].join("\n");
  const existingArtifact = {
    artifact_id: "fusion_butler_locations",
    title: "北京交通大学到清华大学及望京行程",
    status: "planning",
    active_node_id: "schedule",
    nodes: [
      { id: "overview", type: "overview", title: "计划总览", data: { request: "明天去美团望京总部并安排晚饭" } },
      { id: "navigation", type: "navigation", title: "出行方案", status: "completed", data: {} },
      { id: "schedule", type: "schedule", title: "日程安排", status: "ready", data: {} },
    ],
    edges: [],
  };

  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "明天的计划",
    history: [
      {
        role: "user",
        content: "帮我现在从北京交通大学导航到清华大学，同时我明天去美团望京总部，再推荐望京晚饭",
      },
      { role: "assistant", content: restaurantReply },
    ],
    existingArtifact,
    skillContext: null,
    now: "2026-07-14T12:41:49.000Z",
    userId: "u_butler_locations",
    sessionId: "s_butler_locations",
    conversationId: "conv_butler_locations",
    taskId: "t_butler_locations",
  });

  const locationNode = patchEvent.payload.nodes.find((node) => node.id === "location_candidates");
  assert.ok(locationNode);
  assert.deepEqual(
    locationNode.data.options.map((option) => option.name),
    ["松子日本料理", "金鲷居酒屋", "四季民福烤鸭·望京店", "海底捞火锅·望京店", "大桶韩国烤肉"],
  );
  assert.equal(locationNode.data.options[0].rating, 4.8);
  assert.equal(locationNode.data.options[0].pricePerPerson, 168);
  assert.doesNotMatch(JSON.stringify(locationNode.data.options), /待接入真实地点服务/);
});

test("location candidate details render every restaurant returned by the butler", () => {
  const app = loadPublicAppForRenderTest();
  const html = app.runInAppContext(`renderFusionOptionsList({ options: [
    { name: "松子日本料理", price: "人均 ¥168" },
    { name: "金鲷居酒屋", price: "人均 ¥128" },
    { name: "四季民福烤鸭·望京店", price: "人均 ¥145" },
    { name: "海底捞火锅·望京店", price: "人均 ¥135" },
    { name: "大桶韩国烤肉", price: "人均 ¥118" }
  ] })`);

  assert.match(html, /大桶韩国烤肉/);
  assert.equal((html.match(/fusion-option-item/g) || []).length, 5);
});

test("stages fusion components progressively instead of flattening every possible widget on create", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "公司",
          to: "三里屯",
          has_route_update: true,
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async () => ({
    ok: false,
    provider: "amap",
    source: "error",
    data: { from: "公司", to: "三里屯" },
    error: "amap_api_key_missing",
  });
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "今晚从公司到三里屯吃饭，帮我比较价格、订位，再加到日程。",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_progressive",
      taskId: "t_progressive",
    });

    const types = patchEvent.payload.nodes.map((node) => node.type);
    assert.ok(types.includes("overview"));
    assert.ok(types.includes("navigation"));
    assert.ok(!types.includes("location"));
    assert.ok(!patchEvent.payload.nodes.some((node) => node.id === "location_candidates"));
    assert.ok(!types.includes("price_compare"));
    assert.ok(!types.includes("reservation"));
    assert.ok(!types.includes("schedule"));
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("adds later fusion components when the user supplies the next actionable constraint", async () => {
  const existingArtifact = {
    artifact_id: "fusion_existing",
    title: "Dinner",
    nodes: [
      { id: "overview", type: "overview", title: "Overview", data: {} },
      { id: "location_candidates", type: "location", title: "Candidate Places", data: {} },
    ],
    edges: [],
  };
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "那就帮我订第一家，明晚七点两个人。",
    history: [{ role: "user", content: "附近有没有安静一点、适合聊天的推荐？" }],
    existingArtifact,
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_progressive",
    taskId: "t_progressive_2",
  });

  assert.equal(patchEvent.decision, "update");
  assert.ok(patchEvent.payload.nodes.some((node) => node.type === "reservation"));
});

test("schedule adapter builds a local calendar preview for relative dates", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "明天上午十点把咖啡会放进日程",
    now: "2026-07-10T08:00:00.000Z",
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, "local_calendar");
  assert.equal(result.data.today_date, "2026-07-10");
  assert.equal(result.data.target_date, "2026-07-11");
  assert.deepEqual(
    result.data.calendar_days.map((item) => item.date),
    ["2026-07-10", "2026-07-11"],
  );
});

test("schedule nodes pass extracted dates and agenda items through to the Fusion renderer", async () => {
  const originalFetchSchedule = scheduleAdapter.fetchSchedule;
  scheduleAdapter.fetchSchedule = async () => ({
    ok: true,
    provider: "local-schedule",
    source: "local_calendar",
    data: {
      time: "明天上午九点",
      today_date: "2026-07-10",
      target_date: "2026-07-11",
      target_label: "明天",
      event_summary: "上午九点整理需求",
      calendar_days: [
        { date: "2026-07-10", label: "今天", is_today: true, is_plan_day: false, items: [] },
        { date: "2026-07-11", label: "明天", is_today: false, is_plan_day: true, items: ["上午九点整理需求"] },
      ],
      calendar_status: "已生成本地日历预览",
    },
    error: null,
  });

  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "明天上午九点整理需求，帮我安排到日程",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_schedule_render",
      taskId: "t_schedule_render",
    });
    const scheduleNode = patchEvent.payload.nodes.find((node) => node.type === "schedule");

    assert.ok(scheduleNode);
    assert.equal(scheduleNode.data.target_date, "2026-07-11");
    assert.deepEqual(scheduleNode.data.calendar_days, [
      { date: "2026-07-10", label: "今天", is_today: true, is_plan_day: false, items: [] },
      { date: "2026-07-11", label: "明天", is_today: false, is_plan_day: true, items: ["上午九点整理需求"] },
    ]);

    const html = loadPublicAppForRenderTest().renderFusionScheduleCalendar(scheduleNode.data);
    assert.match(html, /2026-07-11/);
    assert.match(html, /上午九点整理需求/);
  } finally {
    scheduleAdapter.fetchSchedule = originalFetchSchedule;
  }
});

test("schedule adapter keeps every dated agenda item from a two-day request", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "明天上午九点整理需求并完成方案，后天下午两点评审方案并整理结论",
    now: "2026-07-10T08:00:00.000Z",
  });
  const planDays = result.data.calendar_days.filter((item) => item.is_plan_day);

  assert.deepEqual(
    planDays.map((item) => item.date),
    ["2026-07-11", "2026-07-12"],
  );
  assert.match(planDays[0].items.join(" "), /整理需求.*完成方案/);
  assert.match(planDays[1].items.join(" "), /评审方案.*整理结论/);
});

test("a two-day conversation plan reaches the Fusion calendar renderer intact", async () => {
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "请安排日程：明天上午九点整理需求并完成方案，后天下午两点评审方案并整理结论",
    history: [],
    now: "2026-07-10T08:00:00.000Z",
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_two_day_schedule",
    taskId: "t_two_day_schedule",
  });
  const scheduleNode = patchEvent.payload.nodes.find((node) => node.type === "schedule");
  const planDays = scheduleNode.data.calendar_days.filter((item) => item.is_plan_day);
  const html = loadPublicAppForRenderTest().renderFusionScheduleCalendar(scheduleNode.data);

  assert.deepEqual(planDays.map((item) => item.date), ["2026-07-11", "2026-07-12"]);
  assert.match(html, /2026-07-11/);
  assert.match(html, /整理需求.*完成方案/);
  assert.match(html, /2026-07-12/);
  assert.match(html, /评审方案.*整理结论/);
});

test("schedule adapter extracts the agenda from recent conversation context", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "把这个计划加到日程里",
    history: [
      { role: "user", content: "明天下午三点完成发布检查并通知运营" },
      { role: "assistant", content: "好的，我会按这个时间准备。" },
    ],
    now: "2026-07-10T08:00:00.000Z",
  });
  const planDay = result.data.calendar_days.find((item) => item.is_plan_day);

  assert.equal(planDay.date, "2026-07-11");
  assert.match(planDay.items.join(" "), /完成发布检查.*通知运营/);
});

test("schedule combines the current trip and next-day itinerary from conversation history", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "明天的计划",
    history: [{
      role: "user",
      content: "帮我现在从北京交通大学导航到清华大学，同时我明天有前往美团望京总部的行程安排，再帮我预约一下明天的晚饭可以在望京哪里去吃",
    }],
    now: "2026-07-14T08:00:00.000Z",
  });
  const planDays = result.data.calendar_days.filter((item) => item.is_plan_day);
  const html = loadPublicAppForRenderTest().renderFusionScheduleCalendar(result.data);

  assert.deepEqual(planDays.map((item) => item.date), ["2026-07-14", "2026-07-15"]);
  assert.match(planDays[0].items.join(" "), /北京交通大学.*清华大学/);
  assert.match(planDays[1].items.join(" "), /美团望京总部/);
  assert.match(planDays[1].items.join(" "), /晚饭.*望京/);
  assert.match(html, /2026-07-14/);
  assert.match(html, /2026-07-15/);
});

test("schedule updates retain the complete two-day request from the active Fusion artifact", async () => {
  const originalRequest = "帮我现在从北京交通大学导航到清华大学，同时我明天有前往美团望京总部的行程安排，再帮我预约一下明天的晚饭可以在望京哪里去吃";
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "明天的计划",
    history: [],
    now: "2026-07-14T08:00:00.000Z",
    existingArtifact: {
      artifact_id: "fusion_two_day_active",
      title: "两日行程",
      status: "completed",
      active_node_id: "",
      nodes: [
        { id: "overview", type: "overview", title: "计划总览", status: "completed", data: { request: originalRequest } },
        {
          id: "navigation",
          type: "navigation",
          title: "出行方案",
          status: "completed",
          data: { from: "北京交通大学", to: "清华大学" },
        },
      ],
      edges: [],
    },
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_two_day_active",
    taskId: "t_two_day_active",
  });
  const overviewNode = patchEvent.payload.nodes.find((node) => node.type === "overview");
  const scheduleNode = patchEvent.payload.nodes.find((node) => node.type === "schedule");
  const planDays = scheduleNode.data.calendar_days.filter((item) => item.is_plan_day);

  assert.equal(overviewNode.data.request, originalRequest);
  assert.equal(overviewNode.data.latest_instruction, "明天的计划");
  assert.deepEqual(planDays.map((item) => item.date), ["2026-07-14", "2026-07-15"]);
  assert.match(planDays[0].items.join(" "), /北京交通大学.*清华大学/);
  assert.match(planDays[1].items.join(" "), /美团望京总部/);
  assert.match(planDays[1].items.join(" "), /晚饭.*望京/);
});

test("schedule adapter expands a task spanning a date range onto both days", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "明天到后天完成门店盘点并提交复盘报告",
    now: "2026-07-10T08:00:00.000Z",
  });
  const planDays = result.data.calendar_days.filter((item) => item.is_plan_day);

  assert.deepEqual(planDays.map((item) => item.date), ["2026-07-11", "2026-07-12"]);
  assert.match(planDays[0].items.join(" "), /完成门店盘点.*提交复盘报告/);
  assert.match(planDays[1].items.join(" "), /完成门店盘点.*提交复盘报告/);
});

test("schedule adapter recognizes explicit calendar dates", async () => {
  const result = await scheduleAdapter.fetchSchedule({
    text: "7月11日上午准备材料，2026-07-12下午提交终稿",
    now: "2026-07-10T08:00:00.000Z",
  });

  assert.deepEqual(
    result.data.calendar_days.filter((item) => item.is_plan_day).map((item) => item.date),
    ["2026-07-11", "2026-07-12"],
  );
});

test("marks the fusion artifact completed after the final pending action completes", async () => {
  const context = { userId: "u_user_a", sessionId: "s_a", conversationId: "conv_complete", taskId: "t_complete" };
  await artifactService.createOrUpdateArtifact(context, {
    artifact_id: "fusion_complete",
    title: "Schedule",
    status: "waiting_confirmation",
    active_node_id: "schedule",
    nodes: [
      { id: "overview", type: "overview", title: "Overview", status: "completed", data: {} },
      {
        id: "schedule",
        type: "schedule",
        title: "日程安排",
        status: "waiting_confirmation",
        data: { time: "明天上午十点" },
        actions: [{
          id: "action_schedule_schedule",
          type: "schedule_update",
          label: "加入日程",
          status: "waiting_confirmation",
          node_id: "schedule",
        }],
      },
    ],
    edges: [],
  });

  const result = await artifactService.executeAction(context, {
    artifact_id: "fusion_complete",
    node_id: "schedule",
    id: "action_schedule_schedule",
    type: "schedule_update",
    label: "加入日程",
    expected_revision: 1,
  });

  assert.equal(result.artifact.status, "completed");
  assert.equal(result.artifact.active_node_id, "");
});

test("public app exposes completed node details without optimistic local fusion takeover", () => {
  const publicApp = fs.readFileSync(path.join(__dirname, "..", "..", "public", "app.js"), "utf8");
  assert.match(publicApp, /data-fusion-node-detail=/);
  assert.match(publicApp, /renderFusionNodeDetail/);
  assert.doesNotMatch(publicApp, /maybeStartLocalFusion\(text\);/);
});

test("public app renders incomplete navigation as waiting for route places", () => {
  const app = loadPublicAppForRenderTest();
  const node = {
    id: "navigation",
    type: "navigation",
    status: "waiting_confirmation",
    data: {
      from: "",
      to: "",
      source: "等待补充信息",
      missing_fields: ["from", "to"],
      error_code: "route_places_missing",
      error: "请补充起点和终点（例如：从 A 到 B）。",
    },
  };

  const preview = app.renderFusionRoutePreview(node);
  assert.match(preview, /起点待补充/);
  assert.match(preview, /终点待补充/);
  assert.match(preview, /从 A 到 B/);
  assert.doesNotMatch(preview, /服务异常|高德路线请求失败/);

  const card = app.renderFusionWorkflowCard(node, 0, 0);
  assert.match(card, /待确认/);
  assert.doesNotMatch(card, /data-fusion-stage-done/);
});

test("completed node Detail reopens the active component detail inside Fusion", () => {
  const publicApp = fs.readFileSync(path.join(__dirname, "..", "..", "public", "app.js"), "utf8");
  assert.match(publicApp, /fusionExpandedDetailNodeId/);
  assert.match(publicApp, /toggleFusionCompletedDetail/);
  assert.match(publicApp, /renderFusionWorkflowDetails\(node\)/);
  assert.doesNotMatch(
    publicApp,
    /data-fusion-node-detail[\s\S]{0,240}openFusionNodeDetail/,
  );
});

test("completed navigation details initialize the live route map", () => {
  const app = loadPublicAppForRenderTest();
  const selectors = [];
  const graph = {
    querySelectorAll(selector) {
      selectors.push(selector);
      return [];
    },
  };
  app.document.querySelector = (selector) => selector === "#fusionGraph" ? graph : null;

  app.runInAppContext("state.fusionOpen = true; initActiveFusionMaps();");

  assert.equal(selectors.length, 1);
  assert.match(selectors[0], /\.is-type-navigation \.fusion-active-body/);
});

test("continues updating the same fusion plan from short modification messages", async () => {
  const existingArtifact = {
    artifact_id: "fusion_continuation",
    title: "Dinner",
    status: "planning",
    active_node_id: "queue",
    nodes: [
      { id: "overview", type: "overview", title: "Overview", data: { request: "今晚吃饭" } },
      {
        id: "location_candidates",
        type: "location",
        title: "地点候选",
        data: {
          options: [{ name: "第一家" }, { name: "第二家" }],
        },
      },
      {
        id: "queue",
        type: "queue",
        title: "排队取号",
        data: {
          place: "第一家",
          queue_status: "待确认排队信息",
        },
      },
      {
        id: "schedule",
        type: "schedule",
        title: "日程安排",
        data: {
          time: "今晚七点",
        },
      },
    ],
    edges: [],
  };

  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "排队改到明晚八点，换成第二家",
    history: [{ role: "user", content: "今晚吃饭，先看地点，再排队并加到日程。" }],
    existingArtifact,
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_continuation",
    taskId: "t_continuation",
  });

  assert.equal(patchEvent.decision, "update");
  const queueNode = patchEvent.payload.nodes.find((node) => node.type === "queue");
  const locationNode = patchEvent.payload.nodes.find((node) => node.type === "location");
  const scheduleNode = patchEvent.payload.nodes.find((node) => node.type === "schedule");
  assert.ok(queueNode);
  assert.equal(queueNode.data.queue_time, "明晚八点");
  assert.equal(queueNode.data.place, "第 2 个候选");
  assert.equal(queueNode.actions[0].status, "waiting_confirmation");
  assert.ok(locationNode);
  assert.equal(locationNode.data.selected_option, "第 2 个候选");
  assert.ok(scheduleNode);
  assert.equal(scheduleNode.data.time, "明晚八点");
});

test("adds confirmation action for taxi choice in navigation updates", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "静安寺",
          to: "虹桥机场",
          has_route_update: true,
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async (request) => ({
    ok: true,
    provider: "amap",
    source: "live",
    data: {
      from: request.from,
      to: request.to,
      distance: "15.8 公里",
      eta: "28 分钟",
      taxi_price: "约 68 元",
      map_provider: "amap",
      primary_transport: "打车",
      transport_options: [{
        id: "taxi",
        type: "taxi",
        label: "打车",
        eta: "28 分钟",
        distance: "15.8 公里",
        price: "约 68 元",
      }],
    },
  });
  try {
    const existingArtifact = {
      artifact_id: "fusion_taxi_confirm",
      title: "Route",
      status: "planning",
      active_node_id: "navigation",
      nodes: [
        { id: "overview", type: "overview", title: "Overview", data: {} },
        {
          id: "navigation",
          type: "navigation",
          title: "出行方案",
          data: { from: "静安寺", to: "虹桥机场" },
        },
      ],
      edges: [],
    };
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "那就打车",
      history: [{ role: "user", content: "帮我看从静安寺到虹桥机场怎么去" }],
      existingArtifact,
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_taxi_confirm",
      taskId: "t_taxi_confirm",
    });
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.actions[0].type, "ride_hailing");
    assert.equal(navigationNode.actions[0].label, "确认打车");
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("emits focus-path metadata for the eighty-twenty Fusion canvas", async () => {
  const existingArtifact = {
    artifact_id: "fusion_focus_path",
    title: "Dinner",
    nodes: [
      { id: "overview", type: "overview", title: "Overview", data: {} },
      { id: "location_candidates", type: "location", title: "Candidate Places", data: {} },
    ],
    edges: [],
  };
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "那就帮我订第一家，明晚七点两个人。",
    history: [{ role: "user", content: "今晚去吃饭，需要比较地点和路线。" }],
    existingArtifact,
    skillContext: null,
    userId: "u_user_a",
    sessionId: "s_a",
    conversationId: "conv_focus_path",
    taskId: "t_focus_path",
  });
  const payload = patchEvent.payload;
  const budget = Math.max(3, Math.ceil(payload.nodes.length * 0.2));

  assert.ok(Array.isArray(payload.primary_path));
  assert.ok(payload.primary_path.length <= budget);
  assert.ok(payload.nodes.every((node) => node.group_id && Number.isFinite(Number(node.focus_rank))));
  assert.ok(payload.edges.every((edge) => Number.isFinite(Number(edge.priority)) && typeof edge.visible_default === "boolean"));
  assert.ok(!payload.nodes.some((node) => node.type === "risk"));
  assert.ok(!payload.edges.some((edge) => edge.from.node === "risk" || edge.to.node === "risk"));
});

test("keeps existing overview focus when the next message is only a generic planning prompt", async () => {
  const context = { userId: "u_user_a", sessionId: "s_a", conversationId: "conv_preserve_focus", taskId: "t_focus" };
  await artifactService.createOrUpdateArtifact(context, {
    artifact_id: "fusion_focus",
    title: "Dinner",
    nodes: [
      {
        id: "overview",
        type: "overview",
        title: "Plan Overview",
        data: {
          request: "今晚去吃海底捞",
          decision: "去吃海底捞",
        },
      },
      {
        id: "location_candidates",
        type: "location",
        title: "Candidate Places",
        data: {
          options: [{ name: "海底捞" }],
        },
      },
    ],
    edges: [],
  });
  const active = await artifactService.getActiveArtifact(context);
  const patchEvent = await fusionOrchestrator.buildFusionPatch({
    message: "你帮我规划一下",
    history: [{ role: "user", content: "今晚决定去吃海底捞。" }],
    existingArtifact: active.artifact,
    skillContext: null,
    userId: context.userId,
    sessionId: context.sessionId,
    conversationId: context.conversationId,
    taskId: "t_focus_update",
  });
  await artifactService.createOrUpdateArtifact(Object.assign({}, context, { taskId: "t_focus_update" }), patchEvent.payload);
  const updated = await artifactService.getActiveArtifact(context);
  const overview = updated.artifact.nodes.find((node) => node.id === "overview");

  assert.equal(overview.data.request, "今晚去吃海底捞");
  assert.equal(overview.data.decision, "去吃海底捞");
  assert.equal(overview.data.latest_instruction, "你帮我规划一下");
});

test("updates navigation from conversation changes and preserves untouched endpoint", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "静安寺",
          to: "虹桥机场",
          has_route_update: true,
        }),
      },
    }],
  });
  try {
    const existingArtifact = {
      artifact_id: "fusion_nav_update",
      title: "Route",
      nodes: [
        { id: "overview", type: "overview", title: "Overview", data: {} },
        {
          id: "navigation",
          type: "navigation",
          title: "路线与打车",
          data: {
            from: "静安寺",
            to: "南京东路",
          },
        },
      ],
      edges: [],
    };

    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "改成虹桥机场",
      history: [{ role: "user", content: "帮我看从静安寺到南京东路怎么去" }],
      existingArtifact,
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_nav_update",
      taskId: "t_nav_update",
    });

    assert.equal(patchEvent.decision, "update");
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.data.from, "静安寺");
    assert.equal(navigationNode.data.to, "虹桥机场");
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
  }
});

test("creates navigation with filled endpoints and multiple transport options", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "静安寺",
          to: "虹桥机场",
          has_route_update: true,
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async (request) => {
    assert.equal(request.from, "静安寺");
    assert.equal(request.to, "虹桥机场");
    return {
      ok: true,
      provider: "amap",
      source: "live",
      data: {
        from: request.from,
        to: request.to,
        distance: "15.8 公里",
        eta: "28 分钟",
        taxi_price: "约 68 元",
        strategy: "速度优先",
        map_provider: "amap",
        primary_transport: "打车",
        transport_options: [
          {
            id: "transit",
            type: "transit",
            label: "公交地铁",
            eta: "52 分钟",
            distance: "18.0 公里",
            price: "约 7 元",
            strategy: "2号线 → 10号线",
            lines: [{ name: "地铁2号线", type: "subway" }],
          },
          {
            id: "taxi",
            type: "taxi",
            label: "打车",
            eta: "28 分钟",
            distance: "15.8 公里",
            price: "约 68 元",
            strategy: "速度优先",
          },
        ],
      },
    };
  };
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我看从静安寺到虹桥机场怎么去，公交地铁和打车都列出来。",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_nav_create",
      taskId: "t_nav_create",
    });

    assert.equal(patchEvent.decision, "create");
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.data.from, "静安寺");
    assert.equal(navigationNode.data.to, "虹桥机场");
    assert.equal(navigationNode.data.primary_transport, "打车");
    assert.deepEqual(
      navigationNode.data.transport_options.map((option) => option.type),
      ["transit", "taxi"],
    );
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("navigation adapter combines AMap transit and taxi results", async () => {
  const originalFetch = global.fetch;
  const originalAmapKey = process.env.AMAP_API_KEY;
  const originalFusionAmapKey = process.env.FUSION_AMAP_API_KEY;
  process.env.AMAP_API_KEY = "test-amap-key";
  delete process.env.FUSION_AMAP_API_KEY;
  global.fetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/v3/geocode/geo") {
      const address = parsed.searchParams.get("address");
      return {
        ok: true,
        json: async () => ({
          status: "1",
          geocodes: [{
            location: address === "静安寺" ? "121.447348,31.228924" : "121.326997,31.197619",
            city: "上海市",
            citycode: "021",
            adcode: "310000",
            formatted_address: address,
          }],
        }),
      };
    }
    if (parsed.pathname === "/v3/direction/transit/integrated") {
      return {
        ok: true,
        json: async () => ({
          status: "1",
          route: {
            transits: [{
              distance: "18000",
              duration: "3120",
              cost: "7",
              walking_distance: "600",
              segments: [{
                walking: {
                  steps: [{
                    polyline: "121.447348,31.228924;121.449000,31.229000",
                  }],
                },
                bus: {
                  buslines: [{
                    name: "地铁2号线",
                    polyline: "121.449000,31.229000;121.326997,31.197619",
                    departure_stop: { name: "静安寺" },
                    arrival_stop: { name: "虹桥2号航站楼" },
                  }],
                },
              }],
            }],
          },
        }),
      };
    }
    if (parsed.pathname === "/v3/direction/driving") {
      return {
        ok: true,
        json: async () => ({
          status: "1",
          route: {
            taxi_cost: "68",
            paths: [{
              distance: "15800",
              duration: "1680",
              strategy: "速度优先",
              steps: [{
                polyline: "121.447348,31.228924;121.326997,31.197619",
              }],
            }],
          },
        }),
      };
    }
    throw new Error(`unexpected_url:${parsed.pathname}`);
  };

  try {
    const result = await navigationAdapter.fetchNavigation({ from: "静安寺", to: "虹桥机场" });
    assert.equal(result.ok, true);
    assert.equal(result.data.from, "静安寺");
    assert.equal(result.data.to, "虹桥机场");
    assert.equal(result.data.taxi_price, "约 68 元");
    assert.deepEqual(
      result.data.transport_options.map((option) => option.type),
      ["transit", "taxi"],
    );
    assert.equal(result.data.transport_options[0].label, "公交地铁");
    assert.equal(result.data.transport_options[1].label, "打车");
    assert.ok(result.data.transport_options[0].map_preview_url.includes("/v3/staticmap"));
  } finally {
    global.fetch = originalFetch;
    if (originalAmapKey === undefined) {
      delete process.env.AMAP_API_KEY;
    } else {
      process.env.AMAP_API_KEY = originalAmapKey;
    }
    if (originalFusionAmapKey === undefined) {
      delete process.env.FUSION_AMAP_API_KEY;
    } else {
      process.env.FUSION_AMAP_API_KEY = originalFusionAmapKey;
    }
  }
});

test("fusion map-config requires auth and hides backend AMap key when disabled", async () => {
  const originalJsKey = process.env.AMAP_JS_API_KEY;
  const originalSecurityCode = process.env.AMAP_JS_SECURITY_CODE;
  const originalAmapKey = process.env.AMAP_API_KEY;
  delete process.env.AMAP_JS_API_KEY;
  delete process.env.AMAP_JS_SECURITY_CODE;
  process.env.AMAP_API_KEY = "backend-web-service-secret";
  try {
    const headers = await fusionAuthHeaders("map_disabled");
    const result = await fusionRouteRequest("/api/fusion/map-config", headers);
    assert.equal(result.status, 200);
    assert.equal(result.body.code, 0);
    assert.equal(result.body.data.provider, "amap");
    assert.equal(result.body.data.enabled, false);
    assert.equal(result.body.data.js_api_key, "");
    assert.equal(JSON.stringify(result.body), JSON.stringify(result.body).replace("backend-web-service-secret", ""));
  } finally {
    if (originalJsKey === undefined) {
      delete process.env.AMAP_JS_API_KEY;
    } else {
      process.env.AMAP_JS_API_KEY = originalJsKey;
    }
    if (originalSecurityCode === undefined) {
      delete process.env.AMAP_JS_SECURITY_CODE;
    } else {
      process.env.AMAP_JS_SECURITY_CODE = originalSecurityCode;
    }
    if (originalAmapKey === undefined) {
      delete process.env.AMAP_API_KEY;
    } else {
      process.env.AMAP_API_KEY = originalAmapKey;
    }
  }
});

test("fusion map-config returns JS key when configured without leaking backend key", async () => {
  const originalJsKey = process.env.AMAP_JS_API_KEY;
  const originalSecurityCode = process.env.AMAP_JS_SECURITY_CODE;
  const originalAmapKey = process.env.AMAP_API_KEY;
  process.env.AMAP_JS_API_KEY = "browser-js-key";
  process.env.AMAP_JS_SECURITY_CODE = "browser-security-code";
  process.env.AMAP_API_KEY = "backend-web-service-secret";
  try {
    const headers = await fusionAuthHeaders("map_enabled");
    const result = await fusionRouteRequest("/api/fusion/map-config", headers);
    assert.equal(result.status, 200);
    assert.equal(result.body.code, 0);
    assert.equal(result.body.data.enabled, true);
    assert.equal(result.body.data.js_api_key, "browser-js-key");
    assert.equal(result.body.data.security_code, "browser-security-code");
    assert.ok(!JSON.stringify(result.body).includes("backend-web-service-secret"));
  } finally {
    if (originalJsKey === undefined) {
      delete process.env.AMAP_JS_API_KEY;
    } else {
      process.env.AMAP_JS_API_KEY = originalJsKey;
    }
    if (originalSecurityCode === undefined) {
      delete process.env.AMAP_JS_SECURITY_CODE;
    } else {
      process.env.AMAP_JS_SECURITY_CODE = originalSecurityCode;
    }
    if (originalAmapKey === undefined) {
      delete process.env.AMAP_API_KEY;
    } else {
      process.env.AMAP_API_KEY = originalAmapKey;
    }
  }
});

test("navigation adapter sends inferred Beijing city to AMap geocode", async () => {
  const originalFetch = global.fetch;
  const originalAmapKey = process.env.AMAP_API_KEY;
  const originalFusionAmapKey = process.env.FUSION_AMAP_API_KEY;
  const originalFusionCity = process.env.FUSION_AMAP_CITY;
  const originalAmapCity = process.env.AMAP_CITY;
  process.env.AMAP_API_KEY = "test-amap-key";
  delete process.env.FUSION_AMAP_API_KEY;
  delete process.env.FUSION_AMAP_CITY;
  delete process.env.AMAP_CITY;
  const geocodeCities = [];
  let transitCity = "";
  global.fetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/v3/geocode/geo") {
      const address = parsed.searchParams.get("address");
      geocodeCities.push(parsed.searchParams.get("city"));
      return {
        ok: true,
        json: async () => ({
          status: "1",
          geocodes: [{
            location: address === "北京交通大学" ? "116.348530,39.951478" : "116.326252,40.003265",
            city: "",
            citycode: "",
            adcode: "",
            formatted_address: address,
          }],
        }),
      };
    }
    if (parsed.pathname === "/v3/direction/transit/integrated") {
      transitCity = parsed.searchParams.get("city");
      return {
        ok: true,
        json: async () => ({
          status: "1",
          route: {
            transits: [{
              distance: "6500",
              duration: "1800",
              cost: "5",
              walking_distance: "500",
              segments: [{
                walking: {
                  steps: [{
                    polyline: "116.348530,39.951478;116.326252,40.003265",
                  }],
                },
                bus: {
                  buslines: [{
                    name: "地铁13号线",
                    polyline: "116.348530,39.951478;116.326252,40.003265",
                  }],
                },
              }],
            }],
          },
        }),
      };
    }
    if (parsed.pathname === "/v3/direction/driving") {
      return {
        ok: true,
        json: async () => ({
          status: "1",
          route: {
            taxi_cost: "32",
            paths: [{
              distance: "7800",
              duration: "1500",
              strategy: "速度优先",
              steps: [{
                polyline: "116.348530,39.951478;116.326252,40.003265",
              }],
            }],
          },
        }),
      };
    }
    throw new Error(`unexpected_url:${parsed.pathname}`);
  };

  try {
    const result = await navigationAdapter.fetchNavigation({
      from: "北京交通大学",
      to: "清华大学",
      message: "北京交通大学去清华大学怎么走",
    });
    assert.equal(result.ok, true);
    assert.deepEqual(geocodeCities, ["北京", "北京"]);
    assert.equal(transitCity, "北京");
  } finally {
    global.fetch = originalFetch;
    if (originalAmapKey === undefined) {
      delete process.env.AMAP_API_KEY;
    } else {
      process.env.AMAP_API_KEY = originalAmapKey;
    }
    if (originalFusionAmapKey === undefined) {
      delete process.env.FUSION_AMAP_API_KEY;
    } else {
      process.env.FUSION_AMAP_API_KEY = originalFusionAmapKey;
    }
    if (originalFusionCity === undefined) {
      delete process.env.FUSION_AMAP_CITY;
    } else {
      process.env.FUSION_AMAP_CITY = originalFusionCity;
    }
    if (originalAmapCity === undefined) {
      delete process.env.AMAP_CITY;
    } else {
      process.env.AMAP_CITY = originalAmapCity;
    }
  }
});

test("navigation adapter parses natural-language endpoints before AMap calls", () => {
  assert.deepEqual(
    navigationAdapter.parseRouteHint({ message: "帮我看从静安寺到虹桥机场怎么去" }),
    { from: "静安寺", to: "虹桥机场" },
  );
  assert.deepEqual(
    navigationAdapter.parseRouteHint({ message: "帮我从北京交通大学导航致清华大学" }),
    { from: "北京交通大学", to: "清华大学" },
  );
  assert.deepEqual(
    navigationAdapter.parseRouteHint({ message: "起点静安寺，终点虹桥机场" }),
    { from: "静安寺", to: "虹桥机场" },
  );
  assert.deepEqual(
    navigationAdapter.parseRouteHint({ message: "到虹桥机场，从静安寺出发" }),
    { from: "静安寺", to: "虹桥机场" },
  );
});

test("opens App Fusion navigation when the route uses 导航致", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  openclawClient.chatCompletions = async () => {
    throw new Error("resolver unavailable");
  };
  navigationAdapter.fetchNavigation = async (request) => ({
    ok: true,
    provider: "test",
    source: "test",
    data: {
      from: request.from,
      to: request.to,
      transport_options: [],
    },
  });
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我从北京交通大学导航致清华大学",
      history: [],
      skillContext: null,
      userId: "u_nav_zhi",
      sessionId: "s_nav_zhi",
      conversationId: "conv_nav_zhi",
      taskId: "t_nav_zhi",
    });

    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(patchEvent.payload.auto_open, true);
    assert.equal(navigationNode.data.from, "北京交通大学");
    assert.equal(navigationNode.data.to, "清华大学");
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("navigation adapter returns waiting confirmation when route places are missing", async () => {
  const result = await navigationAdapter.fetchNavigation({ message: "帮我规划一下路线" });

  assert.equal(result.ok, false);
  assert.equal(result.provider, "amap");
  assert.equal(result.source, "waiting_confirmation");
  assert.equal(result.error_code, "route_places_missing");
  assert.deepEqual(result.data.missing_fields, ["from", "to"]);
  assert.equal(result.data.source, "等待补充信息");
  assert.match(result.error, /补充起点和终点/);
});

test("creates waiting navigation node for incomplete route prompt without calling AMap", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  let fetchCalls = 0;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "",
          to: "",
          has_route_update: true,
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async () => {
    fetchCalls += 1;
    return {
      ok: false,
      provider: "amap",
      source: "error",
      data: {},
      error: "should_not_call_amap_for_missing_places",
    };
  };
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我规划一下路线",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_nav_waiting_missing",
      taskId: "t_nav_waiting_missing",
    });

    assert.equal(fetchCalls, 0);
    assert.equal(patchEvent.payload.status, "waiting_confirmation");
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.status, "waiting_confirmation");
    assert.equal(navigationNode.data.source, "等待补充信息");
    assert.deepEqual(navigationNode.data.missing_fields, ["from", "to"]);
    assert.equal(navigationNode.data.error_code, "route_places_missing");
    assert.equal(navigationNode.data.from, "");
    assert.equal(navigationNode.data.to, "");
    assert.match(navigationNode.data.error, /从 A 到 B|起点/);
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("updates the same waiting navigation node when the user supplies the missing destination", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  let fetchCalls = 0;
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          from: "",
          to: "虹桥机场",
          has_route_update: true,
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async (request) => {
    fetchCalls += 1;
    assert.equal(request.from, "静安寺");
    assert.equal(request.to, "虹桥机场");
    return {
      ok: true,
      provider: "amap",
      source: "live",
      data: {
        from: request.from,
        to: request.to,
        distance: "15.8 公里",
        eta: "28 分钟",
        taxi_price: "约 68 元",
        strategy: "速度优先",
        map_provider: "amap",
        primary_transport: "打车",
        transport_options: [{ id: "taxi", type: "taxi", label: "打车", eta: "28 分钟" }],
      },
    };
  };
  try {
    const existingArtifact = {
      artifact_id: "fusion_nav_waiting_update",
      title: "Route",
      status: "waiting_confirmation",
      active_node_id: "navigation",
      nodes: [
        { id: "overview", type: "overview", title: "Overview", data: {} },
        {
          id: "navigation",
          type: "navigation",
          title: "出行方案",
          status: "waiting_confirmation",
          data: {
            from: "静安寺",
            to: "",
            missing_fields: ["to"],
            error_code: "route_places_missing",
            source: "等待补充信息",
          },
        },
      ],
      edges: [],
    };

    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "终点改成虹桥机场",
      history: [{ role: "user", content: "帮我看从静安寺出发怎么去" }],
      existingArtifact,
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_nav_waiting_update",
      taskId: "t_nav_waiting_update",
    });

    assert.equal(fetchCalls, 1);
    assert.equal(patchEvent.decision, "update");
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.id, "navigation");
    assert.equal(navigationNode.status, "ready");
    assert.equal(navigationNode.data.from, "静安寺");
    assert.equal(navigationNode.data.to, "虹桥机场");
    assert.equal(navigationNode.data.source, "实时数据");
    assert.equal(navigationNode.data.primary_transport, "打车");
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("navigation resolver falls back to local endpoint parsing when AI is unavailable", async () => {
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  openclawClient.chatCompletions = async () => {
    throw new Error("resolver unavailable");
  };
  navigationAdapter.fetchNavigation = async (request) => {
    assert.equal(request.from, "静安寺");
    assert.equal(request.to, "虹桥机场");
    return {
      ok: false,
      provider: "amap",
      source: "error",
      data: { from: request.from, to: request.to },
      error: "amap_api_key_missing",
    };
  };
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我看从静安寺到虹桥机场怎么去，公交地铁和打车都列出来。",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_nav_local_parse",
      taskId: "t_nav_local_parse",
    });

    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.data.from, "静安寺");
    assert.equal(navigationNode.data.to, "虹桥机场");
    assert.notEqual(navigationNode.data.error, "请在对话中明确起点与终点（例如：从静安寺到虹桥机场）。");
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("AI schedule patches are enriched with deterministic multi-day calendar data", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          title: "Two-day schedule",
          status: "planning",
          active_node_id: "schedule",
          nodes: [
            { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
            { id: "schedule", type: "schedule", title: "日程安排", status: "waiting_confirmation", data: {} },
          ],
          edges: [{ from: { node: "overview", port: "out" }, to: { node: "schedule", port: "in" }, relation: "depends_on" }],
        }),
      },
    }],
  });
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "请安排日程：明天上午九点完成方案，后天下午两点评审方案",
      history: [],
      now: "2026-07-10T08:00:00.000Z",
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_ai_schedule_enrich",
      taskId: "t_ai_schedule_enrich",
    });
    const scheduleNode = patchEvent.payload.nodes.find((node) => node.type === "schedule");

    assert.deepEqual(
      scheduleNode.data.calendar_days.filter((item) => item.is_plan_day).map((item) => item.date),
      ["2026-07-11", "2026-07-12"],
    );
    assert.ok(scheduleNode.actions.some((action) => action.type === "schedule_update"));
  } finally {
    openclawClient.chatCompletions = originalChatCompletions;
    if (originalPlannerEnabled === undefined) delete process.env.FUSION_AI_PLANNER_ENABLED;
    else process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    if (originalRelationEnabled === undefined) delete process.env.FUSION_RELATION_AI_ENABLED;
    else process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
  }
});

test("AI navigation patches are enriched through the AMap adapter", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async () => ({
    choices: [{
      message: {
        content: JSON.stringify({
          title: "Route",
          status: "planning",
          active_node_id: "navigation",
          nodes: [
            { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
            { id: "navigation", type: "navigation", title: "出行方案", status: "planning", data: {} },
          ],
          edges: [{ from: { node: "overview", port: "out" }, to: { node: "navigation", port: "in" }, relation: "depends_on" }],
        }),
      },
    }],
  });
  navigationAdapter.fetchNavigation = async (request) => {
    assert.equal(request.from, "静安寺");
    assert.equal(request.to, "虹桥机场");
    return {
      ok: true,
      provider: "amap",
      source: "live",
      data: {
        from: request.from,
        to: request.to,
        distance: "17.0 公里",
        eta: "41 分钟",
        taxi_price: "约 51 元",
        strategy: "公交地铁优先",
        map_provider: "amap",
        primary_transport: "公交地铁",
        transport_options: [{ type: "transit", label: "公交地铁", eta: "41 分钟" }],
      },
    };
  };
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我看从静安寺到虹桥机场怎么去",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_ai_nav_enrich",
      taskId: "t_ai_nav_enrich",
    });

    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.data.from, "静安寺");
    assert.equal(navigationNode.data.to, "虹桥机场");
    assert.equal(navigationNode.data.source, "实时数据");
    assert.equal(navigationNode.data.primary_transport, "公交地铁");
  } finally {
    if (originalPlannerEnabled === undefined) {
      delete process.env.FUSION_AI_PLANNER_ENABLED;
    } else {
      process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    }
    if (originalRelationEnabled === undefined) {
      delete process.env.FUSION_RELATION_AI_ENABLED;
    } else {
      process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    }
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("AI navigation placeholders remain waiting confirmation without AMap calls", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  let chatCalls = 0;
  let fetchCalls = 0;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async () => {
    chatCalls += 1;
    if (chatCalls === 1) {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              title: "Route",
              status: "planning",
              active_node_id: "navigation",
              nodes: [
                { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
                {
                  id: "navigation",
                  type: "navigation",
                  title: "出行方案",
                  status: "planning",
                  data: { from: "起点待补充", to: "终点待补充" },
                },
              ],
              edges: [{ from: { node: "overview", port: "out" }, to: { node: "navigation", port: "in" }, relation: "depends_on" }],
            }),
          },
        }],
      };
    }
    return {
      choices: [{
        message: {
          content: JSON.stringify({
            from: "",
            to: "",
            has_route_update: true,
          }),
        },
      }],
    };
  };
  navigationAdapter.fetchNavigation = async () => {
    fetchCalls += 1;
    return {
      ok: false,
      provider: "amap",
      source: "error",
      data: {},
      error: "should_not_call_amap_for_placeholders",
    };
  };
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我规划一下路线",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_ai_nav_waiting",
      taskId: "t_ai_nav_waiting",
    });

    assert.equal(fetchCalls, 0);
    const navigationNode = patchEvent.payload.nodes.find((node) => node.type === "navigation");
    assert.ok(navigationNode);
    assert.equal(navigationNode.status, "waiting_confirmation");
    assert.deepEqual(navigationNode.data.missing_fields, ["from", "to"]);
    assert.equal(navigationNode.data.source, "等待补充信息");
  } finally {
    if (originalPlannerEnabled === undefined) {
      delete process.env.FUSION_AI_PLANNER_ENABLED;
    } else {
      process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    }
    if (originalRelationEnabled === undefined) {
      delete process.env.FUSION_RELATION_AI_ENABLED;
    } else {
      process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    }
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("AI navigation patches drop location candidate nodes", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  let chatCalls = 0;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async () => {
    chatCalls += 1;
    if (chatCalls === 1) {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              title: "Route",
              status: "planning",
              active_node_id: "navigation",
              nodes: [
                { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
                { id: "location_candidates", type: "location", title: "地点候选", status: "ready", data: { options: [] } },
                { id: "navigation", type: "navigation", title: "出行方案", status: "planning", data: {} },
              ],
              edges: [
                { from: { node: "overview", port: "out" }, to: { node: "location_candidates", port: "in" }, relation: "depends_on" },
                { from: { node: "location_candidates", port: "out" }, to: { node: "navigation", port: "in" }, relation: "then" },
              ],
            }),
          },
        }],
      };
    }
    return {
      choices: [{
        message: {
          content: JSON.stringify({
            from: "静安寺",
            to: "虹桥机场",
            has_route_update: true,
          }),
        },
      }],
    };
  };
  navigationAdapter.fetchNavigation = async (request) => ({
    ok: true,
    provider: "amap",
    source: "live",
    data: {
      from: request.from,
      to: request.to,
      distance: "15.8 公里",
      eta: "28 分钟",
      map_provider: "amap",
      primary_transport: "打车",
      transport_options: [{ id: "taxi", type: "taxi", label: "打车", eta: "28 分钟" }],
    },
  });
  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "今晚从静安寺到虹桥机场，帮我看怎么去。",
      history: [],
      skillContext: null,
      userId: "u_user_a",
      sessionId: "s_a",
      conversationId: "conv_ai_nav_no_location",
      taskId: "t_ai_nav_no_location",
    });

    const types = patchEvent.payload.nodes.map((node) => node.type);
    assert.ok(types.includes("navigation"));
    assert.ok(!types.includes("location"));
    assert.ok(!patchEvent.payload.edges.some((edge) => edge.from?.node === "location_candidates" || edge.to?.node === "location_candidates"));
  } finally {
    if (originalPlannerEnabled === undefined) {
      delete process.env.FUSION_AI_PLANNER_ENABLED;
    } else {
      process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    }
    if (originalRelationEnabled === undefined) {
      delete process.env.FUSION_RELATION_AI_ENABLED;
    } else {
      process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    }
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("AI planner timeout falls back to deterministic fusion planning", { timeout: 1000 }, async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalPlannerTimeout = process.env.FUSION_AI_PLANNER_TIMEOUT_MS;
  const originalChatCompletions = openclawClient.chatCompletions;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  process.env.FUSION_AI_PLANNER_TIMEOUT_MS = "20";
  openclawClient.chatCompletions = ({ signal }) => new Promise((resolve, reject) => {
    if (!signal) {
      return;
    }
    signal.addEventListener("abort", () => reject(new Error("planner aborted")), { once: true });
  });

  try {
    const startedAt = Date.now();
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "请推荐望京符合预算和饮食限制的餐厅",
      history: [],
      skillContext: null,
      userId: "u_timeout",
      sessionId: "s_timeout",
      conversationId: "conv_timeout",
      taskId: "t_timeout",
    });

    assert.ok(Date.now() - startedAt < 500);
    assert.equal(patchEvent.type, "fusion.patch");
    assert.ok(patchEvent.payload.nodes.length > 0);
  } finally {
    if (originalPlannerEnabled === undefined) delete process.env.FUSION_AI_PLANNER_ENABLED;
    else process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    if (originalRelationEnabled === undefined) delete process.env.FUSION_RELATION_AI_ENABLED;
    else process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    if (originalPlannerTimeout === undefined) delete process.env.FUSION_AI_PLANNER_TIMEOUT_MS;
    else process.env.FUSION_AI_PLANNER_TIMEOUT_MS = originalPlannerTimeout;
    openclawClient.chatCompletions = originalChatCompletions;
  }
});

test("Fusion planner and navigation resolver inherit the task main model", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  const originalFetchNavigation = navigationAdapter.fetchNavigation;
  const calls = [];
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async (options) => {
    calls.push(options);
    if (options.metadata.purpose === "fusion_planner") {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              title: "Task model route",
              status: "planning",
              active_node_id: "navigation",
              nodes: [
                { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
                { id: "navigation", type: "navigation", title: "出行方案", status: "planning", data: {} },
              ],
              edges: [{
                from: { node: "overview", port: "out" },
                to: { node: "navigation", port: "in" },
                relation: "depends_on",
              }],
            }),
          },
        }],
      };
    }
    return {
      choices: [{
        message: {
          content: JSON.stringify({
            from: "静安寺",
            to: "虹桥机场",
            has_route_update: true,
          }),
        },
      }],
    };
  };
  navigationAdapter.fetchNavigation = async (request) => ({
    ok: true,
    provider: "amap",
    source: "live",
    data: {
      from: request.from,
      to: request.to,
      transport_options: [],
    },
  });

  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "帮我规划从静安寺到虹桥机场的路线",
      history: [],
      userId: "u_task_model",
      sessionId: "s_task_model",
      conversationId: "conv_task_model",
      taskId: "task-model-1",
      runtimeAgentId: "emma",
      taskModelContext: {
        publicModelId: "qwen3.7-max",
        displayName: "Qwen 3.7 Max",
        model: "openclaw/emma",
        providerModel: "xhaus-qwen/qwen3.7-max",
        runtimeAgentId: "emma",
        openclawSessionKey: "agent:emma:xhaus-s-task-model",
        taskId: "task-model-1",
      },
    });

    assert.equal(patchEvent.type, "fusion.patch");
    assert.deepEqual(calls.map((call) => call.metadata.purpose), [
      "fusion_planner",
      "fusion_navigation_resolver",
    ]);
    for (const call of calls) {
      assert.equal(call.model, "openclaw/emma");
      assert.equal(call.providerModel, "xhaus-qwen/qwen3.7-max");
      assert.equal(call.selectedModel, "qwen3.7-max");
      assert.equal(call.metadata.agent, "emma");
      assert.equal(call.metadata.task_model_id, "qwen3.7-max");
      assert.match(call.metadata.session_key, /^agent:emma:xhaus-s-task-model:task-task-model-1:fusion-/);
    }
  } finally {
    if (originalPlannerEnabled === undefined) delete process.env.FUSION_AI_PLANNER_ENABLED;
    else process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    if (originalRelationEnabled === undefined) delete process.env.FUSION_RELATION_AI_ENABLED;
    else process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    openclawClient.chatCompletions = originalChatCompletions;
    navigationAdapter.fetchNavigation = originalFetchNavigation;
  }
});

test("Fusion relation inference inherits the task main model", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  let relationCall = null;
  process.env.FUSION_AI_PLANNER_ENABLED = "0";
  process.env.FUSION_RELATION_AI_ENABLED = "1";
  openclawClient.chatCompletions = async (options) => {
    relationCall = options;
    return { choices: [{ message: { content: JSON.stringify({ edges: [] }) } }] };
  };

  try {
    await fusionOrchestrator.buildFusionPatch({
      message: "请推荐望京适合聚餐的餐厅",
      history: [],
      userId: "u_relation_model",
      sessionId: "s_relation_model",
      conversationId: "conv_relation_model",
      taskId: "task-model-2",
      runtimeAgentId: "main",
      taskModelContext: {
        publicModelId: "deepseek-v4-flash",
        displayName: "DeepSeek V4 Flash",
        model: "openclaw/main",
        providerModel: "xhaus-deepseek/deepseek-v4-flash",
        runtimeAgentId: "main",
        openclawSessionKey: "agent:main:xhaus-s-relation-model",
        taskId: "task-model-2",
      },
    });

    assert.ok(relationCall);
    assert.equal(relationCall.metadata.purpose, "fusion_relation_planner");
    assert.equal(relationCall.model, "openclaw/main");
    assert.equal(relationCall.providerModel, "xhaus-deepseek/deepseek-v4-flash");
    assert.equal(relationCall.selectedModel, "deepseek-v4-flash");
    assert.equal(relationCall.metadata.task_model_id, "deepseek-v4-flash");
    assert.equal(
      relationCall.metadata.session_key,
      "agent:main:xhaus-s-relation-model:task-task-model-2:fusion-relation-planner",
    );
  } finally {
    if (originalPlannerEnabled === undefined) delete process.env.FUSION_AI_PLANNER_ENABLED;
    else process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    if (originalRelationEnabled === undefined) delete process.env.FUSION_RELATION_AI_ENABLED;
    else process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    openclawClient.chatCompletions = originalChatCompletions;
  }
});

test("Fusion parses streamed bridge output when an explicit task model bypasses the HTTP response", async () => {
  const originalPlannerEnabled = process.env.FUSION_AI_PLANNER_ENABLED;
  const originalRelationEnabled = process.env.FUSION_RELATION_AI_ENABLED;
  const originalChatCompletions = openclawClient.chatCompletions;
  process.env.FUSION_AI_PLANNER_ENABLED = "1";
  process.env.FUSION_RELATION_AI_ENABLED = "0";
  openclawClient.chatCompletions = async (options) => {
    options.onDelta(JSON.stringify({
      title: "Streamed task plan",
      status: "planning",
      active_node_id: "location_candidates",
      nodes: [
        { id: "overview", type: "overview", title: "Overview", status: "planning", data: {} },
        { id: "location_candidates", type: "location", title: "地点候选", status: "ready", data: {} },
      ],
      edges: [{
        from: { node: "overview", port: "out" },
        to: { node: "location_candidates", port: "in" },
        relation: "depends_on",
      }],
    }));
    return null;
  };

  try {
    const patchEvent = await fusionOrchestrator.buildFusionPatch({
      message: "请推荐望京适合聚餐的餐厅",
      history: [],
      userId: "u_stream_model",
      sessionId: "s_stream_model",
      conversationId: "conv_stream_model",
      taskId: "task-stream-model",
      runtimeAgentId: "main",
      taskModelContext: {
        publicModelId: "deepseek-v4-flash",
        displayName: "DeepSeek V4 Flash",
        model: "openclaw/main",
        providerModel: "xhaus-deepseek/deepseek-v4-flash",
        runtimeAgentId: "main",
        openclawSessionKey: "agent:main:xhaus-s-stream-model",
        taskId: "task-stream-model",
      },
    });

    assert.equal(patchEvent.payload.title, "Streamed task plan");
    assert.ok(patchEvent.payload.nodes.some((node) => node.id === "location_candidates"));
  } finally {
    if (originalPlannerEnabled === undefined) delete process.env.FUSION_AI_PLANNER_ENABLED;
    else process.env.FUSION_AI_PLANNER_ENABLED = originalPlannerEnabled;
    if (originalRelationEnabled === undefined) delete process.env.FUSION_RELATION_AI_ENABLED;
    else process.env.FUSION_RELATION_AI_ENABLED = originalRelationEnabled;
    openclawClient.chatCompletions = originalChatCompletions;
  }
});

test("price adapter marks lowest Tavily result", async () => {
  const originalFetch = global.fetch;
  const originalTavilyKey = process.env.TAVILY_API_KEY;
  const originalFusionTavilyKey = process.env.FUSION_TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "test-tavily-key";
  delete process.env.FUSION_TAVILY_API_KEY;
  let requestBody = null;
  global.fetch = async (url, options = {}) => {
    assert.equal(String(url), "https://api.tavily.com/search");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-tavily-key");
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        results: [
          {
            title: "官方预订 168元",
            url: "https://official.example/item",
            content: "标准票 168元",
            score: 0.9,
          },
          {
            title: "平台 A ￥128",
            url: "https://a.example/item",
            content: "限时价 ￥128 起",
            score: 0.8,
          },
          {
            title: "平台 B",
            url: "https://b.example/item",
            content: "价格以页面为准",
            score: 0.7,
          },
          {
            title: "平台 C RMB 188",
            url: "https://c.example/item",
            content: "RMB 188 可预订",
            score: 0.6,
          },
        ],
      }),
    };
  };

  try {
    const result = await priceAdapter.fetchPrices({
      price_query: "北京酒店",
      skillData: {
        destination: "海淀",
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.provider, "tavily");
    assert.equal(result.source, "live_search");
    assert.equal(requestBody.api_key, "test-tavily-key");
    assert.equal(requestBody.search_depth, "advanced");
    assert.equal(requestBody.max_results, 8);
    assert.ok(requestBody.query.includes("北京酒店"));
    assert.ok(requestBody.query.includes("海淀"));
    assert.ok(requestBody.query.includes("全网价格 比价 最低价 官方 预订"));
    assert.equal(result.data.options[0].price_value, 128);
    assert.equal(result.data.options[0].is_lowest, true);
    assert.ok(result.data.options[0].name.startsWith("最低价 · "));
    assert.equal(result.data.best_price.price_value, 128);
  } finally {
    global.fetch = originalFetch;
    if (originalTavilyKey === undefined) {
      delete process.env.TAVILY_API_KEY;
    } else {
      process.env.TAVILY_API_KEY = originalTavilyKey;
    }
    if (originalFusionTavilyKey === undefined) {
      delete process.env.FUSION_TAVILY_API_KEY;
    } else {
      process.env.FUSION_TAVILY_API_KEY = originalFusionTavilyKey;
    }
  }
});
