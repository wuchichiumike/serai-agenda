/**
 * [DefectFix-DG4] schema-derive 派生测试：
 * - 派生速查表逐 Op 覆盖全 34 个分支，字段名/可选性与 OpSchema 全等；
 * - 版本指纹 = 规范化 JSON 的 sha256 前 16 位，纯 JS 实现与 node:crypto 对齐；
 * - 快照形状（version/opCount/schema/quickref）稳定可重放。
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpSchema, OpsSchema } from '../src/ops.js';
import {
  canonicalJson,
  deriveOpQuickref,
  opsSchemaSnapshot,
  opsSchemaVersion,
  sha256Hex,
} from '../src/schema-derive.js';

// —— 与 dsh-plugin/test/op-quickref.test.ts 同口径的解析器（服务端派生文本必须可被它解析） ——

interface QuickrefOp {
  name: string;
  fields: Map<string, boolean>; // fieldName -> 带 `?` 标记?
}

const OP_TOKEN_RE = /([a-z][a-zA-Z]*(?:\.[a-zA-Z][a-zA-Z]*)+):/g;
const FIELD_TOKEN_RE = /^[a-zA-Z][a-zA-Z0-9]*\??$/;

function stripNotes(segment: string): string {
  return segment
    .replace(/\([^)]*\)/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ');
}

function parseQuickref(text: string): QuickrefOp[] {
  const body = text
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .join('\n');
  const ops: QuickrefOp[] = [];
  const matches = [...body.matchAll(OP_TOKEN_RE)];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i] as RegExpExecArray;
    const start = (match.index as number) + match[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1]?.index as number) : body.length;
    const segment = stripNotes(body.slice(start, end));
    const fields = new Map<string, boolean>();
    for (const token of segment.split(/[,/\s]+/)) {
      if (!token || !FIELD_TOKEN_RE.test(token)) continue;
      const optional = token.endsWith('?');
      fields.set(optional ? token.slice(0, -1) : token, optional);
    }
    ops.push({ name: match[1] as string, fields });
  }
  return ops;
}

interface ZodNodeLike {
  value?: unknown;
  _zod?: { def?: { type?: string; values?: unknown[] } };
}

const schemaOps = (OpSchema.options as unknown as { shape: Record<string, ZodNodeLike> }[]).map(
  (option) => {
    const shape = option.shape;
    const direct = (shape.op as ZodNodeLike).value ?? (shape.op as ZodNodeLike)._zod?.def?.values?.[0];
    const fields = new Map<string, boolean>();
    for (const [key, node] of Object.entries(shape)) {
      if (key === 'op') continue;
      fields.set(key, (node as ZodNodeLike)._zod?.def?.type === 'optional');
    }
    return { name: String(direct), fields };
  },
);

describe('deriveOpQuickref：从 OpSchema 派生的速查表', () => {
  const quickref = deriveOpQuickref();
  const parsed = parseQuickref(quickref);

  it('覆盖全 34 个 Op：名称集合与 schema 判别值全等（不缺、不多、不重复）', () => {
    const names = parsed.map((o) => o.name);
    expect(names.length).toBe(34);
    expect(new Set(names).size).toBe(34);
    expect([...names].sort()).toEqual(schemaOps.map((o) => o.name).sort());
  });

  it('逐 Op 字段名集合与可选标记和 schema 全等', () => {
    const byName = new Map(parsed.map((o) => [o.name, o]));
    const problems: string[] = [];
    for (const op of schemaOps) {
      const entry = byName.get(op.name);
      if (!entry) {
        problems.push(`${op.name}: 派生速查表缺整行`);
        continue;
      }
      for (const [field, optional] of op.fields) {
        if (!entry.fields.has(field)) problems.push(`${op.name}.${field}: 缺字段`);
        else if (entry.fields.get(field) !== optional)
          problems.push(`${op.name}.${field}: 可选性不符（schema ${optional ? '可选' : '必填'}）`);
      }
      for (const field of entry.fields.keys())
        if (!op.fields.has(field)) problems.push(`${op.name}.${field}: 多出字段`);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('G4 事件回归：movie.add/movie.patch 行含 released 与 note（均可选）', () => {
    for (const name of ['movie.add', 'movie.patch']) {
      const entry = parsed.find((o) => o.name === name);
      expect(entry?.fields.has('released'), `${name} 缺 released`).toBe(true);
      expect(entry?.fields.get('released'), `${name}.released 应为可选`).toBe(true);
      expect(entry?.fields.has('note'), `${name} 缺 note`).toBe(true);
    }
  });

  it('从 JSON Schema 派生注记：枚举值、整数范围、可空范围', () => {
    expect(quickref).toContain('onConflict?(fail|overwrite|swap)');
    expect(quickref).toContain('list(wish|travel|shopping)');
    expect(quickref).toContain('hour(5-24)');
    expect(quickref).toContain('rate?(0-5)');
    expect(quickref).toContain('mood?(0-4|null)');
    expect(quickref).toContain('weekMask?(0-127)');
  });

  it('patch 类（带 empty-patch refine）标注「至少一个字段」，add/delete 不标', () => {
    const lines = quickref.split('\n');
    for (const name of ['day.patch', 'month.patch', 'todo.patch', 'year.patch', 'movie.patch', 'project.item']) {
      expect(lines.find((l) => l.includes(`${name}:`)), `${name} 行缺失`).toMatch(/至少一个字段/);
    }
    for (const name of ['movie.add', 'todo.delete', 'slot.set']) {
      expect(lines.find((l) => l.includes(`${name}:`)), `${name} 行缺失`).not.toMatch(/至少一个字段/);
    }
  });
});

describe('版本指纹', () => {
  it('sha256Hex 与 node:crypto 对齐（含空串与长文本向量）', () => {
    for (const s of ['', 'abc', 'The quick brown fox jumps over the lazy dog', 'x'.repeat(1000), '中文🚀']) {
      expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }
  });

  it('canonicalJson 递归排序对象键（数组保序）', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 2 } })).toBe(
      '{"a":{"c":2,"d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('opsSchemaVersion：16 位 hex，多次调用稳定，且等于 schema 规范化 JSON 的 sha256 前 16 位', () => {
    const v = opsSchemaVersion();
    expect(v).toMatch(/^[0-9a-f]{16}$/);
    expect(opsSchemaVersion()).toBe(v);
    const expected = createHash('sha256')
      .update(canonicalJson(z.toJSONSchema(OpsSchema)), 'utf8')
      .digest('hex')
      .slice(0, 16);
    expect(v).toBe(expected);
  });

  it('快照形状：version/opCount/schema/quickref，schema 为 OpsSchema 的 JSON Schema', () => {
    const snap = opsSchemaSnapshot();
    expect(snap.version).toBe(opsSchemaVersion());
    expect(snap.opCount).toBe(34);
    expect(snap.schema).toMatchObject({ type: 'array', minItems: 1, maxItems: 200 });
    expect((snap.schema.items as { oneOf: unknown[] }).oneOf).toHaveLength(34);
    expect(snap.quickref).toBe(deriveOpQuickref());
    // 幂等：两次快照 JSON 全等（指纹稳定、无时间戳）
    expect(JSON.stringify(opsSchemaSnapshot())).toBe(JSON.stringify(snap));
  });
});
