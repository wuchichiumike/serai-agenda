/**
 * 规则后备 agent（docs/07 §6）。从 prototype/app.js 的 agent() 移植为纯函数：
 * 「今天」与数据读取全部经 ctx 注入，产出的 ops 直接是 v1 的 Op 结构
 * （add/mod → slot.set；del → slot.clear；move → slot.move；todo → todo.add）。
 */

import type { Op } from '../ops.js';
import { cleanContent, cnNum, parseDate, parseTimes } from './parse.js';

export interface RuleReader {
  /** date → { hour → text }，只含非空槽位 */
  slotsOf(date: string): Record<number, string>;
  /** 关键词模糊匹配（最长公共子串 ≥ FUZZY_MIN_LCS）；date 缺省时扫今天-3 … 今天+17 */
  find(keyword: string, date?: string): { date: string; hour: number; text: string } | null;
}

export type RuleAgentCtx = {
  today: string; // YYYY-MM-DD
  viewDate?: string; // 日计划页当前日期
  read: RuleReader;
};

export type RuleAgentResult = { reply: string; ops?: Op[] };

const WD_CN = ['日', '一', '二', '三', '四', '五', '六'];

function partsOf(key: string): [number, number, number] {
  return [Number(key.slice(0, 4)), Number(key.slice(5, 7)), Number(key.slice(8, 10))];
}

function diffDays(a: string, b: string): number {
  const [ay, am, ad] = partsOf(a);
  const [by, bm, bd] = partsOf(b);
  return Math.round(
    (Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000,
  );
}

function fmtDate(key: string, today: string): string {
  const [y, m, d] = partsOf(key);
  const wd = new Date(y, m - 1, d).getDay();
  const rel: Record<number, string> = { 0: '今天', 1: '明天', 2: '后天', [-1]: '昨天' };
  const r = rel[diffDays(key, today)];
  return `${m}/${d} 周${WD_CN[wd]}${r ? `（${r}）` : ''}`;
}

function hourLabel(h: number): string {
  return `${h}:00`;
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

function slotsMap(read: RuleReader, date: string): Record<number, string> {
  return read.slotsOf(date) ?? {};
}

function at(read: RuleReader, key: string, h: number): string {
  return slotsMap(read, key)[h] ?? '';
}

function listDay(read: RuleReader, key: string): string {
  const e = Object.entries(slotsMap(read, key))
    .filter(([, v]) => v)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  return e.length
    ? e.map(([h, v]) => `· ${hourLabel(Number(h))}  ${v}`).join('\n')
    : '（没有安排）';
}

function defaultDate(ctx: RuleAgentCtx): string {
  return ctx.viewDate || ctx.today;
}

export function ruleAgent(text: string, ctx: RuleAgentCtx): RuleAgentResult {
  const { today, read } = ctx;
  const dt = parseDate(text, today);
  const date = dt?.key || defaultDate(ctx);
  const times = parseTimes(text);
  const raws = [dt?.raw, ...times.map((t) => t.raw)].filter(Boolean) as string[];

  if (/待办|todo/i.test(text)) {
    const t = text
      .replace(/^.*?(待办|todo)(事项)?[\s:：,，]*/i, '')
      .replace(/[。.]$/, '')
      .trim();
    if (!t) return { reply: '待办内容是什么？' };
    const mk = date.slice(0, 7);
    return {
      reply: `加到 ${+mk.slice(5)} 月的 TO DO LIST：`,
      ops: [{ op: 'todo.add', month: mk, text: t }],
    };
  }
  if (/有空|空闲|空档/.test(text)) {
    const free = range(15)
      .map((i) => i + 8)
      .filter((h) => !at(read, date, h));
    return {
      reply: `${fmtDate(date, today)} 8—22 点之间空闲的时段：\n${free.map(hourLabel).join('、') || '没有空档'}`,
    };
  }
  if (/有什么|有啥|看看|查一下|安排了什么|什么安排/.test(text) && !times.length) {
    return { reply: `${fmtDate(date, today)} 的安排：\n${listDay(read, date)}` };
  }
  if (/清空|全部删除|取消所有|全部取消/.test(text)) {
    const ops = Object.entries(slotsMap(read, date))
      .filter(([, v]) => v)
      .map(([h]) => ({
        op: 'slot.clear' as const,
        date,
        hour: Number(h),
      }));
    return ops.length
      ? { reply: `清空 ${fmtDate(date, today)} 的全部安排：`, ops }
      : { reply: `${fmtDate(date, today)} 本来就没有安排。` };
  }
  if (/删除|删掉|取消|去掉|不去了/.test(text)) {
    if (times.length) {
      const h = times[0]!.h;
      const v = at(read, date, h);
      return v
        ? { reply: '删除这一项：', ops: [{ op: 'slot.clear', date, hour: h }] }
        : { reply: `${fmtDate(date, today)} ${hourLabel(h)} 没有安排。` };
    }
    const kw = cleanContent(
      text.replace(/删除|删掉|取消|去掉|不去了|的|安排|日程|那个/g, ''),
      raws,
    );
    const hit = kw ? read.find(kw, dt?.key) : null;
    return hit
      ? {
          reply: '找到这一项，确认删除？',
          ops: [{ op: 'slot.clear', date: hit.date, hour: hit.hour }],
        }
      : { reply: `没找到和「${kw}」匹配的安排。` };
  }
  const moveVerb = /移到|挪到|改到|换到|调到|推迟|延后|往后推|提前|往前/;
  if (moveVerb.test(text)) {
    const idx = text.search(moveVerb);
    const before = text.slice(0, idx);
    const after = text.slice(idx);
    const sd = parseDate(before, today);
    const st = parseTimes(before);
    let src: { date: string; hour: number; text: string } | null = null;
    if (st.length) {
      const d0 = sd?.key || date;
      const v = at(read, d0, st[0]!.h);
      if (v) src = { date: d0, hour: st[0]!.h, text: v };
    } else {
      const kw = cleanContent(before.replace(/^把|的事情?|的$/g, ''), [sd?.raw].filter(Boolean) as string[])
        .replace(/^把/, '')
        .replace(/的$/, '');
      src = kw ? read.find(kw, sd?.key) : null;
    }
    if (!src)
      return {
        reply: '没找到要调整的那一项，可以说得具体些，例如「把今天9点的事移到10点」。',
      };
    const toDate = parseDate(after, today)?.key || src.date;
    let toHour = parseTimes(after)[0]?.h ?? src.hour;
    const off = after.match(/(推迟|延后|往后推|提前|往前)\s*(\d+|[一二两三四五])?\s*个?(半)?小时/);
    if (off) {
      const n = off[2] ? cnNum(off[2]) : 1;
      toHour = src.hour + (/提前|往前/.test(off[1]!) ? -n : n);
    }
    if (toHour < 5 || toHour > 24)
      return { reply: `目标时间 ${toHour} 点超出了 5—24 的时间轴。` };
    if (toDate === src.date && toHour === src.hour)
      return { reply: '时间没有变化。' };
    const replaced = at(read, toDate, toHour);
    const op: Op = {
      op: 'slot.move',
      date: src.date,
      hour: src.hour,
      toDate,
      toHour,
      ...(replaced ? { onConflict: 'overwrite' as const } : {}),
    };
    return { reply: '调整如下：', ops: [op] };
  }
  if (/改成|改为|换成/.test(text) && times.length) {
    const h = times[0]!.h;
    const old = at(read, date, h);
    const nt = text.split(/改成|改为|换成/)[1]!.replace(/[。.!！]$/, '').trim();
    return old
      ? { reply: '修改内容：', ops: [{ op: 'slot.set', date, hour: h, text: nt }] }
      : { reply: `${fmtDate(date, today)} ${hourLabel(h)} 没有安排，要新增吗？` };
  }
  if (times.length) {
    const content = cleanContent(text, raws);
    if (!content) return { reply: '这个时间要安排什么内容？' };
    let hours = [times[0]!.h];
    const t0 = times[0]!;
    const t1 = times[1];
    if (t1 && /到|至|~|-|—/.test(text.slice(t0.index, t1.index)) && t1.h > t0.h)
      hours = range(t1.h - t0.h).map((i) => t0.h + i);
    hours = hours.filter((h) => h >= 5 && h <= 24);
    if (!hours.length) return { reply: '时间轴只覆盖 5—24 点。' };
    const ops: Op[] = hours.map((h) => ({
      op: 'slot.set',
      date,
      hour: h,
      text: content,
    }));
    const conflict = hours.some((h) => at(read, date, h));
    return {
      reply: conflict ? '注意：有时段已被占用，确认后会覆盖原内容。' : '准备添加：',
      ops,
    };
  }
  return {
    reply:
      '目前规则模式支持：\n· 新增：「明天下午3点和导师开会」「周五上午9点到11点写报告」\n· 修改：「把明天9点改成线上会议」\n· 移动：「把今天9点的事移到10点」「牙医预约推迟一小时」「把健身改到周六」\n· 删除：「删除牙医预约」「取消明天15点」\n· 查询：「明天有什么安排」「后天哪里有空」\n· 待办：「加个待办：买打印纸」\n配置 LLM 后可以理解任意说法。',
  };
}
