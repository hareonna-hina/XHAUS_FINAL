#!/usr/bin/env node
/**
 * 沙盒酒旅查询 — GET /travel/search（演示数据，替代 mttravel CLI）
 * 用法: node travel-query.js --city 北京 --query "周末武汉火车票"
 */
const { get, checkHealth } = require('../../_shared/sandbox-client');
const { parseFlags, ok, run } = require('../../_shared/skill-runner');

async function search(flags) {
  const query = flags.query || flags.q;
  if (!query) {
    return { success: false, summary: '需要 --query', error: '缺少 --query' };
  }
  await checkHealth();
  const raw = await get('/travel/search', {
    query,
    city: flags.city || '北京',
    user_id: flags.user || process.env.SANDBOX_USER_ID || 'default',
  });
  if (!raw.success) {
    return { success: false, summary: raw.message || '酒旅查询失败', ...raw };
  }
  const hotels = (raw.hotels || []).map((h) => `${h.name} ${h.price} ⭐${h.rating}`).join('；');
  const trains = (raw.trains || []).map((t) => `${t.train} ${t.depart}-${t.arrive} ${t.price}`).join('；');
  const summary = [
    raw.message,
    hotels ? `酒店：${hotels}` : '',
    trains ? `车次：${trains}` : '',
  ].filter(Boolean).join('\n');
  return ok('travel_search', summary, raw);
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), {
    query: 'string', q: 'string', city: 'string', user: 'string',
  });
  if (flags.help) {
    console.log('用法: node travel-query.js --city 北京 --query "周末武汉火车票"');
    return;
  }
  return search(flags);
}

if (require.main === module) {
  run(main);
}

module.exports = { search };
