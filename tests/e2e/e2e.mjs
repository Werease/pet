// Сквозные проверки расширения «Невуми» 2.1.0 в Chromium (Playwright).
// Запуск: node e2e/e2e.mjs <папка расширения> <папка для результатов>
import { chromium } from 'playwright';
import fs from 'node:fs';

const EXT = process.argv[2] || '../src/nevumi-extension';
const OUT = process.argv[3] || 'out';
fs.mkdirSync(OUT + '/shots', { recursive: true });

const ctx = await chromium.launchPersistentContext(`/tmp/nv-e2e-${Date.now()}`, {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 900 }, locale: 'ru-RU',
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
});
// внешние сайты подменяются заглушками: сеть стенда закрыта, расширению важен только адрес вкладки
await ctx.route(/^https?:\/\//, (r) => r.fulfill({
  status: 200, contentType: 'text/html; charset=utf-8',
  body: `<!doctype html><html><head><meta charset="utf-8"><title>Заглушка</title></head><body><h1>${r.request().url()}</h1></body></html>`
}));
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const ID = sw.url().split('/')[2];
const U = (p) => `chrome-extension://${ID}/${p}`;
await sleep(1500);
const INITIAL_SETTINGS = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);

const results = [];
const log = [];
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function say(s) { log.push(s); console.log(s); }

// служебная страница расширения для отправки сообщений фоновому сервису
let ext = await ctx.newPage();
await ext.goto(U('popup/popup.html'));
const send = (type, payload = {}) => ext.evaluate(([t, p]) => chrome.runtime.sendMessage({ type: t, ...p }), [type, payload]);
const store = () => sw.evaluate(() => chrome.storage.local.get(null));
const patch = (obj) => sw.evaluate((o) => chrome.storage.local.set(o), obj);
async function patchIn(key, obj) {
  const cur = (await store())[key] || {};
  await patch({ [key]: { ...cur, ...obj } });
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function reset() {
  for (const p of ctx.pages()) if (p !== ext) await p.close().catch(() => {});
  await sw.evaluate(async () => {
    await chrome.alarms.clear('phaseEnd');
  }).then(() => sw.evaluate(async (init) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ awardsSeen: 0, settings: init });
  }, INITIAL_SETTINGS));
  await send('resetPet');
  await installSpy();
}
async function installSpy() {
  await sw.evaluate(() => {
    globalThis.__notes = [];
    if (!globalThis.__origCreate) globalThis.__origCreate = chrome.notifications.create.bind(chrome.notifications);
    chrome.notifications.create = (id, opt) => { globalThis.__notes.push(opt.title); return globalThis.__origCreate(id, opt); };
  });
}
const notes = () => sw.evaluate(() => globalThis.__notes);
async function openSite(url) {
  const p = await ctx.newPage();
  await p.goto(url).catch(() => {});
  await sleep(700);
  return p;
}
async function studyFor(sec) { // имитирует прошедшее время с прошлой проверки активной вкладки
  await patchIn('runtime', { lastTick: Date.now() - sec * 1000 });
  return send('tickNow');
}

async function T(id, name, req, fn) {
  const t0 = Date.now();
  let status = 'PASS', detail = '';
  try {
    await reset();
    const r = await fn();
    if (r !== true) { status = 'FAIL'; detail = typeof r === 'string' ? r : JSON.stringify(r); }
  } catch (e) { status = 'FAIL'; detail = String(e.message || e).split('\n')[0]; }
  const ms = Date.now() - t0;
  results.push({ id, name, req, status, ms, detail });
  say(`${status} ${id} ${name} (${ms} мс)${detail ? ' — ' + detail : ''}`);
}
const expect = (cond, msg) => cond ? true : msg;

say(`Невуми E2E · ${new Date().toLocaleString('ru-RU')} · расширение ${ID} · ${await ctx.browser()?.version?.() ?? ''}`);

// ---------------------------------------------------------------- установка
await T('E-01', 'После установки открывается приветствие, создан питомец 1-го уровня', 'FR-01', async () => {
  const s = await store();
  return expect(s.settings?.studySites?.length === 11 && s.pet?.level === 1 && s.pet?.treats === 1 && s.pet.createdAt > 0,
    `settings/pet: ${JSON.stringify({ n: s.settings?.studySites?.length, pet: s.pet })}`);
});

await T('E-02', 'Приветствие: имя питомца и цель дня сохраняются', 'FR-01', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#welcome'));
  await p.fill('#wPetName', 'Барсик');
  await p.fill('#wGoal', '45');
  await p.screenshot({ path: `${OUT}/shots/welcome.png` });
  await p.click('#closeWelcome');
  await sleep(500);
  const { settings } = await store();
  return expect(settings.petName === 'Барсик' && settings.dailyGoalMin === 45, `${settings.petName}, ${settings.dailyGoalMin}`);
});

// ---------------------------------------------------------------- учёт времени
await T('E-03', 'Минута на учебном сайте: время, сайт и опыт засчитаны', 'FR-02', async () => {
  await openSite('https://uchi.ru/lesson/1');
  const st = await studyFor(60);
  const day = st.stats[today()];
  return expect(st.runtime.studyingHost === 'uchi.ru' && Math.round(day.total) === 60 && Math.round(day.sites['uchi.ru']) === 60 && st.pet.xp === 1,
    JSON.stringify({ host: st.runtime.studyingHost, day, xp: st.pet.xp }));
});

await T('E-04', 'Поддомен учебного сайта засчитывается', 'FR-02', async () => {
  await openSite('https://www.yaklass.ru/p/algebra');
  const st = await studyFor(30);
  return expect(st.runtime.studyingHost === 'yaklass.ru', st.runtime.studyingHost);
});

await T('E-05', 'Сайт не из учебного списка время не получает', 'FR-02', async () => {
  await openSite('https://example.com/');
  const st = await studyFor(60);
  return expect(!st.runtime.studyingHost && !(st.stats[today()]?.total > 0), JSON.stringify(st.stats));
});

await T('E-06', 'Разрыв больше 65 с (сон компьютера) ограничивается 65 с', 'FR-02', async () => {
  await openSite('https://uchi.ru/');
  const st = await studyFor(600);
  const t = st.stats[today()].total;
  return expect(Math.round(t) === 65, `засчитано ${t} с`);
});

await T('E-07', 'Цель дня: при достижении выдаются косточка и 10 опыта один раз', 'FR-02', async () => {
  await openSite('https://uchi.ru/');
  await patch({ stats: { [today()]: { total: 30 * 60 - 30, sites: {}, sessions: 0, distractions: 0, goalRewarded: false, earlySession: false } } });
  const t0 = (await store()).pet.treats;
  const a = await studyFor(60);
  const b = await studyFor(60);
  const d = a.stats[today()];
  // за цель — 1 косточка; за новые достижения «Первые шаги» и «В яблочко» — ещё по одной
  return expect(d.goalRewarded && a.pet.treats === t0 + 3 && b.pet.treats === a.pet.treats && (await notes()).includes('Цель на сегодня выполнена!'),
    JSON.stringify({ t0, a: a.pet.treats, b: b.pet.treats, n: await notes() }));
});

await T('E-08', 'Переход на 2-й уровень после 30 мин: бандана и косточка', 'FR-03', async () => {
  await openSite('https://uchi.ru/');
  await patchIn('pet', { xp: 29, studyRemainderMs: 0 });
  const st = await studyFor(60);
  const n = await notes();
  return expect(st.pet.level === 2 && st.pet.xp === 0 && n.includes('2-й уровень!'), JSON.stringify({ lvl: st.pet.level, xp: st.pet.xp, n }));
});

await T('E-09', 'Сытость и настроение убывают со временем (3 и 2 в час), не ниже 0', 'FR-03', async () => {
  await patchIn('pet', { satiety: 70, mood: 70, lastDecay: Date.now() - 10 * 3600000 });
  const a = await send('tickNow');
  await patchIn('pet', { lastDecay: Date.now() - 200 * 3600000 });
  const b = await send('tickNow');
  return expect(Math.round(a.pet.satiety) === 40 && Math.round(a.pet.mood) === 50 && b.pet.satiety === 0 && b.pet.mood === 0,
    JSON.stringify([a.pet.satiety, a.pet.mood, b.pet.satiety, b.pet.mood]));
});

await T('E-10', 'Статистика хранится не дольше 120 дней', 'NFR-03', async () => {
  const stats = {};
  for (let i = 0; i < 130; i++) { const d = new Date(Date.now() - i * 86400000); stats[d.toISOString().slice(0, 10)] = { total: 60, sites: {}, sessions: 0, distractions: 0 }; }
  await patch({ stats });
  const st = await send('tickNow');
  return expect(Object.keys(st.stats).length === 120, `${Object.keys(st.stats).length} дней`);
});

// ---------------------------------------------------------------- таймер и блокировка
await T('E-11', 'Старт фокуса 25 мин: таймер, значок «25», будильник', 'FR-04', async () => {
  const st = await send('startFocus', { minutes: 25 });
  const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
  const alarm = await sw.evaluate(() => chrome.alarms.get('phaseEnd'));
  return expect(st.timer.mode === 'focus' && st.timer.durationMin === 25 && badge === '25' && alarm, JSON.stringify({ t: st.timer, badge }));
});

await T('E-12', 'Длительность фокуса ограничивается 1–180 мин', 'FR-04', async () => {
  const a = await send('startFocus', { minutes: 500 });
  const b = await send('startFocus', { minutes: 0.2 });
  return expect(a.timer.durationMin === 180 && b.timer.durationMin === 1, `${a.timer.durationMin}, ${b.timer.durationMin}`);
});

await T('E-13', 'Во время фокуса отвлекающий сайт заменяется страницей-заглушкой', 'FR-05', async () => {
  await send('startFocus', { minutes: 25 });
  const p = await openSite('https://www.youtube.com/watch?v=1');
  await sleep(800);
  const url = p.url();
  await p.screenshot({ path: `${OUT}/shots/blocked.png` });
  const st = await send('getState');
  return expect(url.startsWith(U('blocked/blocked.html')) && url.includes('site=youtube.com') && st.stats[today()].distractions === 1,
    JSON.stringify({ url, d: st.stats[today()] }));
});

await T('E-14', 'Повторная попытка в течение минуты не увеличивает счётчик отвлечений', 'FR-05', async () => {
  await send('startFocus', { minutes: 25 });
  await openSite('https://vk.com/');
  await openSite('https://tiktok.com/');
  const st = await send('getState');
  return expect(st.stats[today()].distractions === 1, `${st.stats[today()].distractions}`);
});

await T('E-15', 'Без таймера и расписания отвлекающий сайт открывается', 'FR-05', async () => {
  const p = await openSite('https://youtube.com/');
  return expect(p.url().startsWith('https://youtube.com'), p.url());
});

await T('E-16', 'Сайт из обоих списков не блокируется (учебный приоритетнее)', 'FR-05', async () => {
  await patchIn('settings', { distractSites: ['youtube.com'], studySites: ['youtube.com', 'uchi.ru'] });
  await send('startFocus', { minutes: 25 });
  const p = await openSite('https://youtube.com/');
  return expect(p.url().startsWith('https://youtube.com'), p.url());
});

await T('E-17', 'Пауза: значок «❚❚», отвлекающие сайты открываются', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  const st = await send('togglePause');
  const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
  const p = await openSite('https://youtube.com/');
  return expect(st.timer.paused && st.timer.pausedLeft > 24 * 60000 && badge === '❚❚' && p.url().startsWith('https://youtube.com'),
    JSON.stringify({ paused: st.timer.paused, badge, url: p.url() }));
});

await T('E-18', 'Продолжение после паузы сохраняет остаток времени', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  await patchIn('timer', { paused: true, pausedLeft: 600000 });
  const st = await send('togglePause');
  const left = st.timer.endsAt - Date.now();
  return expect(!st.timer.paused && left > 590000 && left <= 600000, `осталось ${left} мс`);
});

await T('E-19', 'Окончание фокуса: сессия, косточка, 5 опыта, перерыв, достижение', 'FR-04', async () => {
  await send('startFocus', { minutes: 1 });
  const t0 = (await store()).pet.treats;
  await patchIn('timer', { endsAt: Date.now() - 1000 });
  const st = await send('tickNow');
  return expect(st.timer.mode === 'break' && st.pet.sessionsDone === 1 && st.pet.xp === 5 && st.pet.achievements.first_session &&
    st.pet.treats === t0 + 2 && st.stats[today()].sessions === 1 && (await notes()).includes('Сессия завершена!'),
  JSON.stringify({ mode: st.timer.mode, pet: st.pet }));
});

await T('E-20', 'Окончание перерыва возвращает таймер в исходное состояние', 'FR-04', async () => {
  await patch({ timer: { mode: 'break', endsAt: Date.now() - 1000, startedAt: Date.now() - 300000, durationMin: 5, paused: false, pausedLeft: 0 } });
  const st = await send('tickNow');
  return expect(st.timer.mode === 'idle' && (await notes()).includes('Перерыв окончен'), JSON.stringify(st.timer));
});

await T('E-21', 'Досрочная остановка фокуса снижает настроение на 5 и не даёт косточку', 'FR-04', async () => {
  await send('startFocus', { minutes: 25 });
  const before = (await store()).pet;
  const st = await send('stopTimer');
  return expect(st.timer.mode === 'idle' && Math.round(before.mood - st.pet.mood) === 5 && st.pet.treats === before.treats,
    JSON.stringify({ m0: before.mood, m1: st.pet.mood }));
});

await T('E-22', 'Расписание «учебного времени» закрывает отвлекающие сайты без таймера', 'FR-06', async () => {
  const d = new Date();
  const hh = (x) => String(x).padStart(2, '0');
  const from = `${hh(d.getHours())}:00`, to = d.getHours() === 23 ? '23:59' : `${hh(d.getHours() + 1)}:00`;
  await patchIn('settings', { scheduleEnabled: true, schedule: [{ days: [d.getDay()], from, to }] });
  await sleep(500);
  const p = await openSite('https://vk.com/feed');
  const st = await send('getState');
  return expect(st.blockReason === 'schedule' && p.url().startsWith(U('blocked/blocked.html')), JSON.stringify({ r: st.blockReason, url: p.url() }));
});

await T('E-23', 'Включение расписания закрывает уже открытые отвлекающие вкладки', 'FR-06', async () => {
  const p = await openSite('https://twitch.tv/');
  const d = new Date();
  await patchIn('settings', { scheduleEnabled: true, schedule: [{ days: [d.getDay()], from: '00:00', to: '23:59' }] });
  await sleep(1500);
  return expect(p.url().startsWith(U('blocked/blocked.html')), p.url());
});

await T('E-24', 'Без блокировки в фокусе приходит одно напоминание на одну попытку', 'FR-05', async () => {
  await patchIn('settings', { blockDuringFocus: false });
  await send('startFocus', { minutes: 25 });
  await sw.evaluate(() => { globalThis.__notes = []; });
  await openSite('https://youtube.com/');
  await sleep(800);
  const n = (await notes()).filter((t) => t.includes('скучает'));
  say(`  напоминаний на один переход: ${n.length}`);
  return expect(n.length === 1, `на один переход показано ${n.length} напоминаний`);
});

// ---------------------------------------------------------------- питомец
await T('E-25', 'Кормление: −1 косточка, +30 сытости (не выше 100), счётчик', 'FR-03', async () => {
  await patchIn('pet', { treats: 2, satiety: 50 });
  const a = await send('feed');
  const b = await send('feed');
  return expect(a.pet.treats === 1 && Math.round(a.pet.satiety) === 80 && b.pet.treats === 0 && b.pet.satiety > 99.9 && b.pet.fedCount === 2,
    JSON.stringify([a.pet.treats, a.pet.satiety, b.pet.treats, b.pet.satiety]));
});

await T('E-26', 'Кормление без косточек возвращает ошибку no-treats', 'FR-03', async () => {
  await patchIn('pet', { treats: 0 });
  const a = await send('feed');
  return expect(a.error === 'no-treats' && a.pet.treats === 0, JSON.stringify({ e: a.error }));
});

await T('E-27', 'Значок «!» при сытости ниже 25', 'FR-03', async () => {
  await patchIn('pet', { satiety: 10, lastDecay: Date.now() });
  await send('tickNow');
  const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
  return expect(badge === '!', badge);
});

// ---------------------------------------------------------------- интерфейс
await T('E-28', 'Окно расширения: имя, уровень, кнопка старта с длительностью', 'FR-07', async () => {
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 380, height: 640 });
  await p.goto(U('popup/popup.html'));
  await sleep(1200);
  const name = await p.textContent('#petName');
  const btn = await p.textContent('#startBtn');
  await p.click('.chip-btn[data-min="45"]');
  const btn45 = await p.textContent('#startBtn');
  await p.screenshot({ path: `${OUT}/shots/popup.png` });
  return expect(name === 'Невуми' && btn.includes('25 мин') && btn45.includes('45 мин'), `${name} | ${btn} | ${btn45}`);
});

await T('E-29', 'Имя питомца с HTML-разметкой выводится как текст', 'NFR-02', async () => {
  await patchIn('settings', { petName: '<img src=x onerror=window.__x=1>' });
  const p = await ctx.newPage();
  await p.goto(U('popup/popup.html'));
  await sleep(1000);
  const injected = await p.evaluate(() => !!document.querySelector('img[src="x"]') || window.__x === 1);
  const o = await ctx.newPage();
  await o.goto(U('options/options.html'));
  await sleep(1000);
  const injected2 = await o.evaluate(() => !!document.querySelector('img[src="x"]') || window.__x === 1);
  return expect(!injected && !injected2, `popup ${injected}, options ${injected2}`);
});

await T('E-30', 'Отчёт для родителей за 7 дней: сумма, среднее, дни с целью', 'FR-08', async () => {
  const stats = {};
  const mins = [10, 30, 45, 0, 20, 60, 35];
  mins.forEach((m, i) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() - (6 - i)); stats[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`] = { total: m * 60, sites: { 'uchi.ru': m * 60 }, sessions: 1, distractions: 0 }; });
  await patch({ stats });
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#report'));
  await sleep(1200);
  const total = await p.textContent('#rTotal');
  const avg = await p.textContent('#rAvg');
  const goal = await p.textContent('#rGoalDays');
  await p.screenshot({ path: `${OUT}/shots/report.png` });
  return expect(total === '3 ч 20 мин' && avg === '28 мин' && goal === '4 из 7', `${total} | ${avg} | ${goal}`);
});

await T('E-31', 'Добавление сайта: адрес приводится к домену, неверный ввод отклоняется', 'FR-09', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#sites'));
  await sleep(800);
  const form = '.add-row[data-list="studySites"]';
  await p.fill(`${form} input`, 'https://www.Example.org/path?a=1');
  await p.press(`${form} input`, 'Enter');
  await sleep(500);
  await p.fill(`${form} input`, 'абвгд');
  await p.press(`${form} input`, 'Enter');
  await sleep(300);
  const errShown = await p.isVisible('[data-err="studySites"]');
  const { settings } = await store();
  return expect(settings.studySites.includes('example.org') && errShown, JSON.stringify({ errShown, last: settings.studySites.slice(-2) }));
});

await T('E-32', 'Добавление в учебные удаляет сайт из отвлекающих', 'FR-09', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#sites'));
  await sleep(800);
  await p.fill('.add-row[data-list="studySites"] input', 'vk.com');
  await p.press('.add-row[data-list="studySites"] input', 'Enter');
  await sleep(500);
  const { settings } = await store();
  return expect(settings.studySites.includes('vk.com') && !settings.distractSites.includes('vk.com'), JSON.stringify(settings.distractSites));
});

await T('E-33', 'Расписание с одинаковым началом и концом не сохраняется', 'FR-06', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#schedule'));
  await sleep(800);
  await p.fill('[data-f=from]', '15:00');
  await p.fill('[data-f=to]', '15:00');
  await p.click('#saveSchedule');
  await sleep(300);
  return expect(await p.isVisible('#scheduleErr'), 'ошибка не показана');
});

await T('E-34', 'PIN-код: неверный отклоняется, верный открывает настройки', 'FR-10', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#protect'));
  await sleep(800);
  await p.fill('#newPin', '4821');
  await p.click('#setPinForm button[type=submit]');
  await sleep(500);
  const q = await ctx.newPage(); // новая вкладка — новая сессия sessionStorage
  await q.goto(U('options/options.html'));
  await sleep(800);
  const locked = await q.isVisible('#lock') && !(await q.isVisible('#app'));
  await q.fill('#pinInput', '0000'); await q.press('#pinInput', 'Enter'); await sleep(300);
  const err = await q.isVisible('#pinErr');
  await q.screenshot({ path: `${OUT}/shots/pin.png` });
  await q.fill('#pinInput', '4821'); await q.press('#pinInput', 'Enter'); await sleep(500);
  const open = await q.isVisible('#app');
  return expect(locked && err && open, JSON.stringify({ locked, err, open }));
});

await T('E-35', 'PIN короче 4 цифр не принимается', 'FR-10', async () => {
  const p = await ctx.newPage();
  await p.goto(U('options/options.html#protect'));
  await sleep(800);
  await p.fill('#newPin', '12');
  await p.click('#setPinForm button[type=submit]');
  await sleep(300);
  const { settings } = await store();
  return expect(!settings.pinHash && await p.isVisible('#pinSetErr'), String(settings.pinHash));
});

await T('E-36', 'Резервная копия не содержит хеш PIN-кода', 'FR-11', async () => {
  await patchIn('settings', { pinHash: 'abc' });
  const data = await send('exportData');
  return expect(data.app === 'nevumi' && !('pinHash' in data.settings) && data.pet && data.stats, Object.keys(data.settings).join(','));
});

await T('E-37', 'Восстановление из копии возвращает питомца и статистику', 'FR-11', async () => {
  await patchIn('pet', { level: 7, treats: 9 });
  const data = await send('exportData');
  await send('resetPet');
  const r = await send('importData', { data });
  const st = await send('getState');
  return expect(r.ok && st.pet.level === 7 && st.pet.treats === 9, JSON.stringify({ r, lvl: st.pet.level }));
});

await T('E-38', 'Чужой файл (app ≠ nevumi) отклоняется', 'FR-11', async () => {
  const r = await send('importData', { data: { app: 'other', pet: {}, stats: {} } });
  return expect(r.error === 'bad-file', JSON.stringify(r));
});

await T('E-39', 'Повреждённая копия (пустая запись дня) отклоняется и не ломает учёт времени', 'FR-11', async () => {
  const r = await send('importData', { data: { app: 'nevumi', pet: { level: 3 }, stats: { '2026-11-01': null } } });
  await openSite('https://uchi.ru/');
  let tickOk = true, err = '';
  try { const s = await studyFor(60); if (s?.error) { tickOk = false; err = s.error; } } catch (e) { tickOk = false; err = String(e); }
  return expect(r.error === 'bad-file' && tickOk, `импорт: ${JSON.stringify(r)}; проверка вкладки: ${tickOk ? 'работает' : 'ошибка ' + err}`);
});

await T('E-40', 'Копия с неверным типом списка сайтов отклоняется', 'FR-11', async () => {
  const r = await send('importData', { data: { app: 'nevumi', pet: {}, stats: {}, settings: { studySites: 'uchi.ru' } } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(U('options/options.html'));
  await sleep(1000);
  return expect(r.error === 'bad-file' && !errs.length, `импорт: ${JSON.stringify(r)}; ошибки страницы настроек: ${errs.join('; ') || 'нет'}`);
});

await T('E-41', 'Очистка статистики и сброс питомца', 'FR-11', async () => {
  await patch({ stats: { [today()]: { total: 600, sites: {}, sessions: 1, distractions: 0 } } });
  await patchIn('pet', { level: 4 });
  const a = await send('clearStats');
  const b = await send('resetPet');
  return expect(Object.keys(a.stats).length === 0 && b.pet.level === 1, JSON.stringify({ s: a.stats, l: b.pet.level }));
});

await T('E-42', 'Ресурсы расширения недоступны для чтения обычным сайтам', 'NFR-02', async () => {
  const p = await openSite('https://example.com/');
  const visible = await p.evaluate(async (u) => { try { const r = await fetch(u); return r.ok; } catch { return false; } }, U('shared/core.js'));
  return expect(!visible, 'любой сайт может загрузить shared/core.js и обнаружить установленное расширение');
});

// ---------------------------------------------------------------- производительность
await T('E-43', 'Время обработки проверки вкладки и открытия окна', 'NFR-01', async () => {
  await openSite('https://uchi.ru/');
  const ticks = [];
  for (let i = 0; i < 50; i++) { const t = Date.now(); await studyFor(30); ticks.push(Date.now() - t); }
  ticks.sort((a, b) => a - b);
  const pops = [];
  for (let i = 0; i < 10; i++) {
    const p = await ctx.newPage();
    const t = Date.now();
    await p.goto(U('popup/popup.html'));
    await p.waitForFunction(() => document.querySelector('#levelPill')?.textContent.startsWith('Ур.'));
    pops.push(Date.now() - t);
    await p.close();
  }
  pops.sort((a, b) => a - b);
  const bytes = await sw.evaluate(() => chrome.storage.local.getBytesInUse(null));
  const m = { tickMedian: ticks[25], tickP95: ticks[47], popupMedian: pops[5], popupMax: pops[9], storageBytes: bytes };
  say('  метрики: ' + JSON.stringify(m));
  fs.writeFileSync(`${OUT}/perf.json`, JSON.stringify(m));
  return expect(m.tickP95 < 500 && m.popupMax < 1000, JSON.stringify(m));
});

await T('E-44', 'Объём хранилища за 120 дней статистики', 'NFR-03', async () => {
  const stats = {};
  for (let i = 0; i < 120; i++) { const d = new Date(Date.now() - i * 86400000); stats[d.toISOString().slice(0, 10)] = { total: 3600, sites: { 'uchi.ru': 1200, 'yaklass.ru': 1200, 'foxford.ru': 1200 }, sessions: 3, distractions: 2, goalRewarded: true, earlySession: false }; }
  await patch({ stats });
  const bytes = await sw.evaluate(() => chrome.storage.local.getBytesInUse(null));
  fs.writeFileSync(`${OUT}/storage.json`, JSON.stringify({ bytes }));
  say('  хранилище за 120 дней: ' + bytes + ' байт');
  return expect(bytes < 10 * 1024 * 1024, `${bytes}`);
});

fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
const pass = results.filter((r) => r.status === 'PASS').length;
say(`Итого: ${pass} из ${results.length} пройдено, ${results.length - pass} не пройдено`);
fs.writeFileSync(`${OUT}/e2e-log.txt`, log.join('\n') + '\n');
await ctx.close();
