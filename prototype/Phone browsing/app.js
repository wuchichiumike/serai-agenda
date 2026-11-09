'use strict';
/* ========= utils ========= */
const KEY = 'dsh-planner-proto-v2';
const $ = (s, r = document) => r.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ym = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dow = d => d.getDay(); // 0 = Sunday（每周从周日开始）
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const WD = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WD_CN = ['日', '一', '二', '三', '四', '五', '六'];
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HOURS = Array.from({ length: 20 }, (_, i) => i + 5); // 5..24
const range = n => Array.from({ length: n }, (_, i) => i);

/* ========= icons (outline, matching the paper template order) ========= */
const svg = inner => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const face = mouth => svg(`<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r=".7" fill="currentColor"/><circle cx="15" cy="10" r=".7" fill="currentColor"/>${mouth}`);
const MOODS = [
  face('<path d="M7.8 13.5h8.4a4.2 4.2 0 0 1-8.4 0z"/>'),
  face('<path d="M8.5 14.5q3.5 3 7 0"/>'),
  face('<path d="M9 15.2h6"/>'),
  face('<path d="M8.5 16.5q3.5-3 7 0"/>'),
  svg('<circle cx="12" cy="12" r="9"/><path d="M7.5 8.2l2.6 1.1M16.5 8.2l-2.6 1.1"/><circle cx="9" cy="10.8" r=".7" fill="currentColor"/><circle cx="15" cy="10.8" r=".7" fill="currentColor"/><path d="M8.5 16.4l7-1.6"/>'),
];
const cloudPath = '<path d="M7 18h10a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6-1A4 4 0 0 0 7 18z"/>';
const WEATHER = [
  svg('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>'),
  svg('<circle cx="9" cy="8" r="3"/><path d="M9 2.5v1M3.5 8h1M5 4l.8.8M13 4l-.8.8"/><path d="M9 20h8a3 3 0 0 0 .3-6 4.2 4.2 0 0 0-8-.8A3.4 3.4 0 0 0 9 20z" fill="var(--card)"/>'),
  svg(cloudPath),
  svg('<path d="M7 14h10a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6-1A4 4 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>'),
  svg('<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M10 4.5l2 1.5 2-1.5M10 19.5l2-1.5 2 1.5"/>'),
];
const MOOD_CN = ['开心', '不错', '一般', '低落', '烦躁'];
const WEATHER_CN = ['晴', '多云', '阴', '雨', '雪'];

/* ========= state ========= */
const blankList = n => range(n).map(() => ({ t: '', done: false }));
const blankTravel = n => range(n).map(() => ({ city: '', what: '', done: false }));
const NEW_ITEM = { list: () => ({ t: '', done: false }), travel: () => ({ city: '', what: '', done: false }), reading: () => ({ title: '', author: '', rate: 0, note: '' }), movie: () => ({ t: '', rate: 0 }) };
const newProject = (title = '') => ({ id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title, priority: 'B', date: '', mood: -1, goals: '', summary: '', groups: [blankList(5), blankList(5), blankList(5)], week: range(7).map(() => false) });
function seed() {
  const t = new Date();
  const S = { days: {}, months: {}, projects: [], yearly: {}, cards: {}, review: {} };
  const put = (off, hours, extra = {}) => { S.days[ymd(addDays(t, off))] = { hours, grid: '', summary: '', mood: -1, weather: -1, ...extra }; };
  put(0, { 8: '晨跑 5km', 9: '组会：汇报本周进度', 10: '写论文 Section 3', 11: '写论文 Section 3', 14: '实验数据整理', 19: '和朋友吃饭' }, { mood: 1, weather: 1, grid: '今天重点：\n· Section 3 初稿\n· 数据表交给导师', summary: '' });
  put(1, { 9: '课程：结构动力学', 15: '和导师 1:1', 20: '读书 1 小时' });
  put(2, { 10: '牙医预约', 16: '健身' });
  put(-1, { 9: '课程：有限元', 13: '图书馆', 21: '复盘本周' }, { mood: 0, weather: 0, summary: '效率不错，完成了文献综述。' });
  put(5, { 10: '周末市集', 18: '家庭聚餐' });
  S.months[ym(t)] = {
    todos: [{ t: '交项目中期报告', done: false }, { t: '续签健身卡', done: true }, { t: '订下月机票', done: false }],
    habits: [{ name: '早起', days: [1, 2, 3, 5, 6, 8] }, { name: '阅读', days: [1, 3, 4, 7] }],
    money: { income: '', expense: '', balance: '', saving: '' }, rate: 0,
  };
  const p1 = newProject('论文投稿');
  Object.assign(p1, { priority: 'A', date: ymd(addDays(t, 30)), mood: 1, goals: '完成初稿并投稿到期刊\n图表全部重绘', summary: '' });
  p1.groups[0] = ['文献综述', '方法章节', '实验章节', '结论', '摘要'].map((x, i) => ({ t: x, done: i < 2 }));
  p1.groups[1] = ['图 1-3 重绘', '表格统一格式', '', '', ''].map(x => ({ t: x, done: false }));
  p1.week = [false, true, false, true, false, true, false];
  const p2 = newProject('搬家');
  Object.assign(p2, { priority: 'C', date: ymd(addDays(t, 60)) });
  S.projects = [p1, p2];
  const y = t.getFullYear();
  S.yearly[y] = { rate: 0, notes: '',
    wish: [{ t: '学会游泳', done: true }, { t: '发表一篇论文', done: false }, { t: '跑一次半马', done: false }, ...blankList(3)],
    travel: [{ city: '京都', what: '秋', done: true }, { city: '大理', what: '洱海骑行', done: true }, { city: '冰岛', what: '看极光', done: false }, ...blankTravel(3)],
    shopping: [{ t: '降噪耳机', done: true }, { t: '新跑鞋', done: false }, ...blankList(4)] };
  S.cards[y] = {
    reading: [{ title: '置身事内', author: '兰小欢', rate: 4, note: '地方政府与经济发展的关系讲得很清楚。' }, { title: '额尔古纳河右岸', author: '迟子建', rate: 5, note: '' }, NEW_ITEM.reading()],
    movies: [{ t: '花样年华', rate: 5 }, { t: '沙丘 2', rate: 4 }, { t: '完美的日子', rate: 4 }, ...range(4).map(NEW_ITEM.movie)] };
  return S;
}
let state;
try { state = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { state = seed(); }
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

/* 手机版 UI 状态 */
const ui = { view: 'day', cursor: new Date(), project: state.projects[0]?.id || null, chatOpen: false, monthSel: null, dayCompact: false, cardsTab: 0, calYear: Math.min(2028, Math.max(2026, new Date().getFullYear())) };

const getDay = (key, create = false) => {
  let d = state.days[key];
  if (!d && create) d = state.days[key] = { hours: {}, grid: '', summary: '', mood: -1, weather: -1 };
  return d || { hours: {}, grid: '', summary: '', mood: -1, weather: -1 };
};
const getMonth = key => state.months[key] ||= { todos: [], habits: [{ name: '', days: [] }, { name: '', days: [] }], money: { income: '', expense: '', balance: '', saving: '' }, rate: 0 };
const getYearly = y => state.yearly[y] ||= { rate: 0, wish: blankList(8), travel: blankTravel(6), shopping: blankList(6), notes: '' };
const getCards = y => state.cards[y] ||= { reading: range(3).map(NEW_ITEM.reading), movies: range(7).map(NEW_ITEM.movie) };
const getReview = y => state.review[y] ||= { sentence: '', rate: 0, moments: '' };
/* This Year 的三个计数只读，从当年清单自动统计 */
function yearStats(y) {
  const C = getCards(y), Y = getYearly(y);
  const cities = new Set(Y.travel.filter(t => t.done && t.city.trim()).map(t => t.city.trim()));
  return { books: C.reading.filter(r => r.title.trim()).length, cities: cities.size, movies: C.movies.filter(m => m.t.trim()).length, cityList: [...cities] };
}
const dayHasContent = key => { const d = state.days[key]; return !!d && (Object.values(d.hours).some(Boolean) || d.grid || d.summary); };

/* path setter used by data-bind inputs: "day:2026-11-03:hours.9" etc. */
function rootFor(scope, key) {
  if (scope === 'day') return getDay(key, true);
  if (scope === 'month') return getMonth(key);
  if (scope === 'project') return state.projects.find(p => p.id === key);
  if (scope === 'yearly') return getYearly(key);
  if (scope === 'cards') return getCards(key);
  if (scope === 'review') return getReview(key);
}
function setPath(bind, value) {
  const [scope, key, path] = bind.split('|');
  let o = rootFor(scope, key);
  const parts = path.split('.');
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
  const last = parts[parts.length - 1];
  if (typeof o[last] === 'number' && typeof value !== 'number') value = Number(value);
  o[last] = value;
  save();
}
function getPath(bind) {
  const [scope, key, path] = bind.split('|');
  return path.split('.').reduce((o, k) => o?.[k], rootFor(scope, key));
}

/* small render helpers */
const diamonds = (bind, val) => `<span class="diamonds">${range(5).map(i => `<button data-act="rate" data-bind="${bind}" data-v="${i + 1}" class="${i < val ? 'on' : ''}" title="${i + 1}">${i < val ? '◆' : '◇'}</button>`).join('')}</span>`;
const iconRow = (bind, val, icons, names) => `<div class="icon-row">${icons.map((ic, i) => `<button class="icon-btn ${val === i ? 'on' : ''}" data-act="pick" data-bind="${bind}" data-v="${i}" title="${names[i]}">${ic}</button>`).join('')}</div>`;
const weekdays = (activeIdx, bindPrefix) => `<div class="weekdays">${WD.map((w, i) => {
  const on = Array.isArray(activeIdx) ? activeIdx[i] : activeIdx === i;
  return bindPrefix ? `<span class="${on ? 'on' : ''}" data-act="toggle" data-bind="${bindPrefix}.${i}" style="cursor:pointer">${w}</span>` : `<span class="${on ? 'on' : ''}">${w}</span>`;
}).join('')}</div>`;
const listRows = (bindBase, list, ph = '') => `<div class="todo-list">${list.map((it, i) => `
  <div class="todo ${it.done ? 'done' : ''}">
    <input type="checkbox" ${it.done ? 'checked' : ''} data-bind="${bindBase}.${i}.done">
    <input type="text" value="${esc(it.t)}" placeholder="${ph}" data-bind="${bindBase}.${i}.t">
    <button class="x" data-act="del-item" data-bind="${bindBase}" data-i="${i}">✕</button>
  </div>`).join('')}
  <button class="add-row" data-act="add-item" data-tpl="list" data-bind="${bindBase}">＋ 添加</button></div>`;
const travelRows = (bindBase, list) => `<div class="todo-list">${list.map((it, i) => `
  <div class="todo travel ${it.done ? 'done' : ''}">
    <input type="checkbox" ${it.done ? 'checked' : ''} data-bind="${bindBase}.${i}.done" title="勾选 = 已去过">
    <input type="text" class="city" value="${esc(it.city)}" placeholder="城市" data-bind="${bindBase}.${i}.city">
    <span class="sep">·</span>
    <input type="text" value="${esc(it.what)}" placeholder="做的事" data-bind="${bindBase}.${i}.what">
    <button class="x" data-act="del-item" data-bind="${bindBase}" data-i="${i}">✕</button>
  </div>`).join('')}
  <button class="add-row" data-act="add-item" data-tpl="travel" data-bind="${bindBase}">＋ 添加</button></div>`;
/* ========= mobile views =========
 * 数据结构、data-bind 约定和 agent 逻辑与桌面原型（../app.js）完全一致，
 * 这里只重写版面：单列、底部 tab、Agent 为底部抽屉。 */
const views = {};
const delBtn = (bind, i) => `<button class="x" data-act="del-item" data-bind="${bind}" data-i="${i}" aria-label="删除">✕</button>`;
const dotsFor = n => `<span class="dots">${'<i></i>'.repeat(Math.min(n, 3))}</span>`;
const filledCount = k => { const dd = state.days[k]; return dd ? Object.values(dd.hours).filter(Boolean).length : 0; };
const relName = k => ({ 0: '今天', 1: '明天', 2: '后天', '-1': '昨天', '-2': '前天' }[Math.round((parseYmd(k) - parseYmd(ymd(new Date()))) / 864e5)] || '');

views.day = () => {
  const d = ui.cursor, key = ymd(d), day = getDay(key), today = ymd(new Date());
  const isToday = key === today, nowH = new Date().getHours();
  const b = p => `day|${key}|${p}`;
  const sun = addDays(d, -dow(d));
  const hours = ui.dayCompact ? HOURS.filter(h => day.hours[h]) : HOURS;
  return `
  <div class="day-head">
    <div class="date-big"><span class="label">DATE</span>${pad(d.getMonth() + 1)}.${pad(d.getDate())}</div>
    <div class="rel"><b>${relName(key) || '周' + WD_CN[dow(d)]}</b>${relName(key) ? '周' + WD_CN[dow(d)] + ' · ' : ''}${d.getFullYear()}</div>
  </div>
  <div class="week">${range(7).map(i => {
    const x = addDays(sun, i), k = ymd(x);
    return `<button data-act="goto-day" data-date="${k}" class="${k === key ? 'cur' : ''} ${k === today ? 'today' : ''}">
      <span class="w">${WD_CN[i]}</span><b>${x.getDate()}</b>${dotsFor(filledCount(k))}</button>`;
  }).join('')}</div>
  <div class="sheet moodbar">
    <div class="row"><span>心情</span>${iconRow(b('mood'), day.mood, MOODS, MOOD_CN)}</div>
    <div class="row"><span>天气</span>${iconRow(b('weather'), day.weather, WEATHER, WEATHER_CN)}</div>
  </div>
  <div class="sheet">
    <div class="sheet-title">时间轴
      <span class="seg"><button data-act="day-compact" data-v="0" class="${ui.dayCompact ? '' : 'on'}">全部</button><button data-act="day-compact" data-v="1" class="${ui.dayCompact ? 'on' : ''}">已填</button></span>
    </div>
    <div class="hours">${hours.map(h => `
      <div class="hour ${day.hours[h] ? 'filled' : ''} ${isToday && nowH === h ? 'now' : ''}" data-hour="${h}">
        <span class="h">${h}</span>
        <input value="${esc(day.hours[h] || '')}" data-bind="${b('hours.' + h)}" enterkeyhint="next" autocomplete="off">
      </div>`).join('') || '<div class="empty">这一天还没有安排 · 切到「全部」填写，或问问 ✦ 助手</div>'}
    </div>
  </div>
  <div class="sheet">
    <div class="sheet-title"><span></span><span class="muted">方格区</span></div>
    <textarea class="free gridpaper gridbox" data-bind="${b('grid')}" placeholder="自由书写…">${esc(day.grid)}</textarea>
  </div>
  <div class="sheet">
    <div class="sheet-title">今日小结</div>
    <textarea class="free lined" rows="4" data-bind="${b('summary')}" placeholder="今天过得怎么样？">${esc(day.summary)}</textarea>
  </div>`;
};

views.month = () => {
  const d = ui.cursor, mk = ym(d), m = getMonth(mk), today = ymd(new Date());
  const first = new Date(d.getFullYear(), d.getMonth(), 1), start = addDays(first, -dow(first));
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((dow(first) + daysInMonth) / 7);
  const sel = ui.monthSel && ui.monthSel.startsWith(mk) ? ui.monthSel : (today.startsWith(mk) ? today : `${mk}-01`);
  const b = p => `month|${mk}|${p}`;
  const cells = range(weeks * 7).map(i => {
    const x = addDays(start, i), k = ymd(x);
    return `<button class="mcell ${x.getMonth() !== d.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''} ${k === sel ? 'sel' : ''}" data-act="month-sel" data-date="${k}">
      <span class="n">${x.getDate()}</span>${dotsFor(filledCount(k))}</button>`;
  }).join('');
  const evs = Object.entries(state.days[sel]?.hours || {}).filter(([, v]) => v).sort((a, b) => a[0] - b[0]);
  const sd = parseYmd(sel);
  const todayN = today.startsWith(mk) ? new Date().getDate() : -1;
  const habit = (hb, i) => `
    <div class="sheet">
      <div class="habit-head"><span class="sheet-title" style="margin:0">Habit</span><input class="habit-name" value="${esc(hb.name)}" data-bind="${b(`habits.${i}.name`)}" placeholder="习惯名称"><span class="muted">${hb.days.length}/${daysInMonth}</span></div>
      <div class="habit-dots">${range(daysInMonth).map(n => `<button class="${hb.days.includes(n + 1) ? 'on' : ''} ${n + 1 === todayN ? 'today' : ''}" data-act="habit" data-bind="${b(`habits.${i}.days`)}" data-v="${n + 1}">${n + 1}</button>`).join('')}</div>
      <div class="progress"><i style="width:${Math.round(hb.days.length / daysInMonth * 100)}%"></i></div>
    </div>`;
  const todoDone = m.todos.filter(t => t.done).length;
  return `
  <div class="sheet">
    <div class="sheet-title">${MONTH_EN[d.getMonth()]} <span class="muted">${d.getFullYear()} · 点日期看安排</span></div>
    <div class="mgrid">${WD_CN.map(w => `<div class="wd">${w}</div>`).join('')}${cells}</div>
    <div class="agenda">
      <div class="agenda-h"><b>${sd.getMonth() + 1}月${sd.getDate()}日 周${WD_CN[dow(sd)]} ${relName(sel) ? `<span class="muted">${relName(sel)}</span>` : ''}</b>
        <button class="link" data-act="goto-day" data-date="${sel}">打开日计划 ›</button></div>
      ${evs.length ? evs.map(([h, v]) => `<div class="ev"><span class="t">${h}:00</span><span>${esc(v)}</span></div>`).join('') : '<div class="muted" style="padding:6px 0">没有安排</div>'}
    </div>
  </div>
  <div class="sheet gridpaper" style="background-color:var(--card)">
    <div class="sheet-title">TO DO LIST <span class="muted">${todoDone}/${m.todos.length}</span></div>
    ${listRows(b('todos'), m.todos)}
  </div>
  ${m.habits.map(habit).join('')}
  <div class="sheet">
    <div class="sheet-title">碎银几两 ${diamonds(b('rate'), m.rate)}</div>
    <div class="money">
      <label>总收入<input inputmode="decimal" value="${esc(m.money.income)}" data-bind="${b('money.income')}"></label>
      <label>月结余<input inputmode="decimal" value="${esc(m.money.balance)}" data-bind="${b('money.balance')}"></label>
      <label>总支出<input inputmode="decimal" value="${esc(m.money.expense)}" data-bind="${b('money.expense')}"></label>
      <label>总存款<input inputmode="decimal" value="${esc(m.money.saving)}" data-bind="${b('money.saving')}"></label>
    </div>
  </div>`;
};
views.project = () => {
  const p = state.projects.find(x => x.id === ui.project) || state.projects[0];
  const chips = `<div class="chips-scroll">${state.projects.map(x => {
    const all = x.groups.flat().filter(i => i.t), done = all.filter(i => i.done).length;
    return `<button class="pchip ${p && x.id === p.id ? 'active' : ''}" data-act="pick-project" data-id="${x.id}">
      <div class="pt">${esc(x.title || '未命名项目')}</div><div class="pm">${x.priority} · ${done}/${all.length}${x.date ? ' · ' + x.date.slice(5).replace('-', '/') : ''}</div></button>`;
  }).join('')}<button class="pchip add" data-act="new-project">＋ 新建</button></div>`;
  if (!p) return `${chips}<div class="sheet empty">还没有项目</div>`;
  const b = path => `project|${p.id}|${path}`;
  const all = p.groups.flat().filter(i => i.t), done = all.filter(i => i.done).length;
  const group = (g, gi) => `<div class="group"><div class="group-num">${gi + 1}</div>${g.map((it, i) => `
    <div class="bullet ${it.done ? 'done' : ''}">
      <button class="pt-dot ${it.done ? 'on' : ''}" data-act="toggle" data-bind="${b(`groups.${gi}.${i}.done`)}" aria-label="完成"></button>
      <input value="${esc(it.t)}" data-bind="${b(`groups.${gi}.${i}.t`)}">
    </div>`).join('')}</div>`;
  return `
  ${chips}
  <div class="sheet">
    <div class="proj-top">${iconRow(b('mood'), p.mood, MOODS, MOOD_CN)}<span class="lbl">Project</span></div>
    <input class="title-input" value="${esc(p.title)}" data-bind="${b('title')}" placeholder="项目名称">
    <div class="proj-meta">
      <button class="prio" data-act="cycle-prio">Priority ${p.priority}</button>
      <label class="muted">Date <input type="date" class="meta-input" value="${p.date}" data-bind="${b('date')}"></label>
    </div>
    <div class="progress"><i style="width:${all.length ? Math.round(done / all.length * 100) : 0}%"></i></div>
    <div class="muted" style="margin-top:4px">已完成 ${done} / ${all.length}</div>
  </div>
  <div class="sheet">${p.groups.map(group).join('')}</div>
  <div class="sheet"><div class="sheet-title">事项目标</div>
    <textarea class="free lined" rows="4" data-bind="${b('goals')}">${esc(p.goals)}</textarea></div>
  <div class="sheet"><div class="sheet-title">事项小结</div>
    <textarea class="free lined" rows="3" data-bind="${b('summary')}">${esc(p.summary)}</textarea></div>
  <div class="sheet"><div class="sheet-title">本周推进 <span class="muted">点击标记</span></div>
    <div style="display:flex;justify-content:space-between">${weekdays(p.week, b('week'))}</div></div>
  <button class="danger" data-act="del-project">删除这个项目</button>`;
};

views.yearly = () => {
  const y = ui.cursor.getFullYear(), Y = getYearly(y), b = p => `yearly|${y}|${p}`;
  const done = l => l.filter(i => i.done).length, filled = l => l.filter(i => (i.t ?? i.city).trim()).length;
  return `
  <div class="head-row"><div class="date-big"><span class="label">YEARLY PLAN</span>${y}</div>${diamonds(b('rate'), Y.rate)}</div>
  <div class="sheet"><div class="sheet-title">心愿清单 <span class="muted">${done(Y.wish)} / ${filled(Y.wish)} 已实现</span></div>
    ${listRows(b('wish'), Y.wish, '今年想做成的事')}</div>
  <div class="sheet"><div class="sheet-title">旅行清单 <span class="muted">勾选 = 已去过</span></div>${travelRows(b('travel'), Y.travel)}</div>
  <div class="sheet"><div class="sheet-title">购物清单</div>${listRows(b('shopping'), Y.shopping, '想买的东西')}</div>
  <div class="sheet dotgrid" style="background-color:var(--card)">
    <textarea class="free" style="min-height:140px" data-bind="${b('notes')}" placeholder="点阵区 · 随手记">${esc(Y.notes)}</textarea>
  </div>`;
};

views.cards = () => {
  const y = ui.cursor.getFullYear(), C = getCards(y), b = p => `cards|${y}|${p}`;
  const nb = C.reading.filter(r => r.title.trim()).length, nm = C.movies.filter(m => m.t.trim()).length;
  const tab = `<div class="seg full"><button data-act="cards-tab" data-v="0" class="${ui.cardsTab ? '' : 'on'}">📎 阅读卡 · ${nb}</button><button data-act="cards-tab" data-v="1" class="${ui.cardsTab ? 'on' : ''}">🎬 电影卡 · ${nm}</button></div>`;
  if (!ui.cardsTab) return `${tab}
  <div class="sheet">
    ${C.reading.map((r, i) => `
      <div class="read-card">
        <div class="rc-top"><div>
          <input value="${esc(r.title)}" data-bind="${b(`reading.${i}.title`)}" placeholder="书名">
          <input class="sub" value="${esc(r.author)}" data-bind="${b(`reading.${i}.author`)}" placeholder="作者 / 备注">
        </div>${delBtn(b('reading'), i)}</div>
        ${diamonds(b(`reading.${i}.rate`), r.rate)}
        <textarea class="free dotgrid" data-bind="${b(`reading.${i}.note`)}" placeholder="摘录、想法…">${esc(r.note)}</textarea>
      </div>`).join('')}
    <button class="add-row" data-act="add-item" data-tpl="reading" data-bind="${b('reading')}">＋ 添加一本书</button>
  </div>`;
  return `${tab}
  <div class="sheet">
    ${C.movies.map((m, i) => `
      <div class="media-row">
        <input value="${esc(m.t)}" data-bind="${b(`movies.${i}.t`)}" placeholder="电影名">
        ${diamonds(b(`movies.${i}.rate`), m.rate)}${delBtn(b('movies'), i)}
      </div>`).join('')}
    <button class="add-row" data-act="add-item" data-tpl="movie" data-bind="${b('movies')}">＋ 添加一部电影</button>
  </div>`;
};

views.review = () => {
  const y = ui.cursor.getFullYear(), R = getReview(y), b = p => `review|${y}|${p}`, st = yearStats(y);
  const counter = (n, cap, unit, from, tab, src) => `<button class="sheet counter" data-act="goto-view" data-view="${from}" data-tab="${tab}">
    <div class="num">${n}</div><div class="cap">${cap} · ${unit}</div><div class="src">${src} ›</div></button>`;
  return `
  <div class="head-row"><div class="date-big"><span class="label">THIS YEAR</span>${y}</div></div>
  <div class="sheet"><div class="sheet-title">给今年的一句话</div>
    <textarea class="free lined" rows="2" data-bind="${b('sentence')}">${esc(R.sentence)}</textarea></div>
  <div class="counters">
    ${counter(st.books, '书本阅读', '本', 'cards', 0, '阅读卡')}
    ${counter(st.cities, '走过城市', '个', 'yearly', '', '旅行清单')}
    ${counter(st.movies, '观看电影', '部', 'cards', 1, '电影卡')}
  </div>
  <div class="muted" style="text-align:center;margin-top:-6px">${st.cityList.length ? esc(st.cityList.join(' · ')) : '计数自动统计，不可手动修改'}</div>
  <div class="sheet"><div class="sheet-title">难忘的瞬间 ${diamonds(b('rate'), R.rate)}</div>
    <textarea class="free" style="min-height:220px" data-bind="${b('moments')}">${esc(R.moments)}</textarea></div>
  <div class="quote">写一本属于自己的书<br>我是作者，也是读者</div>`;
};

views.calendar = () => {
  const today = ymd(new Date()), y = ui.calYear;
  return `
  <div class="seg full">${[2026, 2027, 2028].map(x => `<button data-act="cal-year" data-v="${x}" class="${x === y ? 'on' : ''}">${x}</button>`).join('')}</div>
  <div class="months12">${range(12).map(m => {
    const first = new Date(y, m, 1), off = dow(first), n = new Date(y, m + 1, 0).getDate();
    return `<div class="mini"><button class="mini-t" data-act="goto-month" data-date="${y}-${pad(m + 1)}-01">${m + 1}月<span>${MONTH_EN[m].slice(0, 3)} ›</span></button>
      <div class="mini-g">${WD_CN.map(w => `<span class="w">${w}</span>`).join('')}${'<span></span>'.repeat(off)}${range(n).map(i => {
        const k = `${y}-${pad(m + 1)}-${pad(i + 1)}`;
        return `<span class="d ${dayHasContent(k) ? 'has' : ''} ${k === today ? 'today' : ''}" data-act="goto-day" data-date="${k}">${i + 1}</span>`;
      }).join('')}</div></div>`;
  }).join('')}</div>`;
};
/* ========= render & nav ========= */
const TITLES = { day: '日计划', month: '月计划', project: 'Project', yearly: 'Yearly Plan', cards: '阅读 / 电影', review: 'This Year', calendar: '三年年历' };
const viewEl = $('#view');
function render(dir = 0) {
  const v = ui.view, d = ui.cursor;
  let t = TITLES[v], s = '';
  if (v === 'day') { t = `${d.getMonth() + 1}月${d.getDate()}日`; s = `${d.getFullYear()} · 周${WD_CN[dow(d)]}`; }
  else if (v === 'month') { t = `${d.getFullYear()}年${d.getMonth() + 1}月`; s = 'MONTHLY PLAN'; }
  else if (['yearly', 'cards', 'review'].includes(v)) s = `${d.getFullYear()}`;
  else if (v === 'project') s = `${state.projects.length} 个项目`;
  else if (v === 'calendar') s = '2026 — 2028';
  $('#crumbsT').textContent = t; $('#crumbsS').textContent = s;
  $('#crumbs').classList.toggle('pickable', v === 'day' || v === 'month');
  $('#datePick').value = ymd(d);
  $('#todayBtn').textContent = v === 'day' ? '今天' : v === 'month' ? '本月' : '今年';
  $('.topbar').classList.toggle('no-nav', ['calendar', 'project'].includes(v));
  viewEl.innerHTML = views[v]();
  const tab = ['cards', 'review', 'calendar'].includes(v) ? 'more' : v;
  document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === tab));
  document.querySelectorAll('#more .more-list button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  if (dir) { viewEl.classList.remove('swipe-l', 'swipe-r'); void viewEl.offsetWidth; viewEl.classList.add(dir > 0 ? 'swipe-l' : 'swipe-r'); }
}
const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' });
function scrollToNow() {
  const el = document.querySelector('.hour.now');
  if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
}
function setView(v) {
  ui.view = v; render(); toTop();
  if (v === 'day' && ymd(ui.cursor) === ymd(new Date())) scrollToNow();
}
function shift(n) {
  const d = new Date(ui.cursor);
  if (ui.view === 'day') d.setDate(d.getDate() + n);
  else if (ui.view === 'month') { d.setDate(1); d.setMonth(d.getMonth() + n); ui.monthSel = null; }
  else d.setFullYear(d.getFullYear() + n);
  ui.cursor = d; render(n);
  if (ui.view !== 'day') toTop();
}
function goDay(key, flashHours = []) {
  ui.view = 'day'; ui.cursor = parseYmd(key); render(); toTop();
  flashHours.forEach(h => { const el = document.querySelector(`.hour[data-hour="${h}"]`); if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } });
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800); }

/* ========= sheets ========= */
const lock = () => document.body.classList.toggle('lock', $('#more').classList.contains('show') || $('#chat').classList.contains('show'));
function openMore() { $('#more').classList.add('show'); $('#moreScrim').classList.add('show'); lock(); }
function closeMore() { $('#more').classList.remove('show'); $('#moreScrim').classList.remove('show'); lock(); }
function openChat() { ui.chatOpen = true; $('#chat').classList.add('show'); $('#chatScrim').classList.add('show'); $('#fab').classList.add('hide'); lock(); renderChat(); }
function closeChat() { ui.chatOpen = false; $('#chat').classList.remove('show'); $('#chatScrim').classList.remove('show'); $('#fab').classList.remove('hide'); $('#chatText').blur(); lock(); }

/* ========= events ========= */
$('#tabbar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.view === 'more') return openMore();
  if (b.dataset.view === ui.view) return toTop();
  setView(b.dataset.view);
});
$('#more').addEventListener('click', e => { const b = e.target.closest('.more-list button'); if (b) { closeMore(); setView(b.dataset.view); } });
$('#moreScrim').onclick = closeMore;
$('#prevBtn').onclick = () => shift(-1);
$('#nextBtn').onclick = () => shift(1);
$('#todayBtn').onclick = () => { ui.cursor = new Date(); ui.monthSel = null; render(); toTop(); if (ui.view === 'day') scrollToNow(); };
$('#datePick').addEventListener('change', e => { if (!e.target.value) return; ui.cursor = parseYmd(e.target.value); ui.monthSel = e.target.value; render(); toTop(); });
$('#fab').onclick = openChat;
$('#closeChat').onclick = closeChat;
$('#chatScrim').onclick = closeChat;
$('#resetDemo').onclick = () => { if (confirm('清空当前数据并恢复示例？')) { state = seed(); save(); ui.project = state.projects[0]?.id; closeMore(); render(); toast('已恢复示例数据'); } };

viewEl.addEventListener('input', e => {
  const el = e.target, bind = el.dataset.bind; if (!bind) return;
  if (el.type === 'checkbox') return;
  if (/\|hours\.\d+$/.test(bind) && !el.value) {
    const [, key, path] = bind.split('|'); delete getDay(key, true).hours[path.split('.')[1]]; save();
  } else setPath(bind, el.value);
  el.closest('.hour')?.classList.toggle('filled', !!el.value);
});
viewEl.addEventListener('change', e => {
  const el = e.target;
  if (el.type === 'checkbox' && el.dataset.bind) { setPath(el.dataset.bind, el.checked); el.closest('.todo')?.classList.toggle('done', el.checked); }
});
/* 时间轴里按「下一项」跳到下一小时 */
viewEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || !e.target.closest('.hour')) return;
  e.preventDefault();
  const next = e.target.closest('.hour').nextElementSibling?.querySelector('input');
  next ? next.focus() : e.target.blur();
});
viewEl.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const { act, bind } = el.dataset, v = Number(el.dataset.v);
  switch (act) {
    case 'rate': setPath(bind, getPath(bind) === v ? 0 : v); break;
    case 'pick': setPath(bind, getPath(bind) === v ? -1 : v); break;
    case 'toggle': setPath(bind, !getPath(bind)); break;
    case 'habit': { const arr = getPath(bind); const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); save(); break; }
    case 'add-item': { const arr = getPath(bind); arr.push(NEW_ITEM[el.dataset.tpl || 'list']()); save(); render();
      viewEl.querySelector(`[data-bind^="${bind}.${arr.length - 1}."]:not([type=checkbox])`)?.focus(); return; }
    case 'del-item': getPath(bind).splice(Number(el.dataset.i), 1); save(); break;
    case 'goto-day': goDay(el.dataset.date); return;
    case 'goto-view': if (el.dataset.tab !== '') ui.cardsTab = Number(el.dataset.tab); setView(el.dataset.view); return;
    case 'goto-month': ui.view = 'month'; ui.cursor = parseYmd(el.dataset.date); ui.monthSel = null; render(); toTop(); return;
    case 'month-sel': { const k = el.dataset.date; ui.monthSel = k; if (k.slice(0, 7) !== ym(ui.cursor)) { ui.cursor = parseYmd(k); } break; }
    case 'day-compact': ui.dayCompact = v === 1; break;
    case 'cards-tab': ui.cardsTab = v; break;
    case 'cal-year': ui.calYear = v; break;
    case 'pick-project': ui.project = el.dataset.id; render(); toTop(); return;
    case 'new-project': { const p = newProject(''); state.projects.push(p); ui.project = p.id; save(); render(); toTop(); viewEl.querySelector('.title-input')?.focus(); return; }
    case 'del-project': if (!confirm('删除这个项目？')) return;
      state.projects = state.projects.filter(p => p.id !== ui.project); ui.project = state.projects[0]?.id || null; save(); render(); toTop(); return;
    case 'cycle-prio': { const p = state.projects.find(x => x.id === ui.project); p.priority = { A: 'B', B: 'C', C: 'A' }[p.priority]; save(); break; }
    default: return;
  }
  render();
});

/* 左右滑动切换 日 / 月 / 年（编辑时、横向滚动区内不触发） */
let sw = null;
viewEl.addEventListener('touchstart', e => {
  if (e.touches.length !== 1 || e.target.closest('.chips-scroll')) { sw = null; return; }
  sw = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
}, { passive: true });
viewEl.addEventListener('touchend', e => {
  if (!sw) return;
  const p = e.changedTouches[0], dx = p.clientX - sw.x, dy = p.clientY - sw.y, dt = Date.now() - sw.t; sw = null;
  if (dt > 600 || Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
  if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  if (['calendar', 'project'].includes(ui.view)) return;
  shift(dx < 0 ? 1 : -1);
}, { passive: true });
/* ========= mock agent =========
 * 原型中用本地规则模拟 agent。真实后端应返回同样结构的「变更提案」:
 *   { reply: string, ops: [{ type: 'add'|'mod'|'del'|'move'|'todo', date, hour, text, old, toDate, toHour }] }
 * 前端只负责展示 diff → 用户确认 → 应用 / 撤销。 */
const CN_D = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnNum(s) {
  if (/^\d+$/.test(s)) return +s;
  const m = s.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? CN_D[m[1]] : 1) * 10 + (m[2] ? CN_D[m[2]] : 0);
  return CN_D[s] ?? NaN;
}
const N = '(\\d{1,2}|[一二两三四五六七八九十]{1,3})';
const DATE_RE = new RegExp(`大后天|后天|明天|明日|今天|今日|今晚|昨天|(下|这|本)?(?:周|星期|礼拜)([一二三四五六日天])|${N}月${N}[日号]|(\\d{1,2})[/.](\\d{1,2})|${N}[日号]`);
const TIME_RE = new RegExp(`(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今晚)?\\s*(?:${N}\\s*[点时:：](半|\\d{2})?)`, 'g');

function parseDate(text) {
  const m = text.match(DATE_RE); if (!m) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const s = m[0];
  const rel = { 今天: 0, 今日: 0, 今晚: 0, 明天: 1, 明日: 1, 后天: 2, 大后天: 3, 昨天: -1 };
  let d;
  if (s in rel) d = addDays(t, rel[s]);
  else if (m[2]) { const target = '一二三四五六日天'.indexOf(m[2]); d = addDays(t, -((t.getDay() + 6) % 7) + Math.min(target, 6) + (m[1] === '下' ? 7 : 0)); }
  else if (m[3]) d = new Date(t.getFullYear(), cnNum(m[3]) - 1, cnNum(m[4]));
  else if (m[5]) d = new Date(t.getFullYear(), +m[5] - 1, +m[6]);
  else if (m[7]) d = new Date(t.getFullYear(), t.getMonth(), cnNum(m[7]));
  return d ? { key: ymd(d), raw: s } : null;
}
function parseTimes(text) {
  const out = []; let period = null;
  for (const m of text.matchAll(TIME_RE)) {
    let h = cnNum(m[2]); if (isNaN(h)) continue;
    period = m[1] || period;
    if (/下午|傍晚|晚上|今晚/.test(period || '') && h < 12) h += 12;
    if (period === '中午' && h < 5) h += 12;
    if (h === 0) h = 24;
    out.push({ h, raw: m[0], index: m.index });
  }
  return out;
}
const defaultDate = () => ui.view === 'day' ? ymd(ui.cursor) : ymd(new Date());
const fmtDate = k => { const d = parseYmd(k); const diff = Math.round((d - parseYmd(ymd(new Date()))) / 864e5); const rel = { 0: '今天', 1: '明天', 2: '后天', '-1': '昨天' }[diff]; return `${d.getMonth() + 1}/${d.getDate()} 周${WD_CN[dow(d)]}${rel ? `（${rel}）` : ''}`; };
function cleanContent(text, raws) {
  let s = text; raws.forEach(r => { s = s.replace(r, ' '); });
  s = s.replace(/(到|至|~|-|—)\s*(?=\s*$)/, '').replace(/^\s*(?:到|至|~|-|—)/, '');
  s = s.replace(/^[\s,，。:：、]*(?:帮我|请|给我)?(?:在|于)?(?:安排|添加|加上|加个|加|记一下|记录|提醒我|新增)?(?:一个|个)?[\s,，:：]*/, '');
  s = s.replace(/^\s*(?:到|至|~|-)\s*/, '').replace(/[\s,，。!！?？]+$/, '').trim();
  return s;
}
function similarity(a, b) { // longest common substring length
  let best = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (a[i + k] && a[i + k] === b[j + k]) k++; best = Math.max(best, k); }
  return best;
}
function findEntry(keyword, dateKey) {
  const keys = dateKey ? [dateKey] : range(21).map(i => ymd(addDays(new Date(), i - 3)));
  let best = null;
  for (const k of keys) for (const [h, v] of Object.entries(state.days[k]?.hours || {})) {
    if (!v) continue; const s = similarity(keyword, v);
    if (s >= 2 && (!best || s > best.s)) best = { date: k, hour: +h, text: v, s };
  }
  return best;
}
const hourLabel = h => `${h}:00`;
const listDay = key => {
  const e = Object.entries(state.days[key]?.hours || {}).filter(([, v]) => v).sort((a, b) => a[0] - b[0]);
  return e.length ? e.map(([h, v]) => `· ${hourLabel(h)}  ${v}`).join('\n') : '（没有安排）';
};
const at = (k, h) => state.days[k]?.hours?.[h] || '';

function agent(text) {
  const dt = parseDate(text), date = dt?.key || defaultDate();
  const times = parseTimes(text);
  const raws = [dt?.raw, ...times.map(t => t.raw)].filter(Boolean);

  if (/待办|todo/i.test(text)) {
    const t = text.replace(/^.*?(待办|todo)(事项)?[\s:：,，]*/i, '').replace(/[。.]$/, '').trim();
    if (!t) return { reply: '待办内容是什么？' };
    const mk = date.slice(0, 7);
    return { reply: `加到 ${+mk.slice(5)} 月的 TO DO LIST：`, ops: [{ type: 'todo', month: mk, text: t }] };
  }
  if (/有空|空闲|空档/.test(text)) {
    const free = range(15).map(i => i + 8).filter(h => !at(date, h));
    return { reply: `${fmtDate(date)} 8—22 点之间空闲的时段：\n${free.map(hourLabel).join('、') || '没有空档'}` };
  }
  if (/有什么|有啥|看看|查一下|安排了什么|什么安排/.test(text) && !times.length) {
    return { reply: `${fmtDate(date)} 的安排：\n${listDay(date)}` };
  }
  if (/清空|全部删除|取消所有|全部取消/.test(text)) {
    const ops = Object.entries(state.days[date]?.hours || {}).filter(([, v]) => v).map(([h, v]) => ({ type: 'del', date, hour: +h, text: v }));
    return ops.length ? { reply: `清空 ${fmtDate(date)} 的全部安排：`, ops } : { reply: `${fmtDate(date)} 本来就没有安排。` };
  }
  if (/删除|删掉|取消|去掉|不去了/.test(text)) {
    if (times.length) {
      const h = times[0].h, v = at(date, h);
      return v ? { reply: '删除这一项：', ops: [{ type: 'del', date, hour: h, text: v }] } : { reply: `${fmtDate(date)} ${hourLabel(h)} 没有安排。` };
    }
    const kw = cleanContent(text.replace(/删除|删掉|取消|去掉|不去了|的|安排|日程|那个/g, ''), raws);
    const hit = kw && findEntry(kw, dt?.key);
    return hit ? { reply: '找到这一项，确认删除？', ops: [{ type: 'del', date: hit.date, hour: hit.hour, text: hit.text }] } : { reply: `没找到和「${kw}」匹配的安排。` };
  }
  const moveVerb = /移到|挪到|改到|换到|调到|推迟|延后|往后推|提前|往前/;
  if (moveVerb.test(text)) {
    const idx = text.search(moveVerb), before = text.slice(0, idx), after = text.slice(idx);
    const sd = parseDate(before), st = parseTimes(before);
    let src = null;
    if (st.length) { const d0 = sd?.key || date, v = at(d0, st[0].h); if (v) src = { date: d0, hour: st[0].h, text: v }; }
    else {
      const kw = cleanContent(before.replace(/^把|的事情?|的$/g, ''), [sd?.raw].filter(Boolean)).replace(/^把/, '').replace(/的$/, '');
      src = kw ? findEntry(kw, sd?.key) : null;
    }
    if (!src) return { reply: '没找到要调整的那一项，可以说得具体些，例如「把今天9点的事移到10点」。' };
    let toDate = parseDate(after)?.key || src.date, toHour = parseTimes(after)[0]?.h ?? src.hour;
    const off = after.match(/(推迟|延后|往后推|提前|往前)\s*(\d+|[一二两三四五])?\s*个?(半)?小时/);
    if (off) { const n = off[2] ? cnNum(off[2]) : 1; toHour = src.hour + (/提前|往前/.test(off[1]) ? -n : n); }
    if (toHour < 5 || toHour > 24) return { reply: `目标时间 ${toHour} 点超出了 5—24 的时间轴。` };
    if (toDate === src.date && toHour === src.hour) return { reply: '时间没有变化。' };
    return { reply: '调整如下：', ops: [{ type: 'move', date: src.date, hour: src.hour, text: src.text, toDate, toHour, replaced: at(toDate, toHour) }] };
  }
  if (/改成|改为|换成/.test(text) && times.length) {
    const h = times[0].h, old = at(date, h);
    const nt = text.split(/改成|改为|换成/)[1].replace(/[。.!！]$/, '').trim();
    return old ? { reply: '修改内容：', ops: [{ type: 'mod', date, hour: h, old, text: nt }] } : { reply: `${fmtDate(date)} ${hourLabel(h)} 没有安排，要新增吗？` };
  }
  if (times.length) {
    const content = cleanContent(text, raws);
    if (!content) return { reply: '这个时间要安排什么内容？' };
    let hours = [times[0].h];
    if (times[1] && /到|至|~|-|—/.test(text.slice(times[0].index, times[1].index)) && times[1].h > times[0].h)
      hours = range(times[1].h - times[0].h).map(i => times[0].h + i);
    hours = hours.filter(h => h >= 5 && h <= 24);
    if (!hours.length) return { reply: '时间轴只覆盖 5—24 点。' };
    const ops = hours.map(h => at(date, h) ? { type: 'mod', date, hour: h, old: at(date, h), text: content } : { type: 'add', date, hour: h, text: content });
    const conflict = ops.some(o => o.type === 'mod');
    return { reply: conflict ? '注意：有时段已被占用，确认后会覆盖原内容。' : '准备添加：', ops };
  }
  return { reply: '这个原型只用本地规则模拟 agent，目前支持：\n· 新增：「明天下午3点和导师开会」「周五上午9点到11点写报告」\n· 修改：「把明天9点改成线上会议」\n· 移动：「把今天9点的事移到10点」「牙医预约推迟一小时」「把健身改到周六」\n· 删除：「删除牙医预约」「取消明天15点」\n· 查询：「明天有什么安排」「后天哪里有空」\n· 待办：「加个待办：买打印纸」\n接入真实 agent 后可以理解任意说法。' };
}
/* ========= chat UI（底部抽屉） ========= */
const chat = { msgs: [] };
const OP_TAG = { add: ['add', '新增'], mod: ['mod', '修改'], del: ['del', '删除'], move: ['mod', '移动'], todo: ['add', '待办'] };
function opHtml(o) {
  const [cls, name] = OP_TAG[o.type];
  let body;
  if (o.type === 'todo') body = esc(o.text);
  else if (o.type === 'move') body = `${esc(o.text)}<br><span class="old">${fmtDate(o.date)} ${hourLabel(o.hour)}</span> → <b>${fmtDate(o.toDate)} ${hourLabel(o.toHour)}</b>${o.replaced ? `<br><span class="muted">将覆盖：${esc(o.replaced)}</span>` : ''}`;
  else if (o.type === 'mod') body = `<span class="muted">${fmtDate(o.date)} ${hourLabel(o.hour)}</span><br><span class="old">${esc(o.old)}</span> → ${esc(o.text)}`;
  else body = `<span class="muted">${fmtDate(o.date)} ${hourLabel(o.hour)}</span><br>${o.type === 'del' ? `<span class="old">${esc(o.text)}</span>` : esc(o.text)}`;
  return `<div class="op"><span class="tag ${cls}">${name}</span><div>${body}</div></div>`;
}
function renderChat() {
  const body = $('#chatBody');
  body.innerHTML = chat.msgs.map((m, i) => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
    let h = m.text ? `<div class="msg bot">${esc(m.text)}</div>` : '';
    if (m.ops?.length) {
      const st = m.status || 'pending';
      h += `<div class="proposal ${st}">
        <div class="ph"><span>变更提案 · ${m.ops.length} 项</span><span>${{ pending: '待确认', applied: '已应用', discarded: '已放弃', undone: '已撤销' }[st]}</span></div>
        ${m.ops.map(opHtml).join('')}
        <div class="pa">${st === 'pending' ? `<button class="ghost" data-chat="discard" data-i="${i}">放弃</button><button class="primary" data-chat="apply" data-i="${i}">应用</button>`
          : st === 'applied' ? `<button class="ghost" data-chat="view" data-i="${i}">查看</button><button class="ghost" data-chat="undo" data-i="${i}">撤销</button>` : ''}</div>
      </div>`;
    }
    return h;
  }).join('') + (chat.typing ? '<div class="typing">助手正在思考…</div>' : '');
  body.scrollTop = body.scrollHeight;
}
function touchedDays(ops) { return [...new Set(ops.flatMap(o => o.type === 'todo' ? [] : o.type === 'move' ? [o.date, o.toDate] : [o.date]))]; }
function applyOps(m) {
  m.snapshot = { days: Object.fromEntries(touchedDays(m.ops).map(k => [k, JSON.stringify(state.days[k] ?? null)])), months: {} };
  for (const o of m.ops) {
    if (o.type === 'todo') { m.snapshot.months[o.month] ??= JSON.stringify(state.months[o.month] ?? null); getMonth(o.month).todos.push({ t: o.text, done: false }); continue; }
    const d = getDay(o.date, true);
    if (o.type === 'add' || o.type === 'mod') d.hours[o.hour] = o.text;
    if (o.type === 'del') delete d.hours[o.hour];
    if (o.type === 'move') { delete d.hours[o.hour]; getDay(o.toDate, true).hours[o.toHour] = o.text; }
  }
  m.status = 'applied'; save(); showResult(m); toast('已写入日程 · 可在助手里撤销');
}
function undoOps(m) {
  for (const [k, v] of Object.entries(m.snapshot.days)) { const x = JSON.parse(v); x ? state.days[k] = x : delete state.days[k]; }
  for (const [k, v] of Object.entries(m.snapshot.months)) { const x = JSON.parse(v); x ? state.months[k] = x : delete state.months[k]; }
  m.status = 'undone'; save(); render(); toast('已撤销');
}
/* 手机上抽屉会盖住页面：应用/查看时收起抽屉，让用户直接看到写入位置 */
function showResult(m) {
  closeChat();
  const o = m.ops[0];
  if (o.type === 'todo') { ui.view = 'month'; ui.cursor = parseYmd(o.month + '-01'); ui.monthSel = null; render(); toTop(); return; }
  const key = o.type === 'move' ? o.toDate : o.date;
  setTimeout(() => goDay(key, m.ops.filter(x => (x.type === 'move' ? x.toDate : x.date) === key).map(x => x.type === 'move' ? x.toHour : x.hour)), 120);
}
$('#chatBody').addEventListener('click', e => {
  const b = e.target.closest('[data-chat]'); if (!b) return;
  const m = chat.msgs[+b.dataset.i];
  ({ apply: () => applyOps(m), discard: () => { m.status = 'discarded'; }, undo: () => undoOps(m), view: () => showResult(m) })[b.dataset.chat]();
  renderChat();
});
function send(text) {
  text = text.trim(); if (!text) return;
  chat.msgs.push({ role: 'user', text }); chat.typing = true; renderChat();
  setTimeout(() => {
    chat.typing = false;
    const r = agent(text);
    chat.msgs.push({ role: 'bot', text: r.reply, ops: r.ops });
    renderChat();
  }, 450 + Math.random() * 400);
}
$('#chatForm').addEventListener('submit', e => { e.preventDefault(); send($('#chatText').value); $('#chatText').value = ''; });
$('#chatText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chatForm').requestSubmit(); } });
const CHIPS = ['明天下午4点和导师开会', '把今天9点的事移到10点', '牙医预约推迟一小时', '明天有什么安排', '后天哪里有空', '加个待办：买打印纸'];
$('#chips').innerHTML = CHIPS.map(c => `<button>${c}</button>`).join('');
$('#chips').addEventListener('click', e => { if (e.target.tagName === 'BUTTON') send(e.target.textContent); });

/* 下拉抽屉头部关闭 */
(() => {
  const el = $('#chat'); let y0 = null, dy = 0;
  const start = e => { if (e.target.closest('#closeChat')) return; y0 = e.touches[0].clientY; dy = 0; el.classList.add('dragging'); };
  const move = e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); el.style.transform = `translate(-50%, ${dy}px)`; };
  const end = () => { if (y0 == null) return; el.classList.remove('dragging'); el.style.transform = ''; if (dy > 90) closeChat(); y0 = null; };
  ['#chatGrab', '.chat-head'].forEach(s => { const h = $(s); h.addEventListener('touchstart', start, { passive: true }); h.addEventListener('touchmove', move, { passive: true }); h.addEventListener('touchend', end); h.addEventListener('touchcancel', end); });
})();

/* iOS Safari 键盘弹出时不缩小布局视口，用 visualViewport 把抽屉抬到键盘上方 */
if (window.visualViewport) {
  const vv = window.visualViewport, root = document.documentElement;
  const fit = () => { const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop); root.style.setProperty('--kb', kb + 'px'); };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit();
}

chat.msgs.push({ role: 'bot', text: '你好，我可以帮你增删改日程。\n每次修改都会先生成「变更提案」，你确认后才会写入，写入后也可以撤销。\n\n（原型说明：这里用本地规则模拟 agent，后端接入后会换成真实模型。）' });
if (!state.projects.find(p => p.id === ui.project)) ui.project = state.projects[0]?.id || null;
render(); renderChat();
if (ymd(ui.cursor) === ymd(new Date())) requestAnimationFrame(scrollToNow);
