const { resultBlock, runNode, script } = require("../runtime");
const { extractArea, extractPeople, includesAny } = require("../intent");

function matches(message) {
  const text = String(message || "").toLowerCase();
  return includesAny(text, ["entertainment-scout", "entertainment", "movie", "spa", "game", "\u7535\u5f71", "\u5a31\u4e50", "\u6c64\u6cc9", "\u6e38\u620f", "\u4f11\u95f2"]);
}

async function execute({ message }) {
  const area = extractArea(message);
  const type = String(message || "").includes("\u7535\u5f71") ? "\u7535\u5f71" : String(message || "").includes("\u6c64\u6cc9") ? "\u6c64\u6cc9" : String(message || "").includes("\u6e38\u620f") ? "\u6e38\u620f" : "";
  const people = extractPeople(message);
  const args = ["--area", area, "--people", String(people), "--limit", "5"];
  if (type) args.splice(2, 0, "--type", type);
  const result = await runNode(script("entertainment-scout", "entertainment-query.js"), args);
  return { context: resultBlock("entertainment-scout/entertainment-query", result), direct: false };
}

module.exports = {
  description: "饭后娱乐推荐",
  execute,
  matches,
  name: "entertainment-scout",
};
