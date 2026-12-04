// Проверки мини-Невуми. Стенд: копия расширения, в манифест которой добавлено разрешение на uchi.ru,
// так как диалог выдачи разрешения в автоматическом режиме недоступен.
import { chromium } from 'playwright';
import fs from 'node:fs';
const EXT = process.argv[2], OUT = process.argv[3];
const ctx = await chromium.launchPersistentContext(`/tmp/nv-w-${Date.now()}`, { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
await ctx.route(/^https?:\/\//, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
  body: `<!doctype html><html><head><meta charset="utf-8"></head><body style="font:20px sans-serif;padding:40px;background:#f4f6fb"><h1>Учебный сайт (заглушка)</h1><p>${r.request().url()}</p></body></html>` }));
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(1500);
const res = [], log = [];
const say = (s) => { log.push(s); console.log(s); };
async function T(id, name, fn) { let st = 'PASS', d = ''; const t0 = Date.now();
  try { const r = await fn(); if (r !== true) { st = 'FAIL'; d = String(r); } } catch (e) { st = 'FAIL'; d = String(e.message).split('\n')[0]; }
  res.push({ id, name, req: 'FR-12', status: st, ms: Date.now() - t0, detail: d }); say(`${st} ${id} ${name} (${Date.now() - t0} мс)${d ? ' — ' + d : ''}`); }
await sw.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, widgetEnabled: true } }); });
await sleep(1500);
let page;
await T('E-45', 'Мини-Невуми появляется на учебном сайте при выданном разрешении', async () => {
  page = await ctx.newPage(); await page.goto('https://uchi.ru/lesson'); await sleep(2000);
  const ok = await page.evaluate(() => !!document.querySelector('nevumi-widget')?.shadowRoot?.querySelector('.pet'));
  return ok || 'виджет не найден';
});
await T('E-46', 'Карточка мини-Невуми открывается, старт таймера из неё', async () => {
  await page.evaluate(() => document.querySelector('nevumi-widget').shadowRoot.querySelector('.pet').click()); await sleep(800);
  await page.screenshot({ path: `${OUT}/shots/widget.png` });
  await page.evaluate(() => document.querySelector('nevumi-widget').shadowRoot.querySelector('[data-a=timer]').click()); await sleep(800);
  const { timer } = await sw.evaluate(() => chrome.storage.local.get('timer'));
  return timer.mode === 'focus' || JSON.stringify(timer);
});
await T('E-47', 'Мини-Невуми не появляется на сайте вне учебного списка', async () => {
  const p = await ctx.newPage(); await p.goto('https://example.com/'); await sleep(1500);
  return !(await p.evaluate(() => !!document.querySelector('nevumi-widget'))) || 'виджет появился';
});
await T('E-48', 'Отключение мини-Невуми в настройках убирает его со страницы', async () => {
  await sw.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, widgetEnabled: false } }); });
  await sleep(1500);
  return !(await page.evaluate(() => !!document.querySelector('nevumi-widget'))) || 'виджет остался';
});
fs.writeFileSync(`${OUT}/widget-results.json`, JSON.stringify(res, null, 1));
fs.writeFileSync(`${OUT}/widget-log.txt`, log.join('\n') + '\n');
await ctx.close();
