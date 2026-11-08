/**
 * 中文日期/时间解析（docs/07 §6）。从 prototype/app.js 的 mock agent 移植，
 * 改成纯函数：「今天」由参数 `today` 注入，不调用 new Date()，方便测试。
 */

const CN_D: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

export function cnNum(s: string): number {
  if (/^\d+$/.test(s)) return +s;
  const m = s.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? CN_D[m[1]]! : 1) * 10 + (m[2] ? CN_D[m[2]]! : 0);
  return CN_D[s] ?? NaN;
}

const N = '(\\d{1,2}|[一二两三四五六七八九十]{1,3})';

export const DATE_RE = new RegExp(
  `大后天|后天|明天|明日|今天|今日|今晚|昨天|(下|这|本)?(?:周|星期|礼拜)([一二三四五六日天])|${N}月${N}[日号]|(\\d{1,2})[/.](\\d{1,2})|${N}[日号]`,
);

export const TIME_RE = new RegExp(
  `(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今晚)?\\s*(?:${N}\\s*[点时:：](半|\\d{2})?)`,
  'g',
);

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function ymdOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysYmd(base: string, n: number): string {
  const [y, m, d] = base.split('-').map(Number) as [number, number, number];
  return ymdOf(new Date(y, m - 1, d + n));
}

function weekdaySundayFirst(base: string): number {
  const [y, m, d] = base.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getDay();
}

export type ParsedDate = { key: string; raw: string };

/**
 * 从文本解析一个日期。`today` 为 YYYY-MM-DD，作为「今天/明天…」的基准。
 * 与 prototype 行为一致：月/日溢出走 Date 构造器规范化（2月30 → 3月2）。
 */
export function parseDate(text: string, today: string): ParsedDate | null {
  const m = text.match(DATE_RE);
  if (!m) return null;
  const s = m[0];
  const rel: Record<string, number> = {
    今天: 0,
    今日: 0,
    今晚: 0,
    明天: 1,
    明日: 1,
    后天: 2,
    大后天: 3,
    昨天: -1,
  };
  const [ty, tm] = [today.slice(0, 4), today.slice(5, 7)];
  const tYear = Number(ty);
  const tMonth = Number(tm) - 1;
  let key: string | null = null;
  if (s in rel) key = addDaysYmd(today, rel[s]!);
  else if (m[2]) {
    const target = '一二三四五六日天'.indexOf(m[2]);
    const off = (weekdaySundayFirst(today) + 6) % 7; // 周一为一周开始
    key = addDaysYmd(
      today,
      -off + Math.min(target, 6) + (m[1] === '下' ? 7 : 0),
    );
  } else if (m[3])
    key = ymdOf(new Date(tYear, cnNum(m[3]) - 1, cnNum(m[4]!)));
  else if (m[5]) key = ymdOf(new Date(tYear, Number(m[5]) - 1, Number(m[6])));
  else if (m[7]) key = ymdOf(new Date(tYear, tMonth, cnNum(m[7])));
  return key ? { key, raw: s } : null;
}

export type ParsedTime = { h: number; raw: string; index: number };

/** 解析全部时间点（整点小时，5—24；半点向下取整；0 点视作 24）。 */
export function parseTimes(text: string): ParsedTime[] {
  const out: ParsedTime[] = [];
  let period: string | null = null;
  for (const m of text.matchAll(TIME_RE)) {
    const h0 = cnNum(m[2]!);
    if (isNaN(h0)) continue;
    let h = h0;
    period = m[1] || period;
    if (/下午|傍晚|晚上|今晚/.test(period || '') && h < 12) h += 12;
    if (period === '中午' && h < 5) h += 12;
    if (h === 0) h = 24;
    out.push({ h, raw: m[0], index: m.index ?? 0 });
  }
  return out;
}

/** 从原句剥离日期/时间词与「帮我安排/加个」等前缀，得到日程内容。 */
export function cleanContent(text: string, raws: string[]): string {
  let s = text;
  raws.forEach((r) => {
    s = s.replace(r, ' ');
  });
  s = s
    .replace(/(到|至|~|-|—)\s*(?=\s*$)/, '')
    .replace(/^\s*(?:到|至|~|-|—)/, '');
  s = s.replace(
    /^[\s,，。:：、]*(?:帮我|请|给我)?(?:在|于)?(?:安排|添加|加上|加个|加|记一下|记录|提醒我|新增)?(?:一个|个)?[\s,，:：]*/,
    '',
  );
  s = s.replace(/^\s*(?:到|至|~|-)\s*/, '').replace(/[\s,，。!！?？]+$/, '').trim();
  return s;
}
