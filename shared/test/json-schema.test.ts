/**
 * [DefectFix-DG5G6] G5-3 · 运行时 JSON Schema 的 additionalProperties 实际输出。
 * sol-D D1-f：不能断言「改 strict 才新增 additionalProperties:false」，
 * 须在锁定依赖版本下验证实际生成结果。本文件钉 OpsSchema 的 JSON Schema
 * 输出与 strict 运行时语义一致：32 个 discriminatedUnion 分支逐一
 * additionalProperties:false，电影分支保持 released(string) 分工、无 release。
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_OPS_PER_CHANGE, OpsSchema, OpSchema } from '../src/index.js';

type SchemaMember = {
  type?: string;
  additionalProperties?: unknown;
  properties?: Record<string, { type?: string; const?: unknown }>;
  required?: string[];
};

const opsJson = z.toJSONSchema(OpsSchema) as {
  type: string;
  minItems?: number;
  maxItems?: number;
  items: { oneOf?: SchemaMember[]; anyOf?: SchemaMember[] };
};
const members = (opsJson.items.oneOf ?? opsJson.items.anyOf ?? []) as SchemaMember[];

function memberFor(kind: string): SchemaMember {
  const m = members.find((x) => x.properties?.op?.const === kind);
  if (!m) throw new Error(`schema 中找不到分支 ${kind}`);
  return m;
}

describe('OpsSchema JSON Schema（z.toJSONSchema 实际输出，D1-f）', () => {
  it('数组约束与运行时一致：type=array、minItems=1、maxItems=MAX_OPS_PER_CHANGE', () => {
    expect(opsJson.type).toBe('array');
    expect(opsJson.minItems).toBe(1);
    expect(opsJson.maxItems).toBe(MAX_OPS_PER_CHANGE);
  });

  it('32 个 Op 分支全部 additionalProperties:false（与 strict 运行时语义一致）', () => {
    expect(members).toHaveLength(32);
    for (const m of members) {
      const kind = String(m.properties?.op?.const);
      expect(m.type, kind).toBe('object');
      expect(m.additionalProperties, `${kind} 应拒绝额外键`).toBe(false);
    }
  });

  it('对照 OpSchema 顶层导出：同样逐分支 false，无漏网成员', () => {
    const single = z.toJSONSchema(OpSchema) as { oneOf?: SchemaMember[]; anyOf?: SchemaMember[] };
    const sm = (single.oneOf ?? single.anyOf ?? []) as SchemaMember[];
    expect(sm).toHaveLength(32);
    expect(sm.every((m) => m.additionalProperties === false)).toBe(true);
  });

  it('io:input 模式逐分支 false（输入语义才是 strict 回退的判别面）', () => {
    // zod 4.6.7 实测：非 strict z.object 在 output 模式也带 additionalProperties:false
    // （输出已剥离未知键），input 模式才不带——防 strict 回退必须钉 input 侧
    const inp = z.toJSONSchema(OpsSchema, { io: 'input' }) as typeof opsJson;
    const im = (inp.items.oneOf ?? inp.items.anyOf ?? []) as SchemaMember[];
    expect(im).toHaveLength(32);
    for (const m of im) {
      const kind = String(m.properties?.op?.const);
      expect(m.additionalProperties, `${kind} input 侧应拒绝额外键`).toBe(false);
    }
    const loose = z.toJSONSchema(z.object({ a: z.string() }), { io: 'input' });
    expect(loose).not.toHaveProperty('additionalProperties'); // 判别力对照
  });

  it('电影分支分工：released 为 string，不存在 release 键（D5 回归钉）', () => {
    for (const kind of ['movie.add', 'movie.patch']) {
      const m = memberFor(kind);
      expect(m.properties?.released?.type, kind).toBe('string');
      expect(m.properties, kind).not.toHaveProperty('release');
    }
  });

  it('阅读分支分工：note 存在、不存在 notes 键', () => {
    for (const kind of ['reading.add', 'reading.patch']) {
      const m = memberFor(kind);
      expect(m.properties, kind).toHaveProperty('note');
      expect(m.properties, kind).not.toHaveProperty('notes');
    }
  });
});
