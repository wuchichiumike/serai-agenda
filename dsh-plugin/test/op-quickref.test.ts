/**
 * 派生测试：OP_QUICKREF 与 shared/ops.ts 的 zod schema 全等校验（G3 / P2-9、P2-10）。
 *
 * 权威口径：OpSchema（discriminated union）枚举出的 Op 判别值集合，
 * 以及每个成员 schema 的字段名与可选性，必须与速查表逐 Op、逐字段一致：
 * - 速查表 Op 名集合 === schema Op 判别值集合（不缺、不多、不重复）；
 * - 头注释「N 种 Op」计数 === 集合大小；
 * - 每个 Op 的字段名集合 === schema 字段集合（去掉 op），
 *   且速查表 `field?` 的可选标记与 schema 的 optional 一致。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OpSchema } from '@serai-agenda/shared';
import { OP_QUICKREF } from '../src/tools.js';

// —— schema 侧：从 OpSchema 枚举权威集合 ——

interface ZodNodeLike {
  value?: unknown;
  values?: Iterable<unknown>;
  _zod?: { def?: { type?: string; values?: unknown[] } };
}

interface ZodObjectLike {
  shape: Record<string, ZodNodeLike>;
}

function literalValue(node: ZodNodeLike): string {
  const direct = node.value ?? node._zod?.def?.values?.[0];
  if (typeof direct === 'string') return direct;
  const first = node.values ? [...node.values][0] : undefined;
  if (typeof first === 'string') return first;
  throw new Error('op 判别值不是字符串字面量');
}

function isOptionalField(node: ZodNodeLike): boolean {
  return node._zod?.def?.type === 'optional';
}

interface SchemaOp {
  name: string;
  fields: Map<string, boolean>; // fieldName -> optional?
}

const schemaOps: SchemaOp[] = (OpSchema.options as unknown as ZodObjectLike[]).map(
  (option) => {
    const shape = option.shape;
    const name = literalValue(shape.op as ZodNodeLike);
    const fields = new Map<string, boolean>();
    for (const [key, node] of Object.entries(shape)) {
      if (key === 'op') continue;
      fields.set(key, isOptionalField(node));
    }
    return { name, fields };
  },
);

// —— 速查表侧：解析 OP_QUICKREF 文本 ——

interface QuickrefOp {
  name: string;
  fields: Map<string, boolean>; // fieldName -> 带 `?` 标记?
}

const OP_TOKEN_RE = /([a-z][a-zA-Z]*(?:\.[a-zA-Z][a-zA-Z]*)+):/g;
const FIELD_TOKEN_RE = /^[a-zA-Z][a-zA-Z0-9]*\??$/;

/** 去掉括号注记（半角/全角/方角），只留字段列表骨架 */
function stripNotes(segment: string): string {
  return segment
    .replace(/\([^)]*\)/g, ' ') // (5-24) (fail|overwrite|swap) (YYYY-MM)
    .replace(/（[^）]*）/g, ' ') // 中文全角注记
    .replace(/\[[^\]]*\]/g, ' '); // [v2] 标记
}

function parseQuickref(text: string): QuickrefOp[] {
  // 只解析 `- ` 开头的表格行；尾注行（id 字段是 UUID…）与头注释不参与字段解析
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

const quickrefOps = parseQuickref(OP_QUICKREF);

describe('OP_QUICKREF 与 shared/ops.ts schema 全等', () => {
  it('schema 侧：32 个 Op 判别值且无重复', () => {
    const names = schemaOps.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(32);
  });

  it('速查表 Op 名集合 === schema Op 判别值集合（不缺、不多、不重复）', () => {
    const names = quickrefOps.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...schemaOps.map((o) => o.name)].sort());
  });

  it('头注释计数与集合大小一致', () => {
    // 「N 种 Op」在 OP_QUICKREF 常量上方的 JSDoc 注释里，需从源码读取
    const source = readFileSync(new URL('../src/tools.ts', import.meta.url), 'utf8');
    const m = source.match(/\*\s*(\d+)\s*种\s*Op/);
    expect(m, 'OP_QUICKREF 头注释应声明「N 种 Op」').not.toBeNull();
    expect(Number(m?.[1])).toBe(schemaOps.length);
    expect(Number(m?.[1])).toBe(quickrefOps.length);
  });

  it('逐 Op 字段名集合与可选标记和 schema 全等', () => {
    const byName = new Map(quickrefOps.map((o) => [o.name, o]));
    const problems: string[] = [];
    for (const op of schemaOps) {
      const entry = byName.get(op.name);
      if (!entry) {
        problems.push(`${op.name}: 速查表缺整行`);
        continue;
      }
      for (const [field, optional] of op.fields) {
        if (!entry.fields.has(field)) {
          problems.push(
            `${op.name}.${field}: 速查表缺字段（schema ${optional ? '可选' : '必填'}）`,
          );
        } else if (entry.fields.get(field) !== optional) {
          problems.push(
            `${op.name}.${field}: 可选性不符（schema ${optional ? '可选' : '必填'}，速查表 ${entry.fields.get(field) ? '带?' : '不带?'}）`,
          );
        }
      }
      for (const field of entry.fields.keys()) {
        if (!op.fields.has(field))
          problems.push(`${op.name}.${field}: 速查表多字段（schema 无此字段）`);
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('P2-9 回归：project.unarchive 在速查表中且仅带必填 id', () => {
    const entry = quickrefOps.find((o) => o.name === 'project.unarchive');
    expect(entry, '缺 project.unarchive 行').toBeDefined();
    expect([...(entry?.fields.keys() ?? [])]).toEqual(['id']);
    expect(entry?.fields.get('id')).toBe(false);
  });

  it('P2-10 回归：movie.add/patch 行含 released 与 note（均可选）', () => {
    for (const name of ['movie.add', 'movie.patch']) {
      const entry = quickrefOps.find((o) => o.name === name);
      expect(entry, `缺 ${name} 行`).toBeDefined();
      expect(entry?.fields.has('released'), `${name} 缺 released`).toBe(true);
      expect(entry?.fields.get('released'), `${name}.released 应为可选`).toBe(true);
      expect(entry?.fields.has('note'), `${name} 缺 note`).toBe(true);
      expect(entry?.fields.get('note'), `${name}.note 应为可选`).toBe(true);
    }
  });
});
