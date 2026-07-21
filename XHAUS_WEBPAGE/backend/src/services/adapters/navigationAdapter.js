const ROUTE_PLACEHOLDERS = new Set([
  "",
  "当前位置",
  "目的地",
  "起点",
  "终点",
  "起点待确认",
  "终点待确认",
  "起点待补充",
  "终点待补充",
  "待确认",
]);

function normalizePlace(value) {
  const raw = String(value || "");
  const trimChars = new Set([" ", "\t", "\n", "\r", ",", ".", "!", "?", ":", "：", "，", "。", "！", "？", "、"]);
  let start = 0;
  let end = raw.length;
  while (start < end && trimChars.has(raw[start])) {
    start += 1;
  }
  while (end > start && trimChars.has(raw[end - 1])) {
    end -= 1;
  }
  return raw.slice(start, end).trim();
}

function hasAlphaNumericOrCjk(text) {
  for (const char of String(text || "")) {
    const code = char.codePointAt(0);
    if (!Number.isFinite(code)) continue;
    if (
      (code >= 48 && code <= 57)
      || (code >= 65 && code <= 90)
      || (code >= 97 && code <= 122)
      || (code >= 0x4e00 && code <= 0x9fff)
    ) {
      return true;
    }
  }
  return false;
}

function isUsablePlace(value) {
  const text = normalizePlace(value);
  if (ROUTE_PLACEHOLDERS.has(text)) {
    return false;
  }
  if (!hasAlphaNumericOrCjk(text)) {
    return false;
  }
  let allDigits = true;
  for (const char of text) {
    if (char < "0" || char > "9") {
      allDigits = false;
      break;
    }
  }
  return text.length >= 2 && !allDigits;
}

function sanitizePlaceName(value, fallback = "") {
  return normalizePlace(String(value || fallback || "").replace(/[|;,]/g, " "));
}

function cleanRoutePhrase(value) {
  let text = sanitizePlaceName(value);
  text = text
    .replace(/^(?:帮我|请|麻烦|看一下|看下|查一下|查下|规划一下|规划下|我想|我要|需要|想)?(?:看|查|规划)?/, "")
    .replace(/(?:怎么去|如何去|怎么走|路线|导航|出行方案|公交地铁和打车.*|公交和打车.*|打车和公交.*|都列出来.*|列出来.*|方案.*)$/i, "")
    .replace(/(?:出发|出发地|目的地|终点|起点)$/i, "");
  return sanitizePlaceName(text);
}

function naturalRouteCandidate(from, to) {
  const candidateFrom = cleanRoutePhrase(from);
  const candidateTo = cleanRoutePhrase(to);
  return {
    from: isUsablePlace(candidateFrom) ? candidateFrom : "",
    to: isUsablePlace(candidateTo) ? candidateTo : "",
  };
}

function parseNaturalRouteText(text) {
  const value = String(text || "").trim();
  if (!value) {
    return { from: "", to: "" };
  }
  const patterns = [
    /(?:从|由)([^，。,.\n]{2,40}?)(?:到|至|致|去|前往)([^，。,.\n]{2,48})/i,
    /(?:起点|出发地)(?:是|为|：|:)?([^，。,.\n]{2,40}).{0,12}?(?:终点|目的地)(?:是|为|：|:)?([^，。,.\n]{2,48})/i,
    /(?:终点|目的地)(?:是|为|：|:)?([^，。,.\n]{2,48}).{0,12}?(?:起点|出发地)(?:是|为|：|:)?([^，。,.\n]{2,40})/i,
    /到([^，。,.\n]{2,48})[，,、\s]*(?:从|由)([^，。,.\n]{2,40})(?:出发)?/i,
    /([^，。,.\n]{2,24})(?:去|前往)([^，。,.\n]{2,48})/i,
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (!match) {
      continue;
    }
    if (pattern.source.startsWith("(?:终点") || pattern.source.startsWith("到")) {
      const candidate = naturalRouteCandidate(match[2], match[1]);
      if (candidate.from && candidate.to) {
        return candidate;
      }
      continue;
    }
    const candidate = naturalRouteCandidate(match[1], match[2]);
    if (candidate.from && candidate.to) {
      return candidate;
    }
  }
  return { from: "", to: "" };
}

function parseRouteHint(message = {}) {
  const route = message.route && typeof message.route === "object" ? message.route : {};
  const directFrom = sanitizePlaceName(
    message.from || message.origin || message.start || message.start_location || message.departure || route.from || route.origin || route.start || "",
  );
  const directTo = sanitizePlaceName(
    message.to || message.destination || message.end || message.end_location || message.arrival || route.to || route.destination || route.end || "",
  );
  const natural = parseNaturalRouteText([
    message.text,
    message.message,
    message.query,
    message.prompt,
  ].filter(Boolean).join("\n"));
  return {
    from: isUsablePlace(directFrom) ? directFrom : natural.from,
    to: isUsablePlace(directTo) ? directTo : natural.to,
  };
}

const CITY_HINTS = [
  { city: "北京", pattern: /(北京|海淀|清华|北大|中关村|五道口|北京交通大学|北交|望京|三里屯|国贸|王府井)/ },
  { city: "上海", pattern: /(上海|静安|虹桥|浦东|徐家汇|陆家嘴|人民广场)/ },
  { city: "广州", pattern: /(广州|天河|越秀|番禺|白云)/ },
  { city: "深圳", pattern: /(深圳|南山|福田|宝安|罗湖)/ },
  { city: "杭州", pattern: /(杭州|西湖|滨江|余杭)/ },
];

function firstRouteCityValue(request = {}, route = {}) {
  const nestedRoute = request.route && typeof request.route === "object" ? request.route : {};
  return firstText(
    request.city
      || request.amap_city
      || request.adcity
      || nestedRoute.city
      || nestedRoute.adcity
      || nestedRoute.cityname
      || route.city
      || route.adcity
      || route.cityname,
  );
}

function inferRouteCity(request = {}, route = {}) {
  const explicitCity = firstRouteCityValue(request, route);
  if (explicitCity) {
    return explicitCity;
  }
  const nestedRoute = request.route && typeof request.route === "object" ? request.route : {};
  const text = [
    request.text,
    request.message,
    request.query,
    request.prompt,
    route.from,
    route.to,
    nestedRoute.from,
    nestedRoute.to,
    nestedRoute.origin,
    nestedRoute.destination,
  ].map(firstText).filter(Boolean).join(" ");
  const matched = CITY_HINTS.find((item) => item.pattern.test(text));
  if (matched) {
    return matched.city;
  }
  return firstText(process.env.FUSION_AMAP_CITY || process.env.AMAP_CITY || "");
}

function parsePoint(location) {
  const text = String(location || "").trim();
  if (!text || !text.includes(",")) {
    return null;
  }
  const [lngText, latText] = text.split(",");
  const lng = Number(lngText);
  const lat = Number(latText);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }
  return `${lng.toFixed(6)},${lat.toFixed(6)}`;
}

function samplePolyline(polyline, limit = 96) {
  const points = String(polyline || "")
    .split(";")
    .map((item) => parsePoint(item))
    .filter(Boolean);
  if (!points.length) {
    return "";
  }
  if (points.length <= limit) {
    return points.join(";");
  }
  const lastIndex = points.length - 1;
  const step = lastIndex / (limit - 1);
  const sampled = [];
  for (let i = 0; i < limit; i += 1) {
    const index = Math.round(i * step);
    const point = points[Math.min(lastIndex, index)];
    if (point && point !== sampled[sampled.length - 1]) {
      sampled.push(point);
    }
  }
  return sampled.join(";");
}

function routePolyline(path = {}) {
  const merged = Array.isArray(path.steps)
    ? path.steps
        .map((step) => String(step && step.polyline ? step.polyline : ""))
        .filter(Boolean)
        .join(";")
    : "";
  const raw = merged || String(path.polyline || "");
  return samplePolyline(raw);
}

function buildAmapRouteUrl({ from, to, origin, destination, mode = "car" }) {
  if (!origin || !destination) {
    return "";
  }
  const url = new URL("https://uri.amap.com/navigation");
  url.searchParams.set("from", `${origin},${sanitizePlaceName(from, "起点")}`);
  url.searchParams.set("to", `${destination},${sanitizePlaceName(to, "终点")}`);
  url.searchParams.set("mode", mode);
  url.searchParams.set("policy", "1");
  url.searchParams.set("src", "xhaus");
  url.searchParams.set("coordinate", "gaode");
  url.searchParams.set("callnative", "0");
  return url.toString();
}

function buildAmapPreviewUrl(key, { origin, destination, polyline, color = "0x467BAD" }) {
  if (!key || !origin || !destination || !polyline) {
    return "";
  }
  const url = new URL("https://restapi.amap.com/v3/staticmap");
  url.searchParams.set("key", key);
  url.searchParams.set("size", "420*220");
  url.searchParams.set("scale", "2");
  url.searchParams.set("traffic", "1");
  url.searchParams.set("markers", [
    `mid,0x2D9C6F,A:${origin}`,
    `mid,0xF26D63,B:${destination}`,
  ].join("|"));
  url.searchParams.set("paths", `6,${color},1,,${polyline}`);
  return url.toString();
}

function emptyRouteData(route = {}) {
  return {
    from: route.from || "",
    to: route.to || "",
    distance: "",
    eta: "",
    taxi_price: "",
    strategy: "",
    map_provider: "amap",
    amap_route_url: "",
    map_preview_url: "",
    origin_lnglat: "",
    destination_lnglat: "",
    route_polyline: "",
    primary_transport: "",
    transport_options: [],
    mode_errors: {},
    missing_fields: [],
    error_code: "",
  };
}

function errorNavigation(route, error, code = "amap_failed") {
  return {
    ok: false,
    provider: "amap",
    source: "error",
    updated_at: new Date().toISOString(),
    data: emptyRouteData(route),
    error_code: code,
    error: error || code,
  };
}

function missingRouteFields(route = {}) {
  const fields = [];
  if (!route.from) fields.push("from");
  if (!route.to) fields.push("to");
  return fields;
}

function missingRouteMessage(fields = []) {
  const missing = new Set(fields);
  if (missing.has("from") && missing.has("to")) {
    return "请补充起点和终点（例如：从 A 到 B）。";
  }
  if (missing.has("from")) {
    return "请补充起点（例如：从 A 到 B）。";
  }
  if (missing.has("to")) {
    return "请补充终点（例如：从 A 到 B）。";
  }
  return "";
}

function waitingNavigation(request = {}) {
  const route = parseRouteHint(request);
  const fields = missingRouteFields(route);
  const data = emptyRouteData(route);
  data.missing_fields = fields;
  data.error_code = "route_places_missing";
  data.source = "等待补充信息";
  return {
    ok: false,
    provider: "amap",
    source: "waiting_confirmation",
    updated_at: new Date().toISOString(),
    data,
    error_code: "route_places_missing",
    error: missingRouteMessage(fields),
  };
}

function firstText(value) {
  if (Array.isArray(value)) {
    return value.map(firstText).find(Boolean) || "";
  }
  return String(value || "").trim();
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function formatDistanceMeters(value) {
  const meters = numberValue(value);
  if (meters <= 0) {
    return "";
  }
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} 公里`;
  }
  return `${Math.round(meters)} 米`;
}

function formatDurationSeconds(value) {
  const seconds = numberValue(value);
  if (seconds <= 0) {
    return "";
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours}小时${rest}分钟` : `${hours}小时`;
  }
  return `${minutes} 分钟`;
}

function formatCost(value, fallback = "") {
  const text = String(value || "").trim();
  if (!text) {
    return fallback;
  }
  const number = Number(text);
  if (Number.isFinite(number)) {
    return `约 ${number % 1 === 0 ? number.toFixed(0) : number.toFixed(1)} 元`;
  }
  return text;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`amap_http_${response.status}`);
  }
  return response.json();
}

async function geocode(address, key, city = "") {
  const directPoint = parsePoint(address);
  if (directPoint) {
    return {
      point: directPoint,
      city: "",
      citycode: "",
      adcode: "",
      formatted_address: address,
    };
  }
  const url = new URL("https://restapi.amap.com/v3/geocode/geo");
  url.searchParams.set("key", key);
  url.searchParams.set("address", address);
  url.searchParams.set("output", "JSON");
  if (city) {
    url.searchParams.set("city", city);
  }
  const data = await fetchJson(url);
  if (data.status !== "1" || !data.geocodes || !data.geocodes[0]) {
    throw new Error(data.info || "amap_geocode_failed");
  }
  const geocodeResult = data.geocodes[0];
  const point = parsePoint(geocodeResult.location);
  if (!point) {
    throw new Error("amap_geocode_missing_point");
  }
  return {
    point,
    city: firstText(geocodeResult.city),
    citycode: firstText(geocodeResult.citycode),
    adcode: firstText(geocodeResult.adcode),
    formatted_address: firstText(geocodeResult.formatted_address) || address,
  };
}

function transitBuslines(segment = {}) {
  const bus = segment && typeof segment === "object" ? segment.bus || {} : {};
  return Array.isArray(bus.buslines) ? bus.buslines : [];
}

function transitLines(transit = {}) {
  const segments = Array.isArray(transit.segments) ? transit.segments : [];
  const lines = [];
  segments.forEach((segment) => {
    transitBuslines(segment).forEach((line) => {
      const name = firstText(line.name || line.busline_name);
      if (!name) {
        return;
      }
      const type = /地铁|轨道|subway|metro/i.test(name) ? "subway" : "bus";
      lines.push({
        name,
        type,
        departure_stop: firstText(line.departure_stop?.name || line.start_stop || ""),
        arrival_stop: firstText(line.arrival_stop?.name || line.end_stop || ""),
      });
    });
  });
  return lines.slice(0, 6);
}

function transitPolyline(transit = {}) {
  const segments = Array.isArray(transit.segments) ? transit.segments : [];
  const fragments = [];
  segments.forEach((segment) => {
    if (Array.isArray(segment.walking?.steps)) {
      segment.walking.steps.forEach((step) => {
        if (step?.polyline) {
          fragments.push(String(step.polyline));
        }
      });
    }
    transitBuslines(segment).forEach((line) => {
      if (line?.polyline) {
        fragments.push(String(line.polyline));
      }
    });
  });
  return samplePolyline(fragments.join(";"));
}

function lineSummary(lines) {
  const names = (Array.isArray(lines) ? lines : []).map((line) => firstText(line.name)).filter(Boolean);
  if (!names.length) {
    return "公交地铁";
  }
  return names.slice(0, 4).join(" → ");
}

function routeOption({
  id,
  type,
  label,
  from,
  to,
  origin,
  destination,
  distance,
  duration,
  price,
  strategy,
  polyline,
  mapPreviewUrl,
  routeUrl,
  lines = [],
  walkingDistance = "",
}) {
  return {
    id,
    type,
    label,
    transport: label,
    from,
    to,
    distance: formatDistanceMeters(distance),
    eta: formatDurationSeconds(duration),
    price,
    strategy,
    map_provider: "amap",
    amap_route_url: routeUrl,
    map_preview_url: mapPreviewUrl,
    origin_lnglat: origin,
    destination_lnglat: destination,
    route_polyline: polyline,
    lines,
    walking_distance: walkingDistance,
  };
}

async function fetchDrivingOption(key, route, originGeo, destinationGeo) {
  const origin = originGeo.point;
  const destination = destinationGeo.point;
  const url = new URL("https://restapi.amap.com/v3/direction/driving");
  url.searchParams.set("key", key);
  url.searchParams.set("origin", origin);
  url.searchParams.set("destination", destination);
  url.searchParams.set("output", "JSON");
  const data = await fetchJson(url);
  if (data.status !== "1" || !data.route?.paths?.[0]) {
    throw new Error(data.info || "amap_driving_route_failed");
  }
  const routePath = data.route.paths[0];
  const polyline = routePolyline(routePath);
  return routeOption({
    id: "taxi",
    type: "taxi",
    label: "打车",
    from: route.from,
    to: route.to,
    origin,
    destination,
    distance: routePath.distance,
    duration: routePath.duration,
    price: formatCost(data.route.taxi_cost, "待确认"),
    strategy: routePath.strategy || "高德驾车",
    polyline,
    mapPreviewUrl: buildAmapPreviewUrl(key, {
      origin,
      destination,
      polyline,
      color: "0x467BAD",
    }),
    routeUrl: buildAmapRouteUrl({
      from: route.from,
      to: route.to,
      origin,
      destination,
      mode: "car",
    }),
  });
}

async function fetchTransitOption(key, route, originGeo, destinationGeo) {
  const origin = originGeo.point;
  const destination = destinationGeo.point;
  const city = originGeo.citycode || originGeo.city || originGeo.adcode || route.city;
  const cityd = destinationGeo.citycode || destinationGeo.city || destinationGeo.adcode || route.city;
  if (!city) {
    throw new Error("amap_transit_city_missing");
  }
  const url = new URL("https://restapi.amap.com/v3/direction/transit/integrated");
  url.searchParams.set("key", key);
  url.searchParams.set("origin", origin);
  url.searchParams.set("destination", destination);
  url.searchParams.set("city", city);
  if (cityd && cityd !== city) {
    url.searchParams.set("cityd", cityd);
  }
  url.searchParams.set("strategy", "0");
  url.searchParams.set("extensions", "all");
  url.searchParams.set("output", "JSON");
  const data = await fetchJson(url);
  const transit = data.route?.transits?.[0];
  if (data.status !== "1" || !transit) {
    throw new Error(data.info || "amap_transit_route_failed");
  }
  const lines = transitLines(transit);
  const polyline = transitPolyline(transit);
  return routeOption({
    id: "transit",
    type: "transit",
    label: "公交地铁",
    from: route.from,
    to: route.to,
    origin,
    destination,
    distance: transit.distance || data.route.distance,
    duration: transit.duration,
    price: formatCost(transit.cost, "以高德为准"),
    strategy: lineSummary(lines),
    polyline,
    mapPreviewUrl: buildAmapPreviewUrl(key, {
      origin,
      destination,
      polyline,
      color: "0x19A974",
    }),
    routeUrl: buildAmapRouteUrl({
      from: route.from,
      to: route.to,
      origin,
      destination,
      mode: "bus",
    }),
    lines,
    walkingDistance: formatDistanceMeters(transit.walking_distance),
  });
}

async function liveNavigation(request = {}) {
  const route = parseRouteHint(request);
  route.city = inferRouteCity(request, route);
  if (!route.from || !route.to) {
    return waitingNavigation(route);
  }
  const key = process.env.AMAP_API_KEY || process.env.FUSION_AMAP_API_KEY || "";
  if (!key) {
    return errorNavigation(route, "缺少高德 API Key（AMAP_API_KEY/FUSION_AMAP_API_KEY）。", "amap_api_key_missing");
  }
  try {
    const [originGeo, destinationGeo] = await Promise.all([
      geocode(route.from, key, route.city),
      geocode(route.to, key, route.city),
    ]);
    const settled = await Promise.allSettled([
      fetchTransitOption(key, route, originGeo, destinationGeo),
      fetchDrivingOption(key, route, originGeo, destinationGeo),
    ]);
    const transportOptions = [];
    const modeErrors = {};
    settled.forEach((item, index) => {
      const mode = index === 0 ? "transit" : "taxi";
      if (item.status === "fulfilled" && item.value) {
        transportOptions.push(item.value);
      } else {
        modeErrors[mode] = item.reason && item.reason.message ? item.reason.message : "amap_mode_failed";
      }
    });
    if (!transportOptions.length) {
      throw new Error(Object.values(modeErrors).filter(Boolean).join("; ") || "amap_route_failed");
    }
    const taxiOption = transportOptions.find((item) => item.type === "taxi");
    const primaryOption = taxiOption || transportOptions[0];
    return {
      ok: true,
      provider: "amap",
      source: "live",
      updated_at: new Date().toISOString(),
      data: {
        from: route.from,
        to: route.to,
        distance: primaryOption.distance,
        eta: primaryOption.eta,
        taxi_price: taxiOption?.price || "",
        strategy: primaryOption.strategy,
        map_provider: "amap",
        amap_route_url: primaryOption.amap_route_url,
        map_preview_url: primaryOption.map_preview_url,
        origin_lnglat: originGeo.point,
        destination_lnglat: destinationGeo.point,
        route_polyline: primaryOption.route_polyline,
        primary_transport: primaryOption.label,
        transport_options: transportOptions,
        mode_errors: modeErrors,
      },
      error: null,
    };
  } catch (err) {
    return errorNavigation(
      route,
      err && err.message ? err.message : "amap_request_failed",
      "amap_request_failed",
    );
  }
}

module.exports = {
  fetchNavigation: liveNavigation,
  inferRouteCity,
  missingRouteFields,
  parseRouteHint,
  waitingNavigation,
};
