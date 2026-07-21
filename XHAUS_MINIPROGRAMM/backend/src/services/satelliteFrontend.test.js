const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../../..");
const routes = fs.readFileSync(path.join(root, "backend/src/routes/xhaus.js"), "utf8");
const page = fs.readFileSync(path.join(root, "miniprogram/pages/memory/index.js"), "utf8");
const template = fs.readFileSync(path.join(root, "miniprogram/pages/memory/index.wxml"), "utf8");
const api = fs.readFileSync(path.join(root, "miniprogram/services/apiService.js"), "utf8");
const environments = fs.readFileSync(path.join(root, "miniprogram/envList.js"), "utf8");
const backendEnv = fs.readFileSync(path.join(root, "backend/src/config/env.js"), "utf8");

test("mini program exposes the full Satellite review contract", () => {
  assert.match(routes, /router\.get\("\/xhaus\/satellite\/proposal"/);
  assert.match(routes, /router\.post\("\/xhaus\/satellite\/apply"/);
  assert.match(routes, /router\.post\("\/xhaus\/satellite\/reject"/);
  assert.match(template, /bindtap="applyProposal"/);
  assert.match(template, /bindtap="rejectProposal"/);
  assert.match(template, /proposal\.evaluationText/);
  assert.match(template, /proposal\.shadowText/);
});

test("pending proposals are restored and only supported terminal states stop polling", () => {
  assert.match(page, /onShow\(\)\s*\{\s*this\.loadProposal\(\)/);
  assert.match(page, /"proposal_ready",\s*"applied",\s*"rejected",\s*"no_changes",\s*"error"/);
  assert.doesNotMatch(page, /applied_with_relink_warning/);
});

test("identity and deployment ports stay compatible", () => {
  assert.match(api, /mergedHeaders\["x-bind-code"\]\s*=\s*identity\.bind_code/);
  assert.match(environments, /:3001/);
  assert.match(backendEnv, /process\.env\.PORT\s*\|\|\s*"3000"/);
});
