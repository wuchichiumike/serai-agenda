/**
 * Phase 4 测试 1（docs/10）：规则后备回归。
 * 15 句话在 today='2026-11-09'、prototype 示例数据下产出的 reply 与 Op
 * 要和 fixture（从 prototype 运行结果导出，docs/07 §6 映射表转换）完全一致。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FUZZY_MIN_LCS,
  longestCommonSubstring,
  ruleAgent,
  type Op,
  type RuleReader,
} from '../src/index.js';

type Fixture = {
  today: string;
  seedDays: Record<string, Record<string, string>>;
  cases: { text: string; reply: string; ops: Op[] | null }[];
};

const FIXTURE = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/rule-agent.json', import.meta.url)), 'utf8'),
) as Fixture;

function addDaysYmd(base: string, n: number): string {
  const d = new Date(Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1, Number(base.slice(8, 10)) + n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function makeReader(): RuleReader {
  return {
    slotsOf(date) {
      const hours = FIXTURE.seedDays[date] ?? {};
      const out: Record<number, string> = {};
      for (const [h, v] of Object.entries(hours)) if (v) out[Number(h)] = v;
      return out;
    },
    find(keyword, date) {
      // prototype findEntry：指定日期只扫那天，否则扫今天-3 … 今天+17
      const keys = date
        ? [date]
        : Array.from({ length: 21 }, (_, i) => addDaysYmd(FIXTURE.today, i - 3));
      let best: { date: string; hour: number; text: string; s: number } | null = null;
      for (const k of keys)
        for (const [h, v] of Object.entries(this.slotsOf(k))) {
          const s = longestCommonSubstring(keyword, v);
          if (s >= FUZZY_MIN_LCS && (!best || s > best.s))
            best = { date: k, hour: Number(h), text: v, s };
        }
      return best ? { date: best.date, hour: best.hour, text: best.text } : null;
    },
  };
}

describe('ruleAgent 回归（docs/10 Phase 4 测试 1）', () => {
  it('fixture 有 15 句话', () => {
    expect(FIXTURE.cases).toHaveLength(15);
  });

  for (const c of FIXTURE.cases) {
    it(c.text, () => {
      const r = ruleAgent(c.text, { today: FIXTURE.today, read: makeReader() });
      expect(r.reply).toBe(c.reply);
      expect(r.ops ?? null).toEqual(c.ops);
    });
  }

  it('所有产出的 ops 通过结构自检（slot.* 的 hour ∈ 5..24）', () => {
    for (const c of FIXTURE.cases)
      for (const op of c.ops ?? []) {
        if (op.op === 'slot.set' || op.op === 'slot.clear')
          expect(op.hour).toBeGreaterThanOrEqual(5);
        if (op.op === 'slot.move') {
          expect(op.hour).toBeGreaterThanOrEqual(5);
          expect(op.toHour).toBeLessThanOrEqual(24);
        }
      }
  });
});
