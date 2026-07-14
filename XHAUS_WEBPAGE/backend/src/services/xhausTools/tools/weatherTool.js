const { resultBlock, runNode, script } = require("../runtime");
const { extractArea, includesAny } = require("../intent");

function matches(message) {
  const text = String(message || "").toLowerCase();
  return includesAny(text, ["weather", "\u5929\u6c14", "\u4e0b\u96e8", "\u6e29\u5ea6", "\u6c14\u6e29"]);
}

async function execute({ message }) {
  const area = extractArea(message);
  const result = await runNode(script("weather", "weather-query.js"), ["--area", area]);
  return { context: resultBlock("weather/weather-query", result), direct: false };
}

module.exports = {
  description: "查询实时天气与3日预报",
  execute,
  matches,
  name: "weather",
};
