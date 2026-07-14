const { resultBlock, runNode, script } = require("../runtime");
const { extractRoute, extractRouteMode, includesAny } = require("../intent");

function matches(message) {
  const text = String(message || "").toLowerCase();
  return includesAny(text, ["mobility-planner", "mobility", "route", "navigation", "transit", "\u8def\u7ebf", "\u5bfc\u822a", "\u51fa\u884c", "\u6253\u8f66", "\u5730\u94c1", "\u600e\u4e48\u53bb"]);
}

async function execute({ message }) {
  const route = extractRoute(message);
  const mode = extractRouteMode(message);
  const result = await runNode(script("mobility-planner", "mobility-plan.js"), ["route", "--from", route.from, "--to", route.to, "--mode", mode]);
  return { context: resultBlock("mobility-planner/mobility-route", result), direct: false };
}

module.exports = {
  description: "出行方案对比与路线规划",
  execute,
  matches,
  name: "mobility-planner",
};
