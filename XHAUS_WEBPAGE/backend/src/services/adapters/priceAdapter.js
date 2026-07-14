function parseBudget(request = {}) {
  const text = String(request.text || request.message || "");
  const budgetMatch = text.match(/(\d{2,5})\s*(?:元|块|rmb|cny)?/i);
  return budgetMatch ? `${budgetMatch[1]} 元` : request.budget || "";
}

function firstText(value) {
  if (Array.isArray(value)) {
    return value.map(firstText).find(Boolean) || "";
  }
  return String(value || "").trim();
}

function tavilyKey() {
  return firstText(process.env.TAVILY_API_KEY || process.env.FUSION_TAVILY_API_KEY || "");
}

function buildPriceQuery(request = {}) {
  const skillData = request.skillData && typeof request.skillData === "object" ? request.skillData : {};
  const base = firstText(request.price_query || request.query || request.text || request.message);
  const extras = [
    skillData.product,
    skillData.item,
    skillData.place,
    skillData.destination,
    skillData.category,
  ].map(firstText).filter(Boolean);
  return [base, ...extras, "全网价格 比价 最低价 官方 预订"].filter(Boolean).join(" ");
}

function sourceFromUrl(url) {
  try {
    return new URL(String(url || "")).hostname.replace(/^www\./i, "");
  } catch (err) {
    return "";
  }
}

function normalizePriceText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function parsePriceValue(rawText) {
  const text = String(rawText || "");
  const patterns = [
    /[¥￥]\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi,
    /\b(?:RMB|CNY)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi,
    /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:元|块)/gi,
  ];
  const matches = [];
  patterns.forEach((pattern) => {
    let match = pattern.exec(text);
    while (match) {
      const value = Number(String(match[1] || "").replace(/,/g, ""));
      if (Number.isFinite(value) && value > 0) {
        matches.push({
          price: normalizePriceText(match[0]),
          price_value: value,
        });
      }
      match = pattern.exec(text);
    }
  });
  if (!matches.length) {
    return { price: "", price_value: null };
  }
  matches.sort((a, b) => a.price_value - b.price_value);
  return matches[0];
}

function tavilyOption(item = {}) {
  const title = firstText(item.title);
  const url = firstText(item.url);
  const snippet = firstText(item.content || item.snippet || item.description);
  const source = firstText(item.source) || sourceFromUrl(url);
  const priceInfo = parsePriceValue(`${title} ${snippet}`);
  const name = title || source || "价格候选";
  return {
    name,
    title,
    source,
    url,
    price: priceInfo.price,
    price_value: priceInfo.price_value,
    snippet,
    score: Number.isFinite(Number(item.score)) ? Number(item.score) : 0,
  };
}

function sortPriceOptions(options) {
  return options.slice().sort((a, b) => {
    const aPrice = Number.isFinite(a.price_value);
    const bPrice = Number.isFinite(b.price_value);
    if (aPrice && bPrice) {
      return a.price_value - b.price_value;
    }
    if (aPrice) {
      return -1;
    }
    if (bPrice) {
      return 1;
    }
    return b.score - a.score;
  });
}

async function searchTavilyPrices(key, query) {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      api_key: key,
      query,
      search_depth: "advanced",
      max_results: 8,
      include_answer: false,
      include_raw_content: false,
    }),
  });
  if (!response.ok) {
    throw new Error(`tavily_http_${response.status}`);
  }
  return response.json();
}

async function fetchPrices(request = {}) {
  const budget = parseBudget(request);
  const query = buildPriceQuery(request);
  const key = tavilyKey();
  if (key) {
    try {
      const result = await searchTavilyPrices(key, query);
      const rawResults = Array.isArray(result.results) ? result.results : [];
      const options = sortPriceOptions(rawResults.map(tavilyOption));
      const bestPrice = options.find((option) => Number.isFinite(option.price_value)) || null;
      if (bestPrice) {
        bestPrice.is_lowest = true;
        bestPrice.name = `最低价 · ${bestPrice.name}`;
      }
      return {
        ok: true,
        provider: "tavily",
        source: "live_search",
        updated_at: new Date().toISOString(),
        data: {
          budget: budget || "待确认",
          query,
          options,
          best_price: bestPrice,
          status: bestPrice ? "live_search_ok" : "no_price_found",
        },
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        provider: "tavily",
        source: "error",
        updated_at: new Date().toISOString(),
        data: {
          budget: budget || "待确认",
          query,
          options: [],
          best_price: null,
          status: "error",
        },
        error: err && err.message ? err.message : "tavily_search_failed",
      };
    }
  }
  return {
    ok: false,
    provider: "price-service",
    source: "unavailable",
    updated_at: new Date().toISOString(),
    data: {
      budget: budget || "待确认",
      query,
      options: [],
      best_price: null,
      status: "price_service_not_configured",
    },
    error: "price_service_not_configured",
  };
}

module.exports = {
  fetchPrices,
  buildPriceQuery,
  parsePriceValue,
};
