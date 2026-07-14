const { dataOf, resultBlock, runNode, script } = require("../runtime");
const {
  extractArea,
  extractCuisine,
  extractPeople,
  extractQueueScenario,
  hasContextualFoodReference,
  hasExplicitArea,
  isFoodIntent,
  isFoodQueueIntent,
} = require("../intent");

function restaurantsOf(result) {
  const data = dataOf(result);
  return data.restaurants || [];
}

function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s\u3000]/g, "")
    .replace(/[\uff08(].*?[\uff09)]/g, "")
    .replace(/[\u00b7·\-_/]/g, "");
}

const KNOWN_RESTAURANTS = [
  ["\u706b\u7089\u706b\u70e4\u8089", "r016"],
  ["\u706b\u7089\u706b", "r016"],
  ["\u5927\u6876\u97e9\u56fd\u70e4\u8089", "r015"],
  ["\u5927\u6876", "r015"],
  ["\u5927\u69d0\u97e9\u56fd\u70e4\u8089", "r015"],
  ["\u5927\u69d0", "r015"],
  ["\u6d77\u5e95\u635e", "r004"],
  ["\u91d1\u9cb7", "r001"],
  ["\u677e\u5b50", "r002"],
  ["\u6751\u4e0a", "r003"],
  ["\u897f\u8d1d", "r005"],
  ["\u7eff\u8336", "r006"],
  ["\u5c40\u6c14", "r007"],
  ["\u592a\u4e8c", "r008"],
  ["\u559c\u8336", "r009"],
];

function ordinalFromText(text) {
  const value = String(text || "");
  const digit = value.match(/(?:\u7b2c\s*)?([1-9])\s*(?:\u4e2a|\u5bb6|\u53f7|\u9879|\.)/);
  if (digit) return Number.parseInt(digit[1], 10) - 1;
  const map = { "\u4e00": 0, "\u4e8c": 1, "\u4e24": 1, "\u4e09": 2, "\u56db": 3, "\u4e94": 4, "\u516d": 5, "\u4e03": 6, "\u516b": 7, "\u4e5d": 8 };
  const cn = value.match(/\u7b2c\s*([\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d])\s*(?:\u4e2a|\u5bb6|\u53f7|\u9879)?/);
  if (cn) return map[cn[1]];
  return -1;
}

function pushRestaurantName(names, raw) {
  const name = String(raw || "")
    .replace(/^#+\s*/, "")
    .replace(/^\*+|\*+$/g, "")
    .replace(/[\uff0c,].*$/, "")
    .trim();
  if (name && name.length <= 40 && !names.includes(name)) names.push(name);
}

function parseRestaurantNamesFromText(text) {
  const names = [];
  const value = String(text || "");
  const lineRe = /^\s*(?:[-*]\s*)?(?:\d+|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]+)[\.\u3001]\s*(?:\*\*)?([^\n\u2b50\u2605\u3010\uffe5]+?)(?:\*\*)?(?:\s|$|\u2b50|\u2605|\u3010|\uffe5)/gm;
  let match;
  while ((match = lineRe.exec(value))) pushRestaurantName(names, match[1]);
  const boldRe = /\*\*([^*\n]+?(?:\u5e97|\u9986|\u5c4b|\u697c|\u9601|\u5c45|\u70e4\u8089)(?:[\uff08(][^\uff09)]*[\uff09)])?)\*\*/g;
  while ((match = boldRe.exec(value))) pushRestaurantName(names, match[1]);
  const bookedRe = /\u5df2\u5728\u300c([^\u300d]+)\u300d/g;
  while ((match = bookedRe.exec(value))) pushRestaurantName(names, match[1]);
  return names;
}

function recentRestaurantNames(history = []) {
  const names = [];
  for (const msg of [...history].reverse()) {
    if (!msg || msg.role === "user") continue;
    for (const name of parseRestaurantNamesFromText(msg.content || "")) {
      if (!names.includes(name)) names.push(name);
    }
    if (names.length >= 10) break;
  }
  return names;
}

function restaurantByName(name, restaurants = []) {
  const target = normalizeName(name);
  if (!target) return null;
  return restaurants.find((item) => {
    if (!item || !item.id || !item.name) return false;
    const itemName = normalizeName(item.name);
    return itemName === target || itemName.includes(target) || target.includes(itemName);
  }) || null;
}

function restaurantIdFromText(text, restaurants = [], history = [], allRestaurants = []) {
  const value = String(text || "");
  const normalizedText = normalizeName(value);
  const all = [...restaurants, ...allRestaurants];

  const ordinal = ordinalFromText(value);
  const rawHistoryNames = recentRestaurantNames(history);
  const historyNames = rawHistoryNames.filter((name) => restaurantByName(name, all));
  if (ordinal >= 0 && historyNames[ordinal]) {
    const byOrdinal = restaurantByName(historyNames[ordinal], all);
    if (byOrdinal) return byOrdinal.id;
  }

  for (const [name, id] of KNOWN_RESTAURANTS) {
    if (normalizedText.includes(normalizeName(name))) return id;
  }

  const matchedByCurrentList = restaurantByName(value, restaurants);
  if (matchedByCurrentList) return matchedByCurrentList.id;

  const matchedByAll = restaurantByName(value, allRestaurants);
  if (matchedByAll) return matchedByAll.id;

  for (const name of historyNames) {
    if (normalizedText.includes(normalizeName(name)) || normalizeName(name).includes(normalizedText)) {
      const byHistoryName = restaurantByName(name, all);
      if (byHistoryName) return byHistoryName.id;
    }
  }

  if (hasContextualFoodReference(value) && historyNames[0]) {
    const lastRestaurant = restaurantByName(historyNames[0], all);
    if (lastRestaurant) return lastRestaurant.id;
  }

  return "";
}

async function loadAllRestaurants() {
  const result = await runNode(script("food-guide", "search-restaurants.js"), ["--limit", "200", "--sort", "rating"]);
  return result.ok ? restaurantsOf(result) : [];
}

function hasSpecificUnknownRestaurantName(text) {
  const value = String(text || "");
  return /[\u4e00-\u9fa5]{2,}(?:\u5e97|\u9986|\u5c4b|\u697c|\u9601|\u5c45|\u70e4\u8089|\u706b\u9505)?/.test(value)
    && !extractCuisine(value)
    && !hasContextualFoodReference(value);
}

async function execute({ message, history = [] }) {
  const area = extractArea(message);
  const cuisine = extractCuisine(message);
  const people = extractPeople(message);
  const wantsQueue = isFoodQueueIntent(message);
  const allRestaurants = await loadAllRestaurants();
  const explicitId = restaurantIdFromText(message, [], history, allRestaurants);

  const searchArgs = [];
  if (explicitId && wantsQueue) {
    searchArgs.push("--id", explicitId);
  } else {
    if (hasExplicitArea(message)) searchArgs.push("--area", area);
    if (cuisine) searchArgs.push("--cuisine", cuisine);
    searchArgs.push("--people", String(people), "--limit", "5", "--sort", "wait");
  }

  const search = await runNode(script("food-guide", "search-restaurants.js"), searchArgs);
  const blocks = [resultBlock("food-guide/search-restaurants", search)];
  let didQueue = false;
  let directReply = "";

  if (wantsQueue && search.ok) {
    const restaurants = restaurantsOf(search);
    let restaurantId = explicitId || restaurantIdFromText(message, restaurants, history, allRestaurants);
    if (!restaurantId && restaurants.length === 1 && !hasSpecificUnknownRestaurantName(message)) {
      restaurantId = restaurants[0].id;
    }
    if (restaurantId) {
      const queueArgs = ["take", "--restaurant-id", restaurantId, "--people", String(people), "--name", "\u987e\u5ba2"];
      const scenario = extractQueueScenario(message);
      if (scenario) queueArgs.push("--scenario", scenario);
      const queue = await runNode(script("food-guide", "queue-number.js"), queueArgs);
      didQueue = Boolean(queue && queue.ok);
      if (didQueue) {
        directReply = (queue.json && queue.json.summary) || dataOf(queue).summary || "";
      }
      blocks.push(resultBlock("food-guide/queue-number take", queue));
    } else {
      blocks.push("## food-guide/queue-number take\nsummary:\n我还没有确认你要订哪一家餐厅。请告诉我店名，或者说列表里的第几家，我再帮你取号。\n\njson:\n{}");
    }
  }

  return { context: blocks.join("\n\n"), direct: didQueue, directReply };
}

module.exports = {
  description: "本地餐饮推荐与排队取号",
  execute,
  matches: isFoodIntent,
  name: "food-guide",
};
