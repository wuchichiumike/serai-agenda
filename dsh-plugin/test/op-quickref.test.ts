/**
 * 派生测试：OP_QUICKREF 与 shared/ops.ts 的 zod schema 全等校验（G3 / P2-9、P2-10），
 * 外加 G2 补强的「结构性防漂移」元测试（sol-D D2）。
 *
 * 权威口径：OpSchema（discriminated union）枚举出的 Op 判别值集合，
 * 以及每个成员 schema 的字段名与可选性，必须与速查表逐 Op、逐字段一致：
 * - 速查表 Op 名集合 === schema Op 判别值集合（不缺、不多、不重复）；
 * - 头注释「N 种 Op」计数 === 集合大小；
 * - 每个 Op 的字段名集合 === schema 字段集合（去掉 op），
 *   且速查表 `field?` 的可选标记与 schema 的 optional 一致。
 *
 * D2 教训：G3 只对齐了「当前内容」，一致性检查本身若失去敏感度（解析器/比较器
 * 被改坏、字段被 stripNotes 误吞），速查表日后加字段仍会静默漂移。故比较逻辑
 * 提取为纯函数 compareOps，并用注入漂移的元测试逐方向证明「漂移必然被报」。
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
  dupFields: string[]; // 同行重复出现的字段（Map 会吞重复，必须显式记录）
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
    const dupFields: string[] = [];
    for (const token of segment.split(/[,/\s]+/)) {
      if (!token || !FIELD_TOKEN_RE.test(token)) continue;
      const optional = token.endsWith('?');
      const name = optional ? token.slice(0, -1) : token;
      if (fields.has(name)) {
        if (!dupFields.includes(name)) dupFields.push(name);
        continue;
      }
      fields.set(name, optional);
    }
    ops.push({ name: match[1] as string, fields, dupFields });
  }
  return ops;
}

// —— 一致性检查：纯函数，返回逐条漂移问题（空数组 = 一致） ——

function compareOps(schema: SchemaOp[], quickref: QuickrefOp[]): string[] {
  const problems: string[] = [];
  const schemaNames = schema.map((o) => o.name);
  const refNames = quickref.map((o) => o.name);
  const dupRef = refNames.filter((n, i) => refNames.indexOf(n) !== i);
  for (const n of new Set(dupRef)) problems.push(`${n}: 速查表 Op 行重复`);
  for (const n of schemaNames) if (!refNames.includes(n)) problems.push(`${n}: 速查表缺整行`);
  for (const n of refNames) if (!schemaNames.includes(n)) problems.push(`${n}: 速查表多出 schema 不存在的 Op`);
  for (const q of quickref) for (const f of q.dupFields) problems.push(`${q.name}.${f}: 速查表字段重复`);

  const byName = new Map(quickref.map((o) => [o.name, o]));
  for (const op of schema) {
    const entry = byName.get(op.name);
    if (!entry) continue; // 缺整行已在上面报过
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
  return problems;
}

const quickrefOps = parseQuickref(OP_QUICKREF);

function cloneSchema(ops: SchemaOp[]): SchemaOp[] {
  return ops.map((o) => ({ name: o.name, fields: new Map(o.fields) }));
}

function cloneRef(ops: QuickrefOp[]): QuickrefOp[] {
  return ops.map((o) => ({ name: o.name, fields: new Map(o.fields), dupFields: [...o.dupFields] }));
}

describe('OP_QUICKREF 与 shared/ops.ts schema 全等', () => {
  it('schema 侧：34 个 Op 判别值且无重复', () => {
    const names = schemaOps.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(34);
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
    expect(compareOps(schemaOps, quickrefOps)).toEqual([]);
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

// —— D2 结构性防漂移：守卫必须对每一类漂移敏感 ——

describe('元测试（D2）：派生守卫对漂移敏感', () => {
  it('自证前提：未注入漂移时守卫零报告', () => {
    expect(compareOps(cloneSchema(schemaOps), parseQuickref(OP_QUICKREF))).toEqual([]);
  });

  it('schema 新增可选字段（复现当年 released 场景）→ 必报速查表缺字段', () => {
    const mutated = cloneSchema(schemaOps);
    const target = mutated.find((o) => o.name === 'movie.patch');
    expect(target).toBeDefined();
    target?.fields.set('premiere', true);
    const problems = compareOps(mutated, quickrefOps);
    expect(problems).toContain('movie.patch.premiere: 速查表缺字段（schema 可选）');
  });

  it('schema 新增必填字段 → 必报速查表缺字段（必填）', () => {
    const mutated = cloneSchema(schemaOps);
    const target = mutated.find((o) => o.name === 'slot.set');
    target?.fields.set('category', false);
    const problems = compareOps(mutated, quickrefOps);
    expect(problems).toContain('slot.set.category: 速查表缺字段（schema 必填）');
  });

  it('schema 删除字段而速查表保留 → 必报速查表多字段', () => {
    const mutated = cloneSchema(schemaOps);
    const target = mutated.find((o) => o.name === 'movie.add');
    target?.fields.delete('released');
    const problems = compareOps(mutated, quickrefOps);
    expect(problems).toContain('movie.add.released: 速查表多字段（schema 无此字段）');
  });

  it('schema 可选性翻转 → 必报可选性不符', () => {
    const mutated = cloneSchema(schemaOps);
    const target = mutated.find((o) => o.name === 'reading.add');
    target?.fields.set('title', false); // schema 把 title 改为必填，速查表仍带 ?
    const problems = compareOps(mutated, quickrefOps);
    expect(problems.some((p) => p.startsWith('reading.add.title: 可选性不符'))).toBe(true);
  });

  it('schema 新增整个 Op → 必报速查表缺整行', () => {
    const mutated = cloneSchema(schemaOps);
    mutated.push({ name: 'note.add', fields: new Map([['month', false]]) });
    const problems = compareOps(mutated, quickrefOps);
    expect(problems).toContain('note.add: 速查表缺整行');
  });

  it('速查表多出未知 Op → 必报', () => {
    const mutated = cloneRef(quickrefOps);
    mutated.push({ name: 'ghost.op', fields: new Map([['id', false]]), dupFields: [] });
    const problems = compareOps(schemaOps, mutated);
    expect(problems).toContain('ghost.op: 速查表多出 schema 不存在的 Op');
  });

  it('速查表 Op 行重复 → 必报', () => {
    const mutated = cloneRef(quickrefOps);
    const dup = mutated.find((o) => o.name === 'movie.delete');
    expect(dup).toBeDefined();
    mutated.push(dup as QuickrefOp);
    const problems = compareOps(schemaOps, mutated);
    expect(problems).toContain('movie.delete: 速查表 Op 行重复');
  });

  it('comparator 独立可证：手写最小 fixture 精确断言（不经 parseQuickref，防 parser/comparator 同源 bug）', () => {
    const schema: SchemaOp[] = [
      { name: 'a.op', fields: new Map([['req', false], ['opt', true]]) },
    ];
    const parsed: QuickrefOp[] = [
      { name: 'a.op', fields: new Map([['req', false], ['opt', true]]), dupFields: [] },
    ];
    expect(compareOps(schema, parsed)).toEqual([]);
    // schema 加可选假字段 → 精确报缺字段
    expect(
      compareOps(
        [{ name: 'a.op', fields: new Map([['req', false], ['opt', true], ['fake', true]]) }],
        parsed,
      ),
    ).toEqual(['a.op.fake: 速查表缺字段（schema 可选）']);
    // 速查表必填写成可选 → 精确报可选性不符
    expect(
      compareOps(schema, [
        { name: 'a.op', fields: new Map([['req', true], ['opt', true]]), dupFields: [] },
      ]),
    ).toEqual(['a.op.req: 可选性不符（schema 必填，速查表 带?）']);
    // 速查表字段重复（Map 去重后的显式记录）→ 精确报重复
    expect(
      compareOps(schema, [
        { name: 'a.op', fields: new Map([['req', false], ['opt', true]]), dupFields: ['req'] },
      ]),
    ).toEqual(['a.op.req: 速查表字段重复']);
  });

  it('端到端：速查表同行字段重复（Map 静默去重场景）→ 必报字段重复', () => {
    const mutated = OP_QUICKREF.replace(
      'movie.patch: id, title?/released?/rate?/note?  movie.delete',
      'movie.patch: id, title?/released?/rate?/note?/released?  movie.delete',
    );
    expect(mutated).not.toBe(OP_QUICKREF);
    const entry = parseQuickref(mutated).find((o) => o.name === 'movie.patch');
    expect(entry?.dupFields).toEqual(['released']); // parser 层显式记录重复
    expect(compareOps(schemaOps, parseQuickref(mutated))).toContain(
      'movie.patch.released: 速查表字段重复',
    );
  });

  it('端到端：Op 名前缀碰撞（movie.addTag）→ 报未知 Op 且不污染 movie.add', () => {
    const mutated = OP_QUICKREF.replace('movie.delete: id', 'movie.addTag: id  movie.delete: id');
    expect(mutated).not.toBe(OP_QUICKREF);
    const problems = compareOps(schemaOps, parseQuickref(mutated));
    expect(problems).toContain('movie.addTag: 速查表多出 schema 不存在的 Op');
    expect(problems.filter((p) => p.startsWith('movie.add.'))).toEqual([]);
  });

  it('端到端：字段名前缀碰撞（releasedAt）→ 必报多字段', () => {
    const mutated = OP_QUICKREF.replace(
      'movie.patch: id, title?/released?/rate?/note?  movie.delete',
      'movie.patch: id, title?/released?/rate?/note?/releasedAt?  movie.delete',
    );
    expect(mutated).not.toBe(OP_QUICKREF);
    const problems = compareOps(schemaOps, parseQuickref(mutated));
    expect(problems).toContain('movie.patch.releasedAt: 速查表多字段（schema 无此字段）');
  });

  it('端到端：速查表文本删掉 movie.add 的 released? → 解析+比较整链必须抓住', () => {
    const mutated = OP_QUICKREF.replace('title?, released?, rate?, note?, id?, after?', 'title?, rate?, note?, id?, after?');
    expect(mutated).not.toBe(OP_QUICKREF); // 变异必须命中目标行
    const entry = parseQuickref(mutated).find((o) => o.name === 'movie.add');
    expect(entry, '变异后 movie.add 行应仍可解析').toBeDefined();
    expect(entry?.fields.has('released'), 'parser 层应丢失 released').toBe(false);
    const problems = compareOps(schemaOps, parseQuickref(mutated));
    expect(problems).toContain('movie.add.released: 速查表缺字段（schema 可选）');
  });

  it('端到端：速查表文本把 released? 写成必填 released → 解析+比较必须报可选性不符', () => {
    const mutated = OP_QUICKREF.replace('movie.add: year, title?, released?,', 'movie.add: year, title?, released,');
    expect(mutated).not.toBe(OP_QUICKREF);
    const problems = compareOps(schemaOps, parseQuickref(mutated));
    expect(problems.some((p) => p.startsWith('movie.add.released: 可选性不符'))).toBe(true);
  });

  it('端到端：字段名藏在括号注记里不算覆盖（stripNotes 不误吞字段）', () => {
    // 例如把 movie.patch 的 released 从字段骨架挪进 (released) 注记：解析后必须丢字段
    const mutated = OP_QUICKREF.replace(
      'movie.patch: id, title?/released?/rate?/note?',
      'movie.patch: id, title?/rate?/note? (released)',
    );
    expect(mutated).not.toBe(OP_QUICKREF);
    const problems = compareOps(schemaOps, parseQuickref(mutated));
    expect(problems).toContain('movie.patch.released: 速查表缺字段（schema 可选）');
  });
});
