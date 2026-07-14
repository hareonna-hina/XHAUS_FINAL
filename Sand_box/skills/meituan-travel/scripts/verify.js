#!/usr/bin/env node
const { search } = require('./travel-query');

async function main() {
  console.log('[meituan-travel] 验证 travel-query.js ...');
  const res = await search({ city: '北京', query: '周末武汉火车票' });
  if (!res.success || !res.summary) throw new Error('travel search 失败');
  console.log('✅ meituan-travel OK');
  console.log('   summary:', res.summary.split('\n')[0].slice(0, 80));
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
