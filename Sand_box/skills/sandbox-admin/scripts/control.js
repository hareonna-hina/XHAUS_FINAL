#!/usr/bin/env node
/**
 * 沙盒控场脚本。仅用于 demo/test，不属于普通用户生活能力。
 */

const { post, checkHealth } = require('../../_shared/sandbox-client');
const { parseFlags, ok, run } = require('../../_shared/skill-runner');

function pickBody(flags) {
  return {
    kind: flags.kind,
    restaurant_id: flags.restaurantId,
    venue_id: flags.venueId,
    queue_code: flags.queueCode,
    seats: flags.seats,
    waiting: flags.waiting,
    minutes: flags.minutes,
    reason: flags.reason,
  };
}

async function reset(flags) {
  const seed = flags.seed == null ? 42 : flags.seed;
  const raw = await post('/admin/reset', { seed, randomize: flags.randomize });
  return ok('sandbox_admin_reset', `沙箱世界已重置（seed=${seed}），当前世界时间 ${raw.sim_now || ''}`, raw);
}

async function inject(flags) {
  if (!flags.kind) {
    return { success: false, action: 'sandbox_admin_inject', summary: '缺少 --kind', error: '缺少 --kind' };
  }
  const raw = await post('/admin/inject', pickBody(flags));
  if (raw.success === false) return { success: false, action: 'sandbox_admin_inject', summary: raw.error, ...raw };
  return ok('sandbox_admin_inject', raw.message || `已注入剧情 ${flags.kind}`, raw);
}

async function advanceTime(flags) {
  const minutes = flags.minutes || 8;
  const raw = await post('/admin/time/advance', {
    minutes,
    reason: flags.reason || 'sandbox-admin-script',
    step_minutes: flags.stepMinutes,
  });
  const eventLines = (raw.events || []).slice(0, 5).map((event) => `- ${event.message}`).join('\n');
  const summary = `沙箱时间已推进 ${raw.advanced_minutes} 分钟，产生 ${raw.event_count} 个事件。`
    + (eventLines ? `\n${eventLines}` : '');
  return ok('sandbox_admin_advance_time', summary, raw);
}

async function main() {
  const action = process.argv[2] || 'help';
  const flags = parseFlags(process.argv.slice(3), {
    seed: 'number',
    randomize: 'boolean',
    kind: 'string',
    restaurantId: 'string',
    venueId: 'string',
    queueCode: 'string',
    seats: 'number',
    waiting: 'number',
    minutes: 'number',
    stepMinutes: 'number',
    reason: 'string',
  });

  if (flags.help || action === 'help') {
    console.log('用法: node control.js <reset|inject|advance-time> [选项]');
    return;
  }

  await checkHealth();
  switch (action) {
    case 'reset': return reset(flags);
    case 'inject': return inject(flags);
    case 'advance-time': return advanceTime(flags);
    default:
      return { success: false, action: 'sandbox_admin', summary: `未知操作: ${action}`, error: `未知操作: ${action}` };
  }
}

if (require.main === module) {
  run(main);
}

module.exports = { reset, inject, advanceTime };
