/**
 * 视觉 QA 播种（qa t7 工具）：把 prototype/app.js seed() 的等价示例数据
 * 通过公开 HTTP API 写入运行中的 server，供 web↔prototype 截图对比。
 * 用法：BASE=http://127.0.0.1:PORT USER=.. PASS=.. tsx web/scripts/seed-demo.ts
 */

const BASE = process.env['BASE'] ?? 'http://127.0.0.1:18099';
const USER = process.env['USER_NAME'] ?? 'qa_vis';
const PASS = process.env['PASS'] ?? '';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return ymd(d);
};
const TODAY = addDays(0);
const MONTH = TODAY.slice(0, 7);
const YEAR = Number(TODAY.slice(0, 4));

const ops: unknown[] = [
  { op: 'slot.set', date: TODAY, hour: 8, text: '晨跑 5km' },
  { op: 'slot.set', date: TODAY, hour: 9, text: '组会：汇报本周进度' },
  { op: 'slot.set', date: TODAY, hour: 10, text: '写论文 Section 3' },
  { op: 'slot.set', date: TODAY, hour: 11, text: '写论文 Section 3' },
  { op: 'slot.set', date: TODAY, hour: 14, text: '实验数据整理' },
  { op: 'slot.set', date: TODAY, hour: 19, text: '和朋友吃饭' },
  { op: 'day.patch', date: TODAY, mood: 1, weather: 1, grid: '今天重点：\n· Section 3 初稿\n· 数据表交给导师' },
  { op: 'slot.set', date: addDays(1), hour: 9, text: '课程：结构动力学' },
  { op: 'slot.set', date: addDays(1), hour: 15, text: '和导师 1:1' },
  { op: 'slot.set', date: addDays(1), hour: 20, text: '读书 1 小时' },
  { op: 'slot.set', date: addDays(2), hour: 10, text: '牙医预约' },
  { op: 'slot.set', date: addDays(2), hour: 16, text: '健身' },
  { op: 'slot.set', date: addDays(-1), hour: 9, text: '课程：有限元' },
  { op: 'slot.set', date: addDays(-1), hour: 13, text: '图书馆' },
  { op: 'slot.set', date: addDays(-1), hour: 21, text: '复盘本周' },
  { op: 'day.patch', date: addDays(-1), mood: 0, weather: 0, summary: '效率不错，完成了文献综述。' },
  { op: 'slot.set', date: addDays(5), hour: 10, text: '周末市集' },
  { op: 'slot.set', date: addDays(5), hour: 18, text: '家庭聚餐' },
  { op: 'todo.add', month: MONTH, text: '交项目中期报告', done: false },
  { op: 'todo.add', month: MONTH, text: '续签健身卡', done: true },
  { op: 'todo.add', month: MONTH, text: '订下月机票', done: false },
  { op: 'habit.patch', month: MONTH, idx: 0, name: '早起' },
  { op: 'habit.patch', month: MONTH, idx: 1, name: '阅读' },
  ...[1, 2, 3, 5, 6, 8].map((day) => ({ op: 'habit.check', month: MONTH, idx: 0, day, checked: true })),
  ...[1, 3, 4, 7].map((day) => ({ op: 'habit.check', month: MONTH, idx: 1, day, checked: true })),
];

// 项目 1：论文投稿
ops.push(
  { op: 'project.create', id: '11111111-1111-4111-8111-111111111111', title: '论文投稿', priority: 'A', date: addDays(30) },
  { op: 'project.patch', id: '11111111-1111-4111-8111-111111111111', mood: 1, goals: '完成初稿并投稿到期刊\n图表全部重绘', weekMask: 0b0101010 },
  ...['文献综述', '方法章节', '实验章节', '结论', '摘要'].map((text, idx) => ({
    op: 'project.item', projectId: '11111111-1111-4111-8111-111111111111', grp: 0, idx, text, done: idx < 2,
  })),
  ...['图 1-3 重绘', '表格统一格式'].map((text, idx) => ({
    op: 'project.item', projectId: '11111111-1111-4111-8111-111111111111', grp: 1, idx, text,
  })),
  { op: 'project.create', id: '22222222-2222-4222-8222-222222222222', title: '搬家', priority: 'C', date: addDays(60) },
);

// 年度清单 / 卡片
ops.push(
  { op: 'list.add', year: YEAR, list: 'wish', text: '学会游泳', done: true },
  { op: 'list.add', year: YEAR, list: 'wish', text: '发表一篇论文' },
  { op: 'list.add', year: YEAR, list: 'wish', text: '跑一次半马' },
  { op: 'list.add', year: YEAR, list: 'travel', city: '京都', text: '秋', done: true },
  { op: 'list.add', year: YEAR, list: 'travel', city: '大理', text: '洱海骑行', done: true },
  { op: 'list.add', year: YEAR, list: 'travel', city: '冰岛', text: '看极光' },
  { op: 'list.add', year: YEAR, list: 'shopping', text: '降噪耳机', done: true },
  { op: 'list.add', year: YEAR, list: 'shopping', text: '新跑鞋' },
  { op: 'reading.add', year: YEAR, title: '置身事内', author: '兰小欢', rate: 4, note: '地方政府与经济发展的关系讲得很清楚。' },
  { op: 'reading.add', year: YEAR, title: '额尔古纳河右岸', author: '迟子建', rate: 5 },
  { op: 'movie.add', year: YEAR, title: '花样年华', rate: 5 },
  { op: 'movie.add', year: YEAR, title: '沙丘 2', rate: 4 },
  { op: 'movie.add', year: YEAR, title: '完美的日子', rate: 4 },
);

async function main(): Promise<void> {
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (loginRes.status !== 200) throw new Error(`login ${loginRes.status}`);
  const cookie = (loginRes.headers.getSetCookie?.()[0] ?? '').split(';')[0];
  let left = ops.length;
  let i = 0;
  while (i < ops.length) {
    const batch = ops.slice(i, i + 100);
    const r = await fetch(`${BASE}/api/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: BASE, 'x-agenda-csrf': '1' },
      body: JSON.stringify({ ops: batch }),
    });
    if (!r.ok) throw new Error(`ops@${i} ${r.status} ${(await r.text()).slice(0, 200)}`);
    i += batch.length;
    left -= batch.length;
  }
  console.log(`seeded ${ops.length - left}→0 ops`);
}

await main();
