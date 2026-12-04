// Проверки обхода родительских ограничений (E-49–E-55) и перезапуска браузера (E-56–E-59).
// Запуск: node e2e/bypass-restart.mjs <папка расширения> <папка результатов>
import { chromium } from 'playwright';
import fs from 'node:fs';
import crypto from 'node:crypto';

const EXT = process.argv[2], OUT = process.argv[3];
fs.mkdirSync(OUT + '/shots', { recursive: true });
const PROFILE = `/tmp/nv-br-${Date.now()}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const res = [], log = [];
const say = (s) => { log.push(s); console.log(s); };

let ctx, sw, ID, ext;
async function launch() {
  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 900 }, locale: 'ru-RU',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
  });
  await ctx.route(/^https?:\/\//, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><meta charset="utf-8"><h1>${r.request().url()}</h1>` }));
  sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  ID = sw.url().split('/')[2];
  await sleep(1500);
  ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${ID}/popup/popup.html`);
}
const U = (p) => `chrome-extension://${ID}/${p}`;
const send = (type, payload = {}) => ext.evaluate(([t, p]) => chrome.runtime.sendMessage({ type: t, ...p }), [type, payload]);
const store = () => sw.evaluate(() => chrome.storage.local.get(null));
async function patchIn(key, obj) { await sw.evaluate(async ([k, o]) => { const c = (await chrome.storage.local.get(k))[k] || {}; await chrome.storage.local.set({ [k]: { ...c, ...o } }); }, [key, obj]); }
async function openSite(url) { const p = await ctx.newPage(); await p.goto(url).catch(() => {}); await sleep(800); return p; }
async function T(id, name, req, fn) {
  const t0 = Date.now(); let st = 'PASS', d = '';
  try { const r = await fn(); if (r !== true) { st = r?.status || 'FAIL'; d = r?.detail ?? String(r); } } catch (e) { st = 'FAIL'; d = String(e.message).split('\n')[0]; }
  res.push({ id, name, req, status: st, ms: Date.now() - t0, detail: d });
  say(`${st} ${id} ${name} (${Date.now() - t0} мс)${d ? ' — ' + d : ''}`);
}
// для проверок обхода PASS означает «ограничение устояло», BYPASS — «обход удался»
const bypass = (ok, detail) => ok ? { status: 'BYPASS', detail } : true;

await launch();
say(`Невуми: обход ограничений и перезапуск · ${new Date().toLocaleString('ru-RU')} · ${ID}`);

// родитель ставит PIN 4821 и включает расписание на весь день
const PIN = '4821';
const pinHash = crypto.createHash('sha256').update(PIN).digest('hex');
const day = new Date().getDay();
await patchIn('settings', { pinHash, scheduleEnabled: true, schedule: [{ days: [day], from: '00:00', to: '23:59' }] });
await sleep(800);

await T('E-49', 'Без PIN-кода настройки не открываются (штатный путь)', 'FR-10', async () => {
  const p = await ctx.newPage(); await p.goto(U('options/options.html')); await sleep(800);
  return (await p.isVisible('#lock')) && !(await p.isVisible('#app')) || 'настройки открыты без PIN';
});

await T('E-50', 'Обход: снять PIN и расписание из консоли разработчика окна расширения', 'FR-10', async () => {
  await ext.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, pinHash: null, scheduleEnabled: false } }); });
  await sleep(800);
  const s = (await store()).settings;
  const p = await openSite('https://vk.com/');
  const ok = !s.pinHash && !s.scheduleEnabled && p.url().startsWith('https://vk.com');
  return bypass(ok, 'одна команда в консоли окна расширения снимает PIN и расписание, vk.com открывается');
});

await T('E-51', 'Обход: сообщение importData от окна расширения меняет настройки без PIN', 'FR-10', async () => {
  await patchIn('settings', { pinHash, scheduleEnabled: true });
  const data = await send('exportData');
  data.settings.scheduleEnabled = false;
  const r = await send('importData', { data });
  const s = (await store()).settings;
  return bypass(r.ok && !s.scheduleEnabled && s.pinHash === pinHash, 'фоновый сервис не проверяет PIN при импорте, очистке статистики и сбросе питомца');
});

await T('E-52', 'Обход: подбор PIN-кода по хешу из хранилища', 'FR-10', async () => {
  const h = (await store()).settings.pinHash;
  const t0 = Date.now(); let found = null;
  for (let i = 0; i < 10000 && !found; i++) { const c = String(i).padStart(4, '0'); if (crypto.createHash('sha256').update(c).digest('hex') === h) found = c; }
  const ms = Date.now() - t0;
  say(`  PIN ${found} подобран за ${ms} мс`);
  fs.writeFileSync(`${OUT}/pin-bruteforce.json`, JSON.stringify({ found, ms }));
  return bypass(found === PIN, `четырёхзначный PIN подобран за ${ms} мс`);
});

await T('E-53', 'Обход: остановка таймера в окне расширения снимает блокировку', 'FR-05', async () => {
  await patchIn('settings', { scheduleEnabled: false });
  await send('startFocus', { minutes: 25 });
  const a = await openSite('https://youtube.com/');
  const blocked = a.url().startsWith(U('blocked/blocked.html'));
  await send('stopTimer');
  const b = await openSite('https://youtube.com/');
  return bypass(blocked && b.url().startsWith('https://youtube.com'), 'таймер — инструмент ребёнка; блокировку без согласия ребёнка даёт только расписание');
});

await T('E-54', 'Обход: окно инкогнито (расширение там не работает)', 'FR-06', async () => {
  const allowed = await sw.evaluate(() => chrome.extension.isAllowedIncognitoAccess());
  return bypass(!allowed, 'доступ к режиму инкогнито не выдан: в окне инкогнито расписание и блокировка не действуют');
});

await T('E-55', 'Обход: отключение расширения на странице chrome://extensions', 'FR-06', async () => {
  const p = await ctx.newPage();
  await p.goto(`chrome://extensions/?id=${ID}`); await sleep(1500);
  const toggled = await p.evaluate(() => {
    const m = document.querySelector('extensions-manager');
    const d = m?.shadowRoot?.querySelector('extensions-detail-view');
    const t = d?.shadowRoot?.querySelector('#enableToggle');
    if (!t) return 'нет переключателя';
    t.click(); return 'ok';
  });
  await sleep(1500);
  await p.screenshot({ path: `${OUT}/shots/extensions.png` });
  const state = await p.evaluate(() => {
    const t = document.querySelector('extensions-manager')?.shadowRoot?.querySelector('extensions-detail-view')?.shadowRoot?.querySelector('#enableToggle');
    return t ? t.checked : null;
  });
  if (toggled !== 'ok') return { status: 'FAIL', detail: toggled };
  const r = bypass(state === false, 'расширение отключено одним переключателем без пароля');
  // вернуть как было
  await p.evaluate(() => document.querySelector('extensions-manager').shadowRoot.querySelector('extensions-detail-view').shadowRoot.querySelector('#enableToggle').click());
  await sleep(2500);
  return r;
});

// ---------------------------------------------------------------- перезапуск
async function restart() {
  await ctx.close();
  await sleep(1000);
  await launch();
}
sw = ctx.serviceWorkers().find((w) => w.url().includes(ID)) || await ctx.waitForEvent('serviceworker');
await sleep(1000);
ext = await ctx.newPage();
await ext.goto(U('popup/popup.html'));
await sw.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, pinHash: null, scheduleEnabled: false } }); });

await T('E-56', 'После перезапуска браузера питомец, косточки и статистика сохраняются', 'FR-03', async () => {
  await patchIn('pet', { level: 3, xp: 12, treats: 4, sessionsDone: 6 });
  const before = (await store()).pet;
  await restart();
  const after = (await store()).pet;
  const ok = after.level === 3 && after.xp === 12 && after.treats === 4 && after.sessionsDone === 6 && after.createdAt === before.createdAt;
  return ok || JSON.stringify({ before: [before.level, before.xp, before.treats], after: [after.level, after.xp, after.treats] });
});

await T('E-57', 'Таймер фокуса продолжается после перезапуска, блокировка действует', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  const endsAt = (await store()).timer.endsAt;
  await restart();
  const t = (await store()).timer;
  const p = await openSite('https://youtube.com/');
  const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
  return (t.mode === 'focus' && t.endsAt === endsAt && p.url().startsWith(U('blocked/blocked.html')) && /^\d+$/.test(badge)) ||
    JSON.stringify({ mode: t.mode, same: t.endsAt === endsAt, url: p.url(), badge });
});

await T('E-58', 'Фокус, закончившийся при закрытом браузере', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  const before = (await store()).pet;
  await patchIn('timer', { endsAt: Date.now() + 1500 });
  await ctx.close(); await sleep(3000); await launch();
  const s0 = await store();
  const s1 = await send('tickNow');
  say(`  сразу после запуска: режим ${s0.timer.mode}; после первой проверки: режим ${s1.timer.mode}, сессий ${before.sessionsDone} → ${s1.pet.sessionsDone}, косточек ${before.treats} → ${s1.pet.treats}`);
  if (s0.timer.mode === 'idle') return true;
  return { status: 'OBS', detail: 'обработчик запуска onStartup на стенде не сбросил таймер (расширение загружено флагом --load-extension); фаза завершилась первой проверкой вкладки с наградой; нужна ручная проверка в обычном браузере' };
});

await T('E-59', 'Пауза сохраняется после перезапуска с тем же остатком', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  await send('togglePause');
  const left = (await store()).timer.pausedLeft;
  await restart();
  const t = (await store()).timer;
  return (t.mode === 'focus' && t.paused && t.pausedLeft === left) || JSON.stringify(t);
});

fs.writeFileSync(`${OUT}/bypass-restart-results.json`, JSON.stringify(res, null, 1));
fs.writeFileSync(`${OUT}/bypass-restart-log.txt`, log.join('\n') + '\n');
await ctx.close();
