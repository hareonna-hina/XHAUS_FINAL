function includesAny(text, words) {
  return words.some((word) => text.includes(word));
}

function extractPeople(text) {
  const match = String(text || "").match(/([0-9]{1,2})\s*(?:\u4eba|\u4f4d)/);
  if (!match) return 2;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 12) : 2;
}

function parseSmallChineseNumber(value) {
  const text = String(value || "").trim();
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  const map = {
    "\u4e00": 1,
    "\u4e8c": 2,
    "\u4e24": 2,
    "\u4e09": 3,
    "\u56db": 4,
    "\u4e94": 5,
    "\u516d": 6,
    "\u4e03": 7,
    "\u516b": 8,
    "\u4e5d": 9,
    "\u5341": 10,
  };
  if (map[text]) return map[text];
  const teen = text.match(/^\u5341([\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d])$/);
  if (teen) return 10 + map[teen[1]];
  const tens = text.match(/^([\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94])\u5341$/);
  if (tens) return map[tens[1]] * 10;
  return 0;
}

function extractQueueScenario(text) {
  const value = String(text || "");
  const match = value.match(/(?:\u524d\u9762|\u8fd8\u5269|\u5269\u4e0b|\u7b49\u5f85|\u6392\u961f)[^0-9\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]{0,8}([0-9]{1,2}|[\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]{1,3})\s*\u684c/);
  if (!match) return "";
  const count = parseSmallChineseNumber(match[1]);
  return count > 0 ? `ahead_${Math.min(count, 50)}` : "";
}

function extractArea(text) {
  const value = String(text || "");
  const areas = ["\u671b\u4eac", "\u4e09\u91cc\u5c6f", "\u56fd\u8d38", "\u4e2d\u5173\u6751", "\u671d\u9633\u5927\u60a6\u57ce", "\u4e94\u9053\u53e3", "\u897f\u4e8c\u65d7", "\u7c0b\u8857"];
  return areas.find((area) => value.includes(area)) || "\u671b\u4eac";
}

function hasExplicitArea(text) {
  const value = String(text || "");
  return ["\u671b\u4eac", "\u4e09\u91cc\u5c6f", "\u56fd\u8d38", "\u4e2d\u5173\u6751", "\u671d\u9633\u5927\u60a6\u57ce", "\u4e94\u9053\u53e3", "\u897f\u4e8c\u65d7", "\u7c0b\u8857"].some((area) => value.includes(area));
}

function extractCuisine(text) {
  const cuisineHints = [
    ["\u5927\u6876", "\u97e9\u5f0f\u70e4\u8089"],
    ["\u5927\u69d0", "\u97e9\u5f0f\u70e4\u8089"],
    ["\u706b\u7089\u706b", "\u70e4\u8089"],
    ["\u97e9\u56fd\u70e4\u8089", "\u97e9\u5f0f\u70e4\u8089"],
    ["\u97e9\u5f0f\u70e4\u8089", "\u97e9\u5f0f\u70e4\u8089"],
    ["\u97e9\u9910", "\u97e9\u5f0f\u70e4\u8089"],
    ["\u70e4\u8089", "\u70e4\u8089"],
    ["\u65e5\u6599", "\u65e5\u6599"],
    ["\u706b\u9505", "\u706b\u9505"],
    ["\u5ddd\u83dc", "\u5ddd\u83dc"],
    ["\u897f\u5317\u83dc", "\u897f\u5317\u83dc"],
    ["\u676d\u5e2e\u83dc", "\u676d\u5e2e\u83dc"],
    ["\u5317\u4eac\u83dc", "\u5317\u4eac\u83dc"],
    ["\u8336\u996e\u751c\u54c1", "\u8336\u996e\u751c\u54c1"],
  ];
  const value = String(text || "");
  const found = cuisineHints.find(([keyword]) => value.includes(keyword));
  return found ? found[1] : "";
}

function extractRoute(text) {
  const match = String(text || "").match(/\u4ece([^\s\uff0c\u3002,]+?)\u5230([^\s\uff0c\u3002,]+?)(?:\u600e\u4e48|\u5982\u4f55|\u8def\u7ebf|\u51fa\u884c|$)/);
  if (match) {
    return { from: match[1], to: match[2] };
  }
  return { from: extractArea(text), to: String(text || "").includes("\u4e09\u91cc\u5c6f") ? "\u4e09\u91cc\u5c6f" : "\u56fd\u8d38" };
}

function extractRouteMode(text) {
  const value = String(text || "");
  if (includesAny(value, ["\u6b65\u884c", "\u8d70\u8def", "\u8d70\u8fc7\u53bb", "walk", "walking"])) return "walking";
  if (includesAny(value, ["\u5730\u94c1", "\u516c\u4ea4", "\u516c\u5171\u4ea4\u901a", "subway", "metro", "bus", "transit"])) return "transit";
  if (includesAny(value, ["\u9a91\u884c", "\u81ea\u884c\u8f66", "\u5355\u8f66", "bike", "bicycle", "bicycling"])) return "bicycling";
  return "driving";
}

function isFoodQueueIntent(text) {
  const value = String(text || "").toLowerCase();
  return includesAny(value, [
    "food-guide", "food guide", "queue", "ticket", "take number", "waitlist", "reserve", "booking", "book a table", "table", "seat",
    "\u53d6\u53f7", "\u6392\u961f", "\u7b49\u4f4d", "\u62ff\u53f7", "\u7ea6\u53f7", "\u53eb\u53f7", "\u6392\u53f7", "\u6392\u4e2a\u53f7",
    "\u9884\u7ea6", "\u9884\u8ba2", "\u9884\u5b9a", "\u8ba2\u5ea7", "\u8ba2\u4f4d", "\u8ba2\u4e00\u4e0b", "\u8ba2\u4e2a", "\u8ba2\u4e2a\u4f4d", "\u8ba2\u684c", "\u8ba2\u4e00\u684c", "\u5b9a\u4f4d", "\u5b9a\u4e00\u4e0b", "\u5b9a\u4e2a", "\u5b9a\u4e2a\u4f4d",
    "\u5360\u5ea7", "\u5360\u4f4d", "\u7b49\u684c", "\u4f4d\u5b50", "\u4f4d\u7f6e", "\u5ea7\u4f4d", "\u7559\u4f4d",
  ]);
}

function isFoodIntent(text) {
  const value = String(text || "").toLowerCase();
  return isFoodQueueIntent(value) || includesAny(value, [
    "restaurant", "dining", "food", "meal", "dinner", "lunch",
    "\u9910\u5385", "\u996d\u5e97", "\u7f8e\u98df", "\u5403\u996d", "\u665a\u996d", "\u5348\u996d", "\u65e9\u996d", "\u591c\u5bb5",
    "\u65e5\u6599", "\u706b\u9505", "\u70e4\u8089", "\u70e7\u70e4", "\u97e9\u9910", "\u97e9\u56fd\u70e4\u8089", "\u5ddd\u83dc", "\u897f\u9910", "\u751c\u54c1", "\u5976\u8336",
  ]);
}

function hasContextualFoodReference(text) {
  const value = String(text || "");
  return /(?:\u7b2c\s*[1-9\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]|[1-9]\s*(?:\u4e2a|\u5bb6)|\u8fd9\u4e2a|\u90a3\u4e2a|\u8fd9\u5bb6|\u90a3\u5bb6|\u521a\u624d|\u4e0a\u9762|\u524d\u9762|\u5217\u8868|\u5b83|\u5c31\u8fd9)/u.test(value);
}

module.exports = {
  extractArea,
  extractCuisine,
  extractPeople,
  extractQueueScenario,
  extractRoute,
  extractRouteMode,
  hasContextualFoodReference,
  hasExplicitArea,
  includesAny,
  isFoodIntent,
  isFoodQueueIntent,
};
