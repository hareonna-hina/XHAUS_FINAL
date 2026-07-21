import puppeteer from 'puppeteer';

function readArg(name, fallback) {
  const prefix = `--${name}=`;
  const value = process.argv.find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

const baseUrl = readArg('url', 'http://127.0.0.1:3001').replace(/\/+$/, '');
const timeoutMs = Number(readArg('timeout-ms', '10000'));

if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) {
  throw new Error(`Invalid --timeout-ms value: ${timeoutMs}`);
}

const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox'],
});

const page = await browser.newPage();
await page.setCacheEnabled(false);
const consoleErrors = [];
const requestFailures = [];

page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('requestfailed', (request) => {
  requestFailures.push(`${request.url()} :: ${request.failure()?.errorText || 'unknown error'}`);
});

let frame;
let phase = 'loading human page';
let simulatorReadyMs;
let launcherReadyMs;
const startedAt = Date.now();

try {
  const response = await page.goto(`${baseUrl}/web/index.html`, {
    waitUntil: 'networkidle0',
    timeout: 30000,
  });
  if (!response || response.status() !== 200) {
    throw new Error(`Human page returned HTTP ${response?.status() || 'no response'}`);
  }

  await page.click('#demo-boot-btn');
  phase = 'creating simulator iframe';
  const iframe = await page.waitForSelector('#demo-frame iframe', { timeout: 5000 });
  frame = await iframe.contentFrame();
  if (!frame) throw new Error('Simulator iframe was not created');

  phase = 'waiting for simulator readiness';
  await frame.waitForFunction(
    () => Boolean(window.__SIM__) && (document.querySelector('#root')?.childElementCount || 0) > 0,
    { timeout: timeoutMs },
  );
  simulatorReadyMs = Date.now() - startedAt;

  phase = 'waiting for clickable WeChat launcher';
  const visibleWechat = await frame.waitForFunction(
    () => [...document.querySelectorAll('button[aria-label="打开 微信"]')].find((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const topElement = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return rect.width > 0
        && rect.height > 0
        && style.display !== 'none'
        && style.visibility !== 'hidden'
        && Boolean(topElement)
        && (topElement === element || element.contains(topElement));
    }),
    { timeout: timeoutMs },
  );
  launcherReadyMs = Date.now() - startedAt;
  await visibleWechat.asElement().evaluate((element) => element.click());
  phase = 'waiting for WeChat home';
  await frame.waitForFunction(
    () => document.body.innerText.includes('通讯录') && document.body.innerText.includes('发现'),
    { timeout: timeoutMs },
  );

  console.log(JSON.stringify({
    status: 'passed',
    url: `${baseUrl}/web/index.html`,
    readyMs: Date.now() - startedAt,
    simulatorReadyMs,
    launcherReadyMs,
    phoneBooted: true,
    humanClickOpenedWechat: true,
  }));
} catch (error) {
  const iframeState = frame
    ? await frame.evaluate(() => ({
        readyState: document.readyState,
        rootChildren: document.querySelector('#root')?.childElementCount ?? -1,
        simReady: Boolean(window.__SIM__),
      })).catch(() => null)
    : null;

  console.error(JSON.stringify({
    status: 'failed',
    url: `${baseUrl}/web/index.html`,
    elapsedMs: Date.now() - startedAt,
    phase,
    error: error instanceof Error ? error.message : String(error),
    iframeState,
    consoleErrors: consoleErrors.slice(0, 10),
    requestFailures: requestFailures.slice(0, 10),
  }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
