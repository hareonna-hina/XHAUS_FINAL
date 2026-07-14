#!/usr/bin/env node
const { get } = require('../../_shared/sandbox-client');
const { menu, draft, confirm, pay, status } = require('./food-order');

async function pickRestaurantId() {
  const list = await get('/restaurants', { area: '望京', limit: 1 });
  const rid = list.restaurants?.[0]?.id;
  if (!rid) throw new Error('无可用餐厅');
  return rid;
}

async function main() {
  console.log('[food-order] 验证 menu → draft → confirm → pay → status ...');
  const restaurantId = await pickRestaurantId();
  const m = await menu({ restaurantId });
  if (!m.success || !m.menu?.length) throw new Error('menu 失败');

  const sig = m.menu.find((item) => item.is_signature) || m.menu[0];
  const d = await draft({
    restaurantId,
    lines: [{ item_id: sig.id, quantity: 1 }],
    people: 2,
    name: '验证',
    user: 'verify-user',
  });
  if (!d.success || !d.order_id) throw new Error(`draft 失败: ${d.summary || d.error}`);

  const c = await confirm({ orderId: d.order_id, user: 'verify-user' });
  if (!c.success || !c.can_pay) throw new Error('confirm 失败');

  const p = await pay({ orderId: d.order_id, method: 'wechat', user: 'verify-user' });
  if (!p.success) throw new Error(`pay 失败: ${p.summary || p.error}`);

  const s = await status({ orderId: d.order_id, user: 'verify-user' });
  if (!s.success) throw new Error('status 失败');

  console.log('✅ food-order OK');
  console.log('   restaurant:', restaurantId);
  console.log('   menu:', m.summary.split('\n')[0]);
  console.log('   pay:', p.summary);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
