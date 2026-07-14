#!/usr/bin/env node
/**
 * 端到端用户体验演示（覆盖 POI / 导航 / 点单 / 上下文）
 * 用法: node demo/e2e-story.js [--no-reset]
 */

const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SKILLS = path.join(ROOT, 'skills');
const { get, post } = require(path.join(SKILLS, '_shared/sandbox-client'));

const C = {
  title: (s) => `\x1b[1;36m${s}\x1b[0m`,
  user: (s) => `\x1b[33m👤 用户：${s}\x1b[0m`,
  agent: (s) => `\x1b[32m🤖 管家：${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
};

function runScript(rel, args = []) {
  const script = path.join(SKILLS, rel);
  const out = execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf-8',
    env: { ...process.env, SANDBOX_URL: process.env.SANDBOX_URL || 'http://127.0.0.1:8787' },
  });
  return JSON.parse(out);
}

function section(n, title) {
  console.log('\n' + C.title(`━━━ 故事 ${n}：${title} ━━━`));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function prepareWorld(reset) {
  if (reset) {
    await post('/admin/reset', { seed: 42, randomize: true, import_poi: false });
    await post('/admin/clock', { time_scale: 30 });
  }
  try {
    execFileSync(process.execPath, [
      path.join(SKILLS, 'sandbox-heartbeat/scripts/poll-events.js'), '--reset',
    ], { encoding: 'utf-8', env: process.env });
  } catch { /* ignore */ }
}

async function storySearchJapanese() {
  section(1, '搜附近日料');
  console.log(C.user('望京附近有什么日料？两个人，预算 300。'));
  console.log(C.dim('  → exec: search-restaurants.js'));

  const res = runScript('food-guide/scripts/search-restaurants.js', [
    '--area', '望京', '--cuisine', '日料', '--people', '2', '--budget', '300', '--sort', 'wait',
  ]);
  if (!res.success) throw new Error(res.error || '搜索失败');
  console.log(C.agent(res.summary));

  const pick = res.restaurants?.find((r) => !r.isFull) || res.restaurants?.[0];
  if (!pick) throw new Error('无推荐餐厅');
  console.log(C.dim(`  （restaurant_id=${pick.id}）`));
  return pick;
}

async function storyQueue(restaurant) {
  section(2, '取号排队 → 上下文写入');
  console.log(C.user(`帮我在「${restaurant.name}」排个号，2 个人。`));

  const take = runScript('food-guide/scripts/queue-number.js', [
    'take', '--restaurant-id', restaurant.id, '--people', '2', '--name', '演示用户',
  ]);
  if (!take.success) throw new Error(take.error || '取号失败');

  const code = take.queue_code || take.ticket?.queueCode;
  console.log(C.agent(take.summary));

  const ctx = await get('/context/active');
  const dining = ctx.context?.dining;
  if (!dining?.queue_code) throw new Error('取号后 context.dining 未写入');
  console.log(C.dim(`  （context.dining.queue_code=${dining.queue_code}）`));

  await post('/admin/inject', { kind: 'queue_threshold', queue_code: code });
  await sleep(400);
  await post('/admin/inject', { kind: 'queue_called', queue_code: code });

  const hb = runScript('sandbox-heartbeat/scripts/poll-events.js');
  const reminders = hb.reminders || hb.data?.reminders || [];
  const called = reminders.find((r) => r.type === 'queue.called');
  if (called) console.log(C.agent(`【主动提醒】${called.text}`));

  const st = runScript('food-guide/scripts/queue-number.js', ['status', '--queue-code', code]);
  console.log(C.agent(st.summary));
  return code;
}

async function storyWeatherMobility(restaurant) {
  section(3, '下雨联动 · 出行比价');
  console.log(C.user('下雨了，去三里屯怎么走？有什么室内活动？'));

  await post('/admin/inject', { kind: 'rain' });
  await sleep(600);

  const hb = runScript('sandbox-heartbeat/scripts/poll-events.js');
  for (const r of hb.reminders || hb.data?.reminders || []) {
    if (['weather.changed', 'mobility.surge', 'venue.closed'].includes(r.type)) {
      console.log(C.agent(`【主动提醒】${r.text}`));
    }
  }

  const wx = runScript('weather/scripts/weather-query.js', ['--area', restaurant.area || '望京']);
  console.log(C.agent(wx.summary));

  const plan = runScript('mobility-planner/scripts/mobility-plan.js', [
    '--from', restaurant.area || '望京', '--to', '三里屯',
  ]);
  console.log(C.agent(plan.summary));

  const ent = runScript('entertainment-scout/scripts/entertainment-query.js', [
    '--area', '三里屯', '--type', 'movie', '--time', '21:00',
  ]);
  console.log(C.agent(ent.summary));

  const ctx = await get('/context/active');
  if (!ctx.context?.mobility?.to) throw new Error('plan 后 context.mobility 未写入');
  console.log(C.dim(`  （context.mobility.to=${ctx.context.mobility.to}）`));
}

async function storyNavigation(restaurant) {
  section(4, '导航会话 → 进度推进');
  console.log(C.user(`导航从${restaurant.area || '望京'}去三里屯，帮我盯着进度。`));
  console.log(C.dim('  → exec: mobility-plan.js nav-start'));

  const nav = runScript('mobility-planner/scripts/mobility-plan.js', [
    'nav-start', '--from', restaurant.area || '望京', '--to', '三里屯', '--mode', 'driving',
  ]);
  if (!nav.success) throw new Error(nav.error || '导航启动失败');
  console.log(C.agent(nav.summary));

  const navId = nav.nav_id || nav.session?.nav_id;
  if (!navId) throw new Error('缺少 nav_id');

  const ctx1 = await get('/context/active');
  if (!ctx1.context?.navigation?.nav_id) throw new Error('nav 后 context.navigation 未写入');

  await post('/admin/time/advance', { minutes: 8, reason: 'demo_nav' });
  await sleep(400);

  const status = runScript('mobility-planner/scripts/mobility-plan.js', [
    'nav-status', '--nav-id', navId,
  ]);
  console.log(C.agent(status.summary));

  const hb = runScript('sandbox-heartbeat/scripts/poll-events.js');
  const progress = (hb.reminders || hb.data?.reminders || [])
    .find((r) => r.type === 'nav.progress' || r.type === 'nav.arrived');
  if (progress) console.log(C.agent(`【主动提醒】${progress.text}`));
}

async function storyFoodOrder(restaurant) {
  section(5, '点单 · 确认 · 支付');
  console.log(C.user(`在等待时先点好菜，就点招牌菜。`));
  console.log(C.dim('  → exec: food-order.js menu → draft → confirm → pay'));

  const menu = runScript('food-order/scripts/food-order.js', [
    'menu', '--restaurant-id', restaurant.id,
  ]);
  if (!menu.success) throw new Error(menu.error || '菜单失败');
  const itemId = menu.menu?.[0]?.id;
  if (!itemId) throw new Error('菜单无菜品');

  const draft = runScript('food-order/scripts/food-order.js', [
    'draft', '--restaurant-id', restaurant.id, '--item', itemId, '--qty', '1', '--people', '2',
  ]);
  if (!draft.success) throw new Error(draft.error || '下单草稿失败');
  console.log(C.agent(draft.summary));

  const orderId = draft.order_id;
  const confirmed = runScript('food-order/scripts/food-order.js', [
    'confirm', '--order-id', orderId,
  ]);
  if (!confirmed.success) throw new Error(confirmed.error || '确认订单失败');
  console.log(C.agent(confirmed.summary));

  const paid = runScript('food-order/scripts/food-order.js', [
    'pay', '--order-id', orderId, '--method', 'wechat',
  ]);
  if (!paid.success) throw new Error(paid.error || '支付失败');
  console.log(C.agent(paid.summary));

  const ctx = await get('/context/active');
  const orderCtx = ctx.context?.order;
  if (!orderCtx?.order_id || orderCtx.order_id !== orderId) {
    throw new Error('支付后 context.order 未写入或 order_id 不匹配');
  }
  if (!['preparing', 'paid'].includes(orderCtx.status)) {
    throw new Error(`context.order.status 异常: ${orderCtx.status}`);
  }
  console.log(C.dim(`  （context.order.status=${orderCtx.status} total=¥${orderCtx.total}）`));
}

async function storyTravel() {
  section(6, '酒旅沙盒查询（stub）');
  console.log(C.user('周末想去武汉，有火车票推荐吗？'));
  console.log(C.dim('  → exec: travel-query.js'));

  const travel = runScript('meituan-travel/scripts/travel-query.js', [
    '--city', '北京', '--query', '周末武汉火车票',
  ]);
  if (!travel.success) throw new Error(travel.error || '酒旅查询失败');
  console.log(C.agent(travel.summary.split('\n')[0]));

  const ctx = await get('/context/active');
  if (!ctx.context?.travel?.query) throw new Error('travel 后 context.travel 未写入');
}

async function main() {
  console.log(C.title('\n╔══════════════════════════════════════════════════╗'));
  console.log(C.title('║   端到端演示 · 搜餐/排队/出行/导航/点单/酒旅     ║'));
  console.log(C.title('╚══════════════════════════════════════════════════╝'));

  await prepareWorld(!process.argv.includes('--no-reset'));
  const restaurant = await storySearchJapanese();
  await storyQueue(restaurant);
  await storyWeatherMobility(restaurant);
  await storyNavigation(restaurant);
  await storyFoodOrder(restaurant);
  await storyTravel();

  console.log(C.title('\n✅ 六条故事链演示完成。\n'));
}

main().catch((err) => {
  console.error('\n❌ 演示失败:', err.message);
  console.error('请先运行: ./scripts/start-all.sh');
  process.exit(1);
});
