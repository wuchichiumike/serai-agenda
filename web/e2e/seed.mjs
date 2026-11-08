#!/usr/bin/env node
/**
 * 截图/验收辅助：向临时数据目录的 server 灌入与 prototype seed 等价的示例数据。
 * 凭据只从 .env 读取，绝不打印。用法：node web/e2e/seed.mjs <baseUrl>
 */

import { readFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:8099';

function readEnv(file) {
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i < 1) continue;
    let v = s.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
      v = v.slice(1, -1);
    out[s.slice(0, i).trim()] = v;
  }
  return out;
}

const env = readEnv(new URL('../../.env', import.meta.url).pathname);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const add = (s, n) => {
  const [y, m, d] = s.split('-').map(Number);
  const x = new Date(y, m - 1, d);
  x.setDate(x.getDate() + n);
  return ymd(x);
};

const tokenRes = await fetch(`${base}/api/auth/token`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: env.USERNAME, password: env.PASSWORD, client: 'seed' }),
});
if (!tokenRes.ok) {
  console.error('token failed', tokenRes.status);
  process.exit(1);
}
const { token } = await tokenRes.json();
const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const me = await (await fetch(`${base}/api/auth/me`, { headers: auth })).json();
const today = me.today;
const p = me.today.split('-').map(Number);
const month = `${p[0]}-${pad(p[1])}`;
const year = p[0];

const uuid = () => globalThis.crypto.randomUUID();
const ops = [];

// —— 日 ——
ops.push(
  { op: 'slot.set', date: today, hour: 8, text: '晨跑 5km' },
  { op: 'slot.set', date: today, hour: 9, text: '组会：汇报本周进度' },
  { op: 'slot.set', date: today, hour: 10, text: '写论文 Section 3' },
  { op: 'slot.set', date: today, hour: 11, text: '写论文 Section 3' },
  { op: 'slot.set', date: today, hour: 14, text: '实验数据整理' },
  { op: 'slot.set', date: today, hour: 19, text: '和朋友吃饭' },
  {
    op: 'day.patch',
    date: today,
    mood: 1,
    weather: 1,
    grid: '今天重点：\n· Section 3 初稿\n· 数据表交给导师',
  },
  { op: 'slot.set', date: add(today, 1), hour: 9, text: '课程：结构动力学' },
  { op: 'slot.set', date: add(today, 1), hour: 15, text: '和导师 1:1' },
  { op: 'slot.set', date: add(today, 1), hour: 20, text: '读书 1 小时' },
  { op: 'slot.set', date: add(today, 2), hour: 10, text: '牙医预约' },
  { op: 'slot.set', date: add(today, 2), hour: 16, text: '健身' },
  {
    op: 'day.patch',
    date: add(today, -1),
    summary: '效率不错，完成了文献综述。',
    mood: 0,
    weather: 0,
  },
  { op: 'slot.set', date: add(today, -1), hour: 9, text: '课程：有限元' },
  { op: 'slot.set', date: add(today, -1), hour: 13, text: '图书馆' },
  { op: 'slot.set', date: add(today, -1), hour: 21, text: '复盘本周' },
  { op: 'slot.set', date: add(today, 5), hour: 10, text: '周末市集' },
  { op: 'slot.set', date: add(today, 5), hour: 18, text: '家庭聚餐' },
);

// —— 月 ——
ops.push(
  { op: 'todo.add', id: uuid(), month, text: '交项目中期报告' },
  { op: 'todo.add', id: uuid(), month, text: '续签健身卡', done: true },
  { op: 'todo.add', id: uuid(), month, text: '订下月机票' },
  { op: 'habit.patch', month, idx: 0, name: '早起' },
  { op: 'habit.patch', month, idx: 1, name: '阅读' },
  {
    op: 'month.patch',
    month,
    income: '12,000',
    expense: '7,800',
    balance: '4,200',
    saving: '40,000',
    rate: 3,
  },
);
for (const d of [1, 2, 3, 5, 6, 8])
  ops.push({ op: 'habit.check', month, idx: 0, day: d, checked: true });
for (const d of [1, 3, 4, 7])
  ops.push({ op: 'habit.check', month, idx: 1, day: d, checked: true });

// —— 年度 ——
const w1 = uuid(), w2 = uuid(), w3 = uuid();
const t1 = uuid(), t2 = uuid(), t3 = uuid();
const s1 = uuid(), s2 = uuid();
const r1 = uuid(), r2 = uuid();
const m1 = uuid(), m2 = uuid(), m3 = uuid();
ops.push(
  { op: 'list.add', id: w1, year, list: 'wish', text: '学会游泳', done: true },
  { op: 'list.add', id: w2, year, list: 'wish', text: '发表一篇论文' },
  { op: 'list.add', id: w3, year, list: 'wish', text: '跑一次半马' },
  { op: 'list.add', id: t1, year, list: 'travel', city: '京都', text: '秋', done: true },
  { op: 'list.add', id: t2, year, list: 'travel', city: '大理', text: '洱海骑行', done: true },
  { op: 'list.add', id: t3, year, list: 'travel', city: '冰岛', text: '看极光' },
  { op: 'list.add', id: s1, year, list: 'shopping', text: '降噪耳机', done: true },
  { op: 'list.add', id: s2, year, list: 'shopping', text: '新跑鞋' },
  {
    op: 'reading.add',
    id: r1,
    year,
    title: '置身事内',
    author: '兰小欢',
    rate: 4,
    note: '地方政府与经济发展的关系讲得很清楚。',
  },
  { op: 'reading.add', id: r2, year, title: '额尔古纳河右岸', author: '迟子建', rate: 5 },
  { op: 'movie.add', id: m1, year, title: '花样年华', rate: 5 },
  { op: 'movie.add', id: m2, year, title: '沙丘 2', rate: 4 },
  { op: 'movie.add', id: m3, year, title: '完美的日子', rate: 4 },
  {
    op: 'year.patch',
    year,
    planRate: 3,
    notes: '点阵区随手记：本周把第三章放一放，先把实验补完。',
    sentence: '稳住，把论文写完。',
    moments: '十月的洱海，环湖骑行 40 公里。',
    momentsRate: 4,
  },
);

// —— 项目 ——
const p1 = uuid(), p2 = uuid();
ops.push(
  { op: 'project.create', id: p1, title: '论文投稿', priority: 'A', date: add(today, 30) },
  { op: 'project.create', id: p2, title: '搬家', priority: 'C', date: add(today, 60) },
  {
    op: 'project.patch',
    id: p1,
    mood: 1,
    goals: '完成初稿并投稿到期刊\n图表全部重绘',
    weekMask: 0b0101010,
  },
  { op: 'project.item', projectId: p1, grp: 0, idx: 0, text: '文献综述', done: true },
  { op: 'project.item', projectId: p1, grp: 0, idx: 1, text: '方法章节', done: true },
  { op: 'project.item', projectId: p1, grp: 0, idx: 2, text: '实验章节' },
  { op: 'project.item', projectId: p1, grp: 0, idx: 3, text: '结论' },
  { op: 'project.item', projectId: p1, grp: 0, idx: 4, text: '摘要' },
  { op: 'project.item', projectId: p1, grp: 1, idx: 0, text: '图 1-3 重绘' },
  { op: 'project.item', projectId: p1, grp: 1, idx: 1, text: '表格统一格式' },
);

for (let i = 0; i < ops.length; i += 180) {
  const chunk = ops.slice(i, i + 180);
  const res = await fetch(`${base}/api/ops`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ ops: chunk, summary: '导入示例数据' }),
  });
  if (!res.ok) {
    console.error('ops failed', res.status, JSON.stringify(await res.json()).slice(0, 300));
    process.exit(1);
  }
}
console.log(`seeded ${ops.length} ops; project id ${p1}`);
