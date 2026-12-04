import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../../extension/shared/core.js';

const at = (s) => new Date(s);
const S = (o = {}) => ({ ...structuredClone(c.DEFAULT_SETTINGS), ...o });

test('U-01 normalizeSite: адрес с протоколом, www, путём и регистром → домен', () => {
  assert.equal(c.normalizeSite('https://www.Uchi.ru/lesson?id=5#top'), 'uchi.ru');
});
test('U-02 normalizeSite: порт и маска *. отбрасываются', () => {
  assert.equal(c.normalizeSite('stepik.org:8080'), 'stepik.org');
  assert.equal(c.normalizeSite('*.foxford.ru'), 'foxford.ru');
});
test('U-03 normalizeSite: кириллический домен → punycode', () => {
  assert.equal(c.normalizeSite('пример.рф'), 'xn--e1afmkfd.xn--p1ai');
});
test('U-04 normalizeSite: некорректный ввод → пустая строка', () => {
  for (const s of ['', 'localhost', 'abc', '.ru', 'uchi.', 'uchi ru', 'javascript:alert(1)']) assert.equal(c.normalizeSite(s), '', s);
});
test('U-05 hostFromUrl: только http/https, без www, нижний регистр', () => {
  assert.equal(c.hostFromUrl('https://WWW.YaKlass.ru/p/1'), 'yaklass.ru');
  assert.equal(c.hostFromUrl('chrome://extensions'), '');
  assert.equal(c.hostFromUrl('file:///C:/a.html'), '');
  assert.equal(c.hostFromUrl('не адрес'), '');
});
test('U-06 matchSite: точное совпадение и поддомены', () => {
  const list = ['uchi.ru', 'ru.wikipedia.org'];
  assert.equal(c.matchSite('uchi.ru', list), 'uchi.ru');
  assert.equal(c.matchSite('math.uchi.ru', list), 'uchi.ru');
  assert.equal(c.matchSite('ru.wikipedia.org', list), 'ru.wikipedia.org');
});
test('U-07 matchSite: похожие, но чужие домены не засчитываются', () => {
  const list = ['uchi.ru', 'ru.wikipedia.org'];
  assert.equal(c.matchSite('notuchi.ru', list), null);
  assert.equal(c.matchSite('en.wikipedia.org', list), null);
  assert.equal(c.matchSite('uchi.ru.evil.com', list), null);
  assert.equal(c.matchSite('', list), null);
});
test('U-08 activeScheduleRule: будни 15:00–18:00', () => {
  const s = S({ scheduleEnabled: true });
  assert.ok(c.activeScheduleRule(s, at('2026-12-02T15:00:00')));   // среда, начало
  assert.equal(c.activeScheduleRule(s, at('2026-12-02T18:00:00')), null); // конец не включается
  assert.equal(c.activeScheduleRule(s, at('2026-12-06T16:00:00')), null); // воскресенье
});
test('U-09 activeScheduleRule: выключенное расписание не действует', () => {
  assert.equal(c.activeScheduleRule(S({ scheduleEnabled: false }), at('2026-12-02T16:00:00')), null);
});
test('U-10 activeScheduleRule: период через полночь 22:00–07:00', () => {
  const s = S({ scheduleEnabled: true, schedule: [{ days: [0,1,2,3,4,5,6], from: '22:00', to: '07:00' }] });
  assert.ok(c.activeScheduleRule(s, at('2026-12-02T23:30:00')));
  assert.ok(c.activeScheduleRule(s, at('2026-12-03T06:59:00')));
  assert.equal(c.activeScheduleRule(s, at('2026-12-03T12:00:00')), null);
});
test('U-11 activeScheduleRule: период с равными началом и концом не должен действовать весь день', () => {
  const s = S({ scheduleEnabled: true, schedule: [{ days: [3], from: '15:00', to: '15:00' }] });
  assert.equal(c.activeScheduleRule(s, at('2026-12-02T09:00:00')), null);
});
test('U-12 goalStreak: серия дней с выполненной целью', () => {
  const st = { '2026-11-30': { total: 1800 }, '2026-12-01': { total: 2000 }, '2026-12-02': { total: 100 } };
  assert.equal(c.goalStreak(st, 1800, at('2026-12-02T20:00:00')), 2); // сегодня не выполнено — серия не обрывается
  st['2026-12-02'].total = 1800;
  assert.equal(c.goalStreak(st, 1800, at('2026-12-02T20:00:00')), 3);
});
test('U-13 computeAchievements: пороговые значения', () => {
  const pet = { ...c.DEFAULT_PET, totalStudySec: 60, sessionsDone: 10, level: 5, fedCount: 10 };
  const stats = { '2026-12-02': { total: 3600, sessions: 3, distractions: 0, earlySession: true } };
  const got = c.computeAchievements({ pet, stats, settings: S() });
  for (const id of ['first_minute', 'first_session', 'goal_day', 'hour_day', 'sessions10', 'level5', 'early_bird', 'iron_focus', 'caring'])
    assert.ok(got.has(id), id);
  assert.ok(!got.has('sessions50'));
  assert.ok(!got.has('total10h'));
});
test('U-14 computeAchievements: попытка отвлечься лишает «Железной концентрации»', () => {
  const stats = { '2026-12-02': { total: 600, sessions: 3, distractions: 1 } };
  assert.ok(!c.computeAchievements({ pet: { ...c.DEFAULT_PET }, stats, settings: S() }).has('iron_focus'));
});
test('U-15 xpForLevel: 30 мин для 1-го уровня, рост на 10 мин', () => {
  assert.deepEqual([1, 2, 5, 9].map(c.xpForLevel), [30, 40, 70, 110]);
});
test('U-16 formatDuration и formatClock', () => {
  assert.equal(c.formatDuration(0), '0 мин');
  assert.equal(c.formatDuration(59), '< 1 мин');
  assert.equal(c.formatDuration(3725), '1 ч 2 мин');
  assert.equal(c.formatDuration(3725, { short: true }), '1 ч 2 м');
  assert.equal(c.formatDuration(-5), '0 мин');
  assert.equal(c.formatClock(25 * 60000), '25:00');
  assert.equal(c.formatClock(59001), '01:00');
  assert.equal(c.formatClock(-1), '00:00');
});
test('U-17 plural: русские формы числительных', () => {
  const f = (n) => c.plural(n, 'минута', 'минуты', 'минут');
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 111, 101].map(f),
    ['минута', 'минуты', 'минут', 'минут', 'минут', 'минута', 'минуты', 'минут', 'минут', 'минута']);
});
test('U-18 timerLeft: idle, пауза, истёкший таймер', () => {
  assert.equal(c.timerLeft({ mode: 'idle' }), 0);
  assert.equal(c.timerLeft({ mode: 'focus', paused: true, pausedLeft: 1234 }), 1234);
  assert.equal(c.timerLeft({ mode: 'focus', endsAt: 1000 }, 5000), 0);
  assert.equal(c.timerLeft({ mode: 'break', endsAt: 9000 }, 5000), 4000);
});
test('U-19 petMoodState: приоритет состояний', () => {
  const now = at('2026-12-02T14:00:00').getTime();
  const p = { ...c.DEFAULT_PET };
  assert.equal(c.petMoodState({ ...p, lastFed: now - 1000 }, { now }), 'excited');
  assert.equal(c.petMoodState(p, { now, studying: true }), 'focus');
  assert.equal(c.petMoodState({ ...p, satiety: 10 }, { now }), 'hungry');
  assert.equal(c.petMoodState({ ...p, mood: 20 }, { now }), 'sad');
  assert.equal(c.petMoodState(p, { now: at('2026-12-02T23:00:00').getTime() }), 'sleepy');
  assert.equal(c.petMoodState(p, { now }), 'happy');
  assert.equal(c.petMoodState({ ...p, mood: 50 }, { now }), 'calm');
});
test('U-20 escapeHtml экранирует спецсимволы', () => {
  assert.equal(c.escapeHtml(`<img src=x onerror="a('1')">&`), '&lt;img src=x onerror=&quot;a(&#39;1&#39;)&quot;&gt;&amp;');
});
test('U-21 lastDays и dayKey: 7 дней по порядку, переход через месяц', () => {
  assert.deepEqual(c.lastDays(3, at('2026-12-01T10:00:00')), ['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.equal(c.lastDays(30).length, 30);
});
test('U-22 sha256: известный хеш PIN-кода', async () => {
  assert.equal(await c.sha256('1234'), '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4');
});
