#!/usr/bin/env node
/**
 * 点单 + 两阶段支付 — /orders/*
 * 用法:
 *   node food-order.js menu --restaurant-id r004
 *   node food-order.js draft --restaurant-id r004 --item r004-sig-0 --qty 1 [--item ...]
 *   node food-order.js confirm --order-id ord-xxx
 *   node food-order.js pay --order-id ord-xxx [--method wechat|alipay]
 *   node food-order.js status --order-id ord-xxx
 *   node food-order.js cancel --order-id ord-xxx
 *   node food-order.js complete --order-id ord-xxx
 */

const { get, post, checkHealth } = require('../../_shared/sandbox-client');
const { parseFlags, ok, run } = require('../../_shared/skill-runner');
const {
  summarizeOrderMenu,
  summarizeOrderDraft,
  summarizeOrderConfirm,
  summarizeOrderPay,
  summarizeOrderStatus,
} = require('../../_shared/summaries');

function parseItems(argv) {
  const lines = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--item' && argv[i + 1]) {
      const item_id = argv[i + 1];
      let quantity = 1;
      if (argv[i + 2] === '--qty' && argv[i + 3]) {
        quantity = Number(argv[i + 3]);
        i += 2;
      }
      lines.push({ item_id, quantity });
      i += 1;
    }
  }
  return lines;
}

function parseArgs(argv) {
  const action = argv[0] || 'menu';
  const rest = [];
  const itemArgv = [];
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--item') {
      itemArgv.push(...argv.slice(i));
      break;
    }
    rest.push(argv[i]);
  }
  const flags = parseFlags(rest, {
    restaurantId: 'string',
    orderId: 'string',
    people: 'number',
    name: 'string',
    user: 'string',
    method: 'string',
    queueCode: 'string',
    note: 'string',
    scenario: 'string',
    idempotencyKey: 'string',
  });
  flags.lines = parseItems(itemArgv.length ? itemArgv : rest);
  return { action, flags };
}

async function menu(flags) {
  if (!flags.restaurantId) {
    return { success: false, summary: '缺少 --restaurant-id', error: '缺少 --restaurant-id' };
  }
  const raw = await get('/orders/menu', { restaurant_id: flags.restaurantId });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_menu', summarizeOrderMenu(raw), raw);
}

async function draft(flags) {
  if (!flags.restaurantId) {
    return { success: false, summary: '缺少 --restaurant-id', error: '缺少 --restaurant-id' };
  }
  if (!flags.lines.length) {
    return { success: false, summary: '请至少指定 --item <id> [--qty N]', error: '缺少菜品' };
  }
  const raw = await post('/orders/draft', {
    restaurant_id: flags.restaurantId,
    lines: flags.lines,
    user_id: flags.user || process.env.SANDBOX_USER_ID || 'default',
    customer_name: flags.name || '顾客',
    people: flags.people || 2,
    note: flags.note || '',
    queue_code: flags.queueCode,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_draft', summarizeOrderDraft(raw), raw);
}

async function confirm(flags) {
  if (!flags.orderId) {
    return { success: false, summary: '缺少 --order-id', error: '缺少 --order-id' };
  }
  const raw = await post('/orders/confirm', {
    order_id: flags.orderId,
    user_id: flags.user || process.env.SANDBOX_USER_ID,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_confirm', summarizeOrderConfirm(raw), raw);
}

async function pay(flags) {
  if (!flags.orderId) {
    return { success: false, summary: '缺少 --order-id', error: '缺少 --order-id' };
  }
  const raw = await post('/orders/pay', {
    order_id: flags.orderId,
    payment_method: flags.method || 'wechat',
    user_id: flags.user || process.env.SANDBOX_USER_ID,
    idempotency_key: flags.idempotencyKey,
    scenario: flags.scenario,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_pay', summarizeOrderPay(raw), raw);
}

async function status(flags) {
  if (!flags.orderId) {
    return { success: false, summary: '缺少 --order-id', error: '缺少 --order-id' };
  }
  const raw = await get(`/orders/${flags.orderId}`, {
    user_id: flags.user || process.env.SANDBOX_USER_ID,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_status', summarizeOrderStatus(raw), raw);
}

async function cancel(flags) {
  if (!flags.orderId) {
    return { success: false, summary: '缺少 --order-id', error: '缺少 --order-id' };
  }
  const raw = await post('/orders/cancel', {
    order_id: flags.orderId,
    user_id: flags.user || process.env.SANDBOX_USER_ID,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_cancel', raw.message || '订单已取消', raw);
}

async function complete(flags) {
  if (!flags.orderId) {
    return { success: false, summary: '缺少 --order-id', error: '缺少 --order-id' };
  }
  const raw = await post('/orders/complete', {
    order_id: flags.orderId,
    user_id: flags.user || process.env.SANDBOX_USER_ID,
  });
  if (raw.success === false) return { success: false, summary: raw.error, ...raw };
  return ok('order_complete', raw.message || '订单已完成', raw);
}

async function main() {
  const { action, flags } = parseArgs(process.argv.slice(2));
  if (flags.help) {
    console.log('用法: node food-order.js <menu|draft|confirm|pay|status|cancel|complete> [选项]');
    return;
  }
  await checkHealth();
  switch (action) {
    case 'menu': return menu(flags);
    case 'draft': return draft(flags);
    case 'confirm': return confirm(flags);
    case 'pay': return pay(flags);
    case 'status': return status(flags);
    case 'cancel': return cancel(flags);
    case 'complete': return complete(flags);
    default:
      return { success: false, summary: `未知操作: ${action}`, error: `未知操作: ${action}` };
  }
}

if (require.main === module) {
  run(main);
}

module.exports = { menu, draft, confirm, pay, status, cancel, complete, parseArgs };
