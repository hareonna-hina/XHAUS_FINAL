const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PUBLIC_ROOT = path.resolve(__dirname, "../../public");
const html = fs.readFileSync(path.join(PUBLIC_ROOT, "index.html"), "utf8");
const app = fs.readFileSync(path.join(PUBLIC_ROOT, "app.js"), "utf8");
const routes = fs.readFileSync(path.resolve(__dirname, "../routes/xhaus.js"), "utf8");

test("Satellite report view exposes observation and explicit review actions", () => {
  for (const id of [
    "satelliteReportPanel",
    "startSatelliteObservationBtn",
    "acceptSatelliteProposalBtn",
    "rejectSatelliteProposalBtn",
    "satelliteChanges",
  ]) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  assert.match(app, /\/api\/xhaus\/satellite\/run/);
  assert.match(app, /\/api\/xhaus\/satellite\/apply/);
  assert.match(app, /\/api\/xhaus\/satellite\/reject/);
  assert.match(app, /确认前不会写入认知文档，也不会装载 Skill/);
});

test("Satellite run route can only create a proposal; apply and reject stay explicit", () => {
  const runRoute = routes.slice(
    routes.indexOf('router.post("/xhaus/satellite/run"'),
    routes.indexOf('router.post("/xhaus/satellite/apply"'),
  );
  assert.match(runRoute, /apply:\s*false/);
  assert.match(runRoute, /mode:\s*"proposal"/);
  assert.doesNotMatch(runRoute, /req\.body\?\.(apply|mode)/);
  assert.match(routes, /router\.post\("\/xhaus\/satellite\/apply"/);
  assert.match(routes, /router\.post\("\/xhaus\/satellite\/reject"/);
});

test("Satellite report renders structured changes instead of the Markdown log editor", () => {
  assert.match(app, /proposal\.changes/);
  assert.match(app, /renderSatelliteChange/);
  assert.match(app, /root\.hidden = satelliteView/);
  assert.match(app, /reportPanel\.hidden = !satelliteView/);
});

test("Satellite apply gives explicit progress and completion feedback", () => {
  assert.match(app, /修改中…/);
  assert.match(app, /修改完成/);
  assert.match(app, /state\.satelliteStatus\s*=\s*data;[\s\S]*renderSatelliteReport\(\)/);
});

test("skill and memory cards expose real activation switches", () => {
  const placeholderRenderer = app.slice(
    app.indexOf("function renderPlaceholderManagedList"),
    app.indexOf("function renderManagedList"),
  );
  assert.match(app, /<button class="managed-switch/);
  assert.match(app, /role="switch"/);
  assert.match(app, /aria-checked=/);
  assert.match(app, /\/activation/);
  assert.doesNotMatch(placeholderRenderer, /managed-switch/);
  assert.match(routes, /router\.patch\("\/xhaus\/skills\/:name\/activation"/);
  assert.match(routes, /router\.patch\("\/xhaus\/self-cognition\/:name\/activation"/);
  assert.match(routes, /skill_activation_sync_failed/);
  assert.match(routes, /rollback_warnings/);
});


test("Satellite overlay uses the pink action system and a spacious report card", () => {
  const satelliteStylesheet = fs.readFileSync(path.join(PUBLIC_ROOT, "satellite-review.css"), "utf8");

  assert.match(
    satelliteStylesheet,
    /\.satellite-report-overlay \.detail-modal\s*\{[\s\S]*?width:\s*min\(920px, calc\(100vw - 64px\)\)\s*!important/,
  );
  assert.match(
    satelliteStylesheet,
    /\.satellite-report-overlay \.satellite-decision-btn\s*\{[\s\S]*?min-height:\s*48px\s*!important[\s\S]*?border-radius:\s*16px\s*!important/,
  );
  assert.match(
    satelliteStylesheet,
    /\.satellite-report-overlay \.satellite-decision-btn\.is-accept\s*\{[\s\S]*?background:\s*linear-gradient\(135deg, #ff796e, #ffa370\)\s*!important/,
  );
  assert.match(
    satelliteStylesheet,
    /\.satellite-report-overlay \.satellite-decision-btn\.is-reject\s*\{[\s\S]*?background:\s*linear-gradient\(135deg, rgba\(255, 235, 232, \.98\), rgba\(255, 247, 239, \.98\)\)\s*!important/,
  );
});


test("Satellite apply resolves an already-recorded proposal as no changes in the UI", () => {
  assert.match(
    app,
    /\["applied", "applied_with_relink_warning", "no_changes"\]\.includes\(data\.status\)/,
  );
  assert.match(app, /\\u65e0\\u9700\\u4fee\\u6539/);
});


test("Satellite pending reports render persisted report content in the UI", () => {
  assert.match(app, /phase !== "pending"/);
  assert.match(app, /data && data\.report && data\.report\.content/);
  assert.match(app, /satelliteReportMessage\(data, phase, messages\)/);
});


test("identity recovery loads account conversation history from the server", () => {
  assert.match(app, /restoreAccountConversations\(\{ migrateLocal: false \}\)/);
  assert.match(app, /\/api\/xhaus\/conversations/);
  assert.match(app, /saveCloudConversation\(conversation\)/);
});
