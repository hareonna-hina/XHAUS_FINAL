const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const publicRoot = path.join(__dirname, "../../../public");
const html = fs.readFileSync(path.join(publicRoot, "index.html"), "utf8");
const app = fs.readFileSync(path.join(publicRoot, "app.js"), "utf8");

test("served frontend contains an accessible model selector", () => {
  assert.match(html, /<select id="modelSelect" aria-label="任务主模型"/);
  assert.match(html, /聊天、规划与工具决策共同使用/);
  assert.match(app, /api\("\/api\/models"\)/);
});

test("frontend persists selection and sends the public model id", () => {
  assert.match(app, /localStorage\.setItem\(MODEL_SELECTION_KEY, model\.id\)/);
  assert.match(app, /model: state\.selectedModel \|\| undefined/);
  assert.match(app, /function modelOptionLabel\(model\)/);
  assert.match(app, /缺少 \$\{missing\.join\("、"\)\}/);
});

test("frontend falls back to an available model when a stored or configured default is unavailable", () => {
  assert.match(app, /function selectAvailableModel\(models, storedId, defaultId\)/);
  assert.match(app, /available\.find\(\(model\) => model\.id === storedId\)/);
  assert.match(app, /available\.find\(\(model\) => model\.id === defaultId\)/);
  assert.match(app, /selectAvailableModel\(state\.models, stored, catalog\.default_model\)/);
  assert.match(app, /selectAvailableModel\(state\.guiModels, stored, catalog\.default_model\)/);
});

test("frontend locks model and submit controls while a chat is active", () => {
  assert.match(app, /state\.chatSubmitting \|\| Boolean\(state\.currentTaskId\)/);
  assert.match(app, /select\.disabled = busy \|\| !hasAvailableModel/);
  assert.match(app, /send\.disabled = busy/);
});

test("frontend exposes an independent GUI model selector and task action", () => {
  assert.match(html, /<select id="guiModelSelect" aria-label="GUI 执行模型"/);
  assert.match(html, /<button id="guiTaskBtn"[^>]+>执行 GUI<\/button>/);
  assert.match(app, /api\("\/api\/gui\/models"\)/);
  assert.match(app, /localStorage\.setItem\(GUI_MODEL_SELECTION_KEY, model\.id\)/);
  assert.match(app, /model_id: modelId/);
  assert.match(app, /api\("\/api\/gui\/tasks"/);
});
