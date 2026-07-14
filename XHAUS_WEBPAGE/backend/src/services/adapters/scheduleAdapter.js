const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY_INDEX = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

const DATE_TOKEN_SOURCE = [
  "\\d{4}年\\d{1,2}月\\d{1,2}[日号]?",
  "\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}",
  "\\d{1,2}月\\d{1,2}[日号]",
  "(?:下周|本周|这周)?(?:周|星期)[一二三四五六日天]",
  "现在|当前|马上|今天|今晚|明天|明晚|后天|后晚",
].join("|");

function dateTokenRegex(flags = "") {
  return new RegExp(`(?:${DATE_TOKEN_SOURCE})`, flags);
}

function startOfUtcDay(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) {
    return startOfUtcDay(new Date());
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function validUtcDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function weekdayOffset(token, today) {
  const match = String(token || "").match(/^(下周|本周|这周)?(?:周|星期)([一二三四五六日天])$/);
  if (!match) {
    return null;
  }
  const modifier = match[1] || "";
  const target = WEEKDAY_INDEX[match[2]];
  const current = today.getUTCDay();
  const targetMondayIndex = target === 0 ? 6 : target - 1;
  const currentMondayIndex = current === 0 ? 6 : current - 1;
  let offset;
  if (modifier === "下周") {
    offset = 7 - currentMondayIndex + targetMondayIndex;
  } else {
    offset = targetMondayIndex - currentMondayIndex;
    if (offset < 0 || (!modifier && offset === 0)) {
      offset += 7;
    }
  }
  return { offset, label: token };
}

function dateDescriptor(token, today) {
  const value = String(token || "").trim();
  const relativeDates = {
    现在: { offset: 0, label: "今天" },
    当前: { offset: 0, label: "今天" },
    马上: { offset: 0, label: "今天" },
    今天: { offset: 0, label: "今天" },
    今晚: { offset: 0, label: "今天" },
    明天: { offset: 1, label: "明天" },
    明晚: { offset: 1, label: "明天" },
    后天: { offset: 2, label: "后天" },
    后晚: { offset: 2, label: "后天" },
  };
  if (relativeDates[value]) {
    const relative = relativeDates[value];
    return {
      date: addDays(today, relative.offset),
      label: relative.label,
    };
  }

  const weekday = weekdayOffset(value, today);
  if (weekday) {
    return {
      date: addDays(today, weekday.offset),
      label: weekday.label,
    };
  }

  let match = value.match(/^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?$/);
  if (!match) {
    match = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  }
  if (match) {
    const date = validUtcDate(Number(match[1]), Number(match[2]), Number(match[3]));
    return date ? { date, label: value } : null;
  }

  match = value.match(/^(\d{1,2})月(\d{1,2})[日号]$/);
  if (match) {
    let year = today.getUTCFullYear();
    let date = validUtcDate(year, Number(match[1]), Number(match[2]));
    if (date && date.getTime() < today.getTime()) {
      year += 1;
      date = validUtcDate(year, Number(match[1]), Number(match[2]));
    }
    return date ? { date, label: value } : null;
  }

  return null;
}

function parseScheduleTime(request = {}) {
  const text = String(request.text || request.message || "");
  const numericMatch = text.match(/(上午|中午|下午|晚上|今晚|早上)?[^，。,.;；\n]*(\d{1,2})\s*[点:：]\s*(\d{0,2})?/);
  if (numericMatch) {
    return numericMatch[0].trim();
  }
  const chineseMatch = text.match(/(上午|中午|下午|晚上|今晚|早上)?[^，。,.;；\n]*([一二三四五六七八九十两]{1,3})\s*点(?:半|[一二三四五六]十?分?)?/);
  if (chineseMatch) {
    return chineseMatch[0].trim();
  }
  return String(request.time || "").trim();
}

function messageText(message) {
  if (!message) return "";
  if (typeof message === "string") return message.trim();
  return String(message.content || message.text || message.message || "").trim();
}

function uniqueTexts(items) {
  return Array.from(new Set(items.map((item) => String(item || "").trim()).filter(Boolean)));
}

function artifactRequestTexts(artifact) {
  const nodes = Array.isArray(artifact?.nodes) ? artifact.nodes : [];
  const overview = nodes.find((node) => node && (node.id === "overview" || node.type === "overview"));
  const data = overview?.data && typeof overview.data === "object" ? overview.data : {};
  return [data.request, data.decision, data.latest_instruction].map(messageText).filter(Boolean);
}

function scheduleSourceTexts(request = {}) {
  const current = String(request.text || request.message || request.title || "").trim();
  const history = (Array.isArray(request.history) ? request.history : []).slice(-8);
  const userMessages = history.filter((message) => !message?.role || message.role === "user");
  const contextualMessages = (userMessages.length ? userMessages : history).map(messageText);
  const candidates = uniqueTexts([
    ...artifactRequestTexts(request.existingArtifact),
    ...contextualMessages,
    current,
  ]);
  const dated = candidates.filter((text) => dateTokenRegex().test(text));
  return dated.length ? dated : [current || candidates[candidates.length - 1] || "待安排事项"];
}

function cleanAgendaText(value, fallback = "待安排事项") {
  let text = String(value || "")
    .replace(/^[\s：:，,。.;；、-]+/, "")
    .replace(/[\s，,。.;；、]+$/, "")
    .trim();
  text = text
    .replace(/把(.+?)(?:放|加|添加|安排|写)(?:进|入|到)?(?:我的)?日程(?:里|中)?/g, "$1")
    .replace(/(?:，|,)?(?:请|麻烦|帮我)?(?:把它|把这个|将它|将这个)?(?:放|加|添加|安排|写)(?:进|入|到)?(?:我的)?日程(?:里|中)?/g, "")
    .replace(/[，,](?:同时|然后|接着|再)?我?$/, "")
    .replace(/[，,](?:再)?(?:请|麻烦|帮我)(?:预约|安排)?一下$/, "")
    .replace(/[\s，,。.;；、]+$/, "")
    .trim();
  return text || fallback;
}

function genericAgendaSummary(summary) {
  const normalized = String(summary || "")
    .replace(/[\s，,。.;；、：:]/g, "")
    .replace(/^(?:这个|那个|我的)/, "")
    .replace(/[呢吗呀啊]$/, "");
  return /^(?:今天|明天|后天)?的?(?:计划|行程|日程|安排|事项|任务)$/.test(normalized);
}

function removeGenericDuplicateEntries(entries) {
  const hasSpecificByDate = new Map();
  entries.forEach((entry) => {
    if (!genericAgendaSummary(entry.summary)) {
      hasSpecificByDate.set(entry.date, true);
    }
  });
  return entries.filter((entry) => !genericAgendaSummary(entry.summary) || !hasSpecificByDate.get(entry.date));
}

function extractAgendaEntries(text, today) {
  const value = String(text || "").trim();
  const markers = Array.from(value.matchAll(dateTokenRegex("g")));
  if (!markers.length) {
    const summary = cleanAgendaText(value);
    return [{
      date: formatDate(today),
      label: "今天",
      time: parseScheduleTime({ text: value }) || "今天",
      summary,
      explicitDate: false,
    }];
  }

  const entries = [];
  const pendingRangeDates = [];
  markers.forEach((marker, index) => {
    const descriptor = dateDescriptor(marker[0], today);
    if (!descriptor) return;
    const end = index + 1 < markers.length ? markers[index + 1].index : value.length;
    const rawAgenda = value.slice(marker.index + marker[0].length, end);
    if (/^[\s：:，,。.;；、-]*(?:到|至|—|–|-|~|～)[\s：:，,。.;；、-]*$/.test(rawAgenda)) {
      pendingRangeDates.push({ date: formatDate(descriptor.date), label: descriptor.label });
      return;
    }
    const rawSummary = cleanAgendaText(rawAgenda, cleanAgendaText(value));
    const summary = genericAgendaSummary(rawSummary) ? `${descriptor.label}计划` : rawSummary;
    const entry = {
      date: formatDate(descriptor.date),
      label: descriptor.label,
      time: parseScheduleTime({ text: rawAgenda }) || descriptor.label,
      summary,
      explicitDate: true,
    };
    pendingRangeDates.splice(0).forEach((rangeDate) => {
      entries.push(Object.assign({}, entry, rangeDate));
    });
    entries.push(entry);
  });
  return entries.length ? entries : [{
    date: formatDate(today),
    label: "今天",
    time: parseScheduleTime({ text: value }) || "今天",
    summary: cleanAgendaText(value),
    explicitDate: false,
  }];
}

function calendarDaysForEntries(entries, today) {
  const todayDate = formatDate(today);
  const grouped = new Map();
  entries.forEach((entry) => {
    if (!grouped.has(entry.date)) {
      grouped.set(entry.date, {
        date: entry.date,
        label: entry.label,
        is_today: entry.date === todayDate,
        is_plan_day: true,
        items: [],
      });
    }
    const day = grouped.get(entry.date);
    if (entry.summary && !day.items.includes(entry.summary)) {
      day.items.push(entry.summary);
    }
  });
  const planDays = Array.from(grouped.values()).sort((left, right) => left.date.localeCompare(right.date));
  if (!grouped.has(todayDate)) {
    planDays.unshift({
      date: todayDate,
      label: "今天",
      is_today: true,
      is_plan_day: false,
      items: [],
    });
  }
  return planDays;
}

async function fetchSchedule(request = {}) {
  const today = startOfUtcDay(request.now);
  const todayDate = formatDate(today);
  const sourceTexts = scheduleSourceTexts(request);
  const entries = removeGenericDuplicateEntries(
    sourceTexts.flatMap((sourceText) => extractAgendaEntries(sourceText, today)),
  );
  const calendarDays = calendarDaysForEntries(entries, today);
  const firstEntry = entries.slice().sort((left, right) => left.date.localeCompare(right.date))[0];
  const planDayCount = new Set(entries.map((entry) => entry.date)).size;

  return {
    ok: true,
    provider: "local-schedule",
    source: "local_calendar",
    updated_at: new Date().toISOString(),
    has_explicit_date: entries.some((entry) => entry.explicitDate),
    data: {
      time: firstEntry.time,
      today_date: todayDate,
      target_date: firstEntry.date,
      target_label: firstEntry.label,
      event_summary: firstEntry.summary,
      agenda_items: entries.map(({ explicitDate, ...entry }) => entry),
      calendar_days: calendarDays,
      calendar_status: `已从对话生成 ${planDayCount} 天日历预览`,
    },
    error: null,
  };
}

module.exports = {
  fetchSchedule,
};
