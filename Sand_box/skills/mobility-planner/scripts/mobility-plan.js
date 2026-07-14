#!/usr/bin/env node
/**
 * 出行方案 — GET /mobility/plan 或 GET /mobility/areas
 * 用法:
 *   node mobility-plan.js --from 望京 --to 三里屯 [--time 19:00] [--mode all]
 *   node mobility-plan.js route --from 望京 --to r004 [--mode driving]
 *   node mobility-plan.js nav-start --from 望京 --to 三里屯 [--mode driving]
 *   node mobility-plan.js nav-status --nav-id nav-xxxx
 *   node mobility-plan.js areas
 */

const { get, post, checkHealth } = require('../../_shared/sandbox-client');
const { parseFlags, ok, run } = require('../../_shared/skill-runner');
const { summarizeMobility } = require('../../_shared/summaries');

async function plan(flags) {
  if (!flags.from || !flags.to) {
    return { success: false, summary: '需要 --from 和 --to', error: '缺少 --from / --to' };
  }
  await checkHealth();
  const raw = await get('/mobility/plan', {
    from: flags.from,
    to: flags.to,
    time: flags.time,
    mode: flags.mode || 'all',
  });
  if (raw.success === false) {
    return { success: false, summary: raw.error || '出行规划失败', ...raw };
  }
  return ok('mobility_plan', summarizeMobility(raw), raw);
}

async function areas() {
  await checkHealth();
  const raw = await get('/mobility/areas');
  const names = Object.keys(raw.areas || {}).join('、');
  return ok('mobility_areas', `沙箱支持 ${Object.keys(raw.areas || {}).length} 个区域：${names}`, raw);
}

async function route(flags) {
  if (!flags.from || !flags.to) {
    return { success: false, summary: '需要 --from 和 --to', error: '缺少 --from / --to' };
  }
  await checkHealth();
  const raw = await get('/mobility/route', {
    from: flags.from,
    to: flags.to,
    time: flags.time,
    mode: flags.mode || 'driving',
    city: flags.city,
  });
  if (raw.success === false) {
    return { success: false, summary: raw.error || '路线规划失败', ...raw };
  }
  const source = raw.source === 'amap' ? '高德真实路线' : '沙箱降级路线';
  const routeSummary = raw.route
    ? `${raw.route.duration || '未知时长'}，${raw.route.distance || '未知距离'}`
    : summarizeMobility(raw.fallback || raw);
  return ok('mobility_route', `${source}：${routeSummary}`, raw);
}

async function navStart(flags) {
  if (!flags.from || !flags.to) {
    return { success: false, summary: '需要 --from 和 --to', error: '缺少 --from / --to' };
  }
  await checkHealth();
  const raw = await post('/mobility/nav/start', {
    from: flags.from,
    to: flags.to,
    mode: flags.mode || 'driving',
    user_id: flags.user || process.env.SANDBOX_USER_ID || 'default',
    city: flags.city,
  });
  if (raw.success === false) {
    return { success: false, summary: raw.error || '导航启动失败', ...raw };
  }
  const session = raw.session || {};
  const summary = raw.message
    || `已开始导航至「${session.to}」，预计 ${session.remaining_minutes ?? session.total_minutes} 分钟到达`;
  return ok('nav_start', summary, raw);
}

async function navStatus(flags) {
  if (!flags.navId) {
    return { success: false, summary: '需要 --nav-id', error: '缺少 --nav-id' };
  }
  await checkHealth();
  const raw = await get(`/mobility/nav/${flags.navId}`, {
    user_id: flags.user || process.env.SANDBOX_USER_ID,
  });
  if (raw.success === false) {
    return { success: false, summary: raw.error || '查询导航失败', ...raw };
  }
  const s = raw.session || {};
  const summary = `导航 ${s.status}：距「${s.to}」约 ${s.remaining_minutes} 分钟（进度 ${Math.round((s.progress || 0) * 100)}%）`;
  return ok('nav_status', summary, raw);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'areas') return areas();
  if (argv[0] === 'route') {
    const flags = parseFlags(argv.slice(1), { from: 'string', to: 'string', time: 'string', mode: 'string', city: 'string' });
    return route(flags);
  }
  if (argv[0] === 'nav-start') {
    const flags = parseFlags(argv.slice(1), {
      from: 'string', to: 'string', mode: 'string', city: 'string', user: 'string',
    });
    return navStart(flags);
  }
  if (argv[0] === 'nav-status') {
    const flags = parseFlags(argv.slice(1), { navId: 'string', user: 'string' });
    return navStatus(flags);
  }

  const flags = parseFlags(argv, { from: 'string', to: 'string', time: 'string', mode: 'string', city: 'string' });
  if (flags.help) {
    console.log('用法: node mobility-plan.js --from 望京 --to 三里屯 [--time 19:00] [--mode all|subway|taxi|walk]');
    console.log('      node mobility-plan.js route --from 望京 --to r004 [--mode driving|walking|transit|bicycling]');
    console.log('      node mobility-plan.js areas');
    return;
  }
  return plan(flags);
}

if (require.main === module) {
  run(main);
}

module.exports = { plan, areas, route, navStart, navStatus };
