const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const stylesheet = fs.readFileSync(
  path.resolve(__dirname, "../../public/ui-sample-main.css"),
  "utf8",
);
const satelliteStylesheet = fs.readFileSync(
  path.resolve(__dirname, "../../public/satellite-review.css"),
  "utf8",
);
const appScript = fs.readFileSync(
  path.resolve(__dirname, "../../public/app.js"),
  "utf8",
);

function ruleBody(selector) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stylesheet.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `missing CSS rule for ${selector}`);
  return match[1];
}

test("the blurred focus layer never intercepts modal interactions", () => {
  const focusLayer = ruleBody(
    "body.control-open #appShell.xhaus-chat-home .sample-board::after",
  );

  assert.match(focusLayer, /pointer-events\s*:\s*none\s*;/);
  assert.match(focusLayer, /backdrop-filter\s*:\s*blur\(6px\)\s*;/);
  assert.doesNotMatch(
    stylesheet,
    /body\.control-open #appShell\.xhaus-chat-home::after\s*\{/,
  );
});

test("the backdrop covers the full viewport while the board stays above it", () => {
  const backdrop = ruleBody("body.control-open #controlBackdrop");
  const board = ruleBody("body.control-open #appShell.xhaus-chat-home .sample-board");
  const shell = ruleBody("body.control-open #appShell.xhaus-chat-home");
  assert.match(shell, /z-index\s*:\s*10000\s*!important\s*;/);
  assert.match(shell, /overflow\s*:\s*visible\s*!important\s*;/);
  assert.match(shell, /max-width\s*:\s*none\s*!important\s*;/);
  assert.match(shell, /transform\s*:\s*none\s*!important\s*;/);
  assert.match(backdrop, /z-index\s*:\s*40\s*!important\s*;/);
  assert.match(backdrop, /position\s*:\s*fixed\s*!important\s*;/);
  assert.match(backdrop, /width\s*:\s*100vw\s*!important\s*;/);
  assert.match(backdrop, /height\s*:\s*100dvh\s*!important\s*;/);
  assert.match(backdrop, /backdrop-filter\s*:\s*blur\(6px\)\s*!important\s*;/);
  assert.match(board, /z-index\s*:\s*41\s*!important\s*;/);
});

test("opening a control locks body scrolling and closing restores it", () => {
  assert.match(appScript, /document\.body\.style\.overflow\s*=\s*["']hidden["']/);
  assert.match(appScript, /dataset\.controlOverflow/);
  assert.match(appScript, /document\.body\.style\.overflow\s*=\s*document\.body\.dataset\.controlOverflow/);
});

test("Satellite report overlay stays above the memory control panel", () => {
  assert.match(satelliteStylesheet, /#satelliteReportOverlay\s*\{[^}]*z-index\s*:\s*100000\s*!important\s*;/s);
});
