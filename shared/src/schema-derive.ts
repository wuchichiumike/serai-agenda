/**
 * [DefectFix-DG4] Op 协议快照派生模块：从同一份 ops.ts schema 派生
 * ① JSON Schema（z.toJSONSchema(OpsSchema)）
 * ② 版本指纹（规范化 JSON 的 sha256 前 16 位）
 * ③ 每 Op 一行的速查表文本（字段名 + 必填/可选? + enum/范围/可空注记）
 *
 * 用途：服务端 GET /api/ops/schema 的响应体、dsh 插件的运行时快照同步与版本自检
 * （根治 D2「安装快照漂移」：插件说明与捆绑 schema 落后服务端时，运行时以服务端派生
 * 文本为准并提示重装；推广 D6 网站 agent 的「schema 单一来源」机理）。
 *
 * 约束：
 * - 不修改 ops.ts；只读消费 OpSchema/OpsSchema。
 * - 纯 JS 实现 sha256（web 也 import shared，禁用 node:crypto）。
 * - 派生文本必须能被 dsh-plugin/test/op-quickref.test.ts 的解析器解析。
 */

import { z } from 'zod';
import { OpSchema, OpsSchema } from './ops.js';
import { MAX_OPS_PER_CHANGE } from './limits.js';

// —— 快照响应契约（服务端返回、插件消费共用） ——

export type OpsSchemaResponse = {
  /** schema 规范化 JSON 的 sha256 前 16 位 */
  version: string;
  /** Op 分支数（当前 32） */
  opCount: number;
  /** z.toJSONSchema(OpsSchema) */
  schema: Record<string, unknown>;
  /** 从同一 OpSchema 派生的速查表文本 */
  quickref: string;
};

// —— 规范化 JSON + sha256（纯 JS，浏览器/Node 通用） ——

/** 递归排序对象键的稳定序列化（数组保序） */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** UTF-8 字节序列的 sha256 十六进制（FIPS 180-4 标准实现） */
export function sha256Hex(msg: string): string {
  const bytes = new TextEncoder().encode(msg);
  const bitLen = bytes.length * 8;
  const withPad = new Uint8Array((((bytes.length + 9) >> 6) + 1) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const view = new DataView(withPad.buffer);
  view.setUint32(withPad.length - 4, bitLen >>> 0);
  view.setUint32(withPad.length - 8, Math.floor(bitLen / 0x100000000));
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e;
      e = (d! + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    const next = [a, b, c, d, e, f, g, hh];
    for (let i = 0; i < 8; i++) h[i] = (h[i]! + next[i]!) >>> 0;
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

// —— JSON Schema 侧注记派生 ——

type JsonProp = {
  type?: string;
  const?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  format?: string;
  pattern?: string;
  anyOf?: JsonProp[];
};

type JsonBranch = {
  properties: Record<string, JsonProp>;
  required?: string[];
};

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';
const MONTH_PATTERN = '^\\d{4}-\\d{2}$';

function intRange(p: JsonProp): string | null {
  return p.type === 'integer' && p.minimum !== undefined && p.maximum !== undefined
    ? `${p.minimum}-${p.maximum}`
    : null;
}

/** 从 JSON Schema 属性派生字段注记（`(5-24)`、`(fail|overwrite|swap)`、`(0-4|null)`、`(id|null)`、`(YYYY-MM-DD)`…） */
function annotate(p: JsonProp): string {
  if (Array.isArray(p.enum)) return `(${p.enum.join('|')})`;
  const range = intRange(p);
  if (range) return `(${range})`;
  if (Array.isArray(p.anyOf)) {
    const parts = p.anyOf.map((a) =>
      a.type === 'null' ? 'null' : a.format === 'uuid' ? 'id' : intRange(a),
    );
    if (parts.every((x): x is string => typeof x === 'string')) return `(${parts.join('|')})`;
  }
  if (p.pattern === DATE_PATTERN) return '(YYYY-MM-DD)';
  if (p.pattern === MONTH_PATTERN) return '(YYYY-MM)';
  return '';
}

/** 带 empty-patch refine 的 Op 名（说明面标「至少一个字段」）；与 ops.ts 的 checks 同源 */
function emptyPatchOpNames(): Set<string> {
  const names = new Set<string>();
  for (const option of OpSchema.options as unknown as {
    shape: { op: { value?: string; _zod?: { def?: { values?: unknown[] } } } };
    _zod?: { def?: { checks?: { _zod?: { def?: { type?: string } } }[] } };
  }[]) {
    const checks = option._zod?.def?.checks ?? [];
    if (checks.some((c) => c?._zod?.def?.type === 'custom')) {
      const opDef = option.shape.op;
      const name = opDef.value ?? opDef._zod?.def?.values?.[0];
      if (typeof name === 'string') names.add(name);
    }
  }
  return names;
}

/**
 * 从 OpSchema 派生「每 Op 一行」速查表。字段集合、必填/可选、枚举与数值范围
 * 全部来自 JSON Schema 输出；「至少一个字段」标记来自 schema 的 custom refine。
 */
export function deriveOpQuickref(): string {
  const js = z.toJSONSchema(OpSchema) as unknown as { oneOf: JsonBranch[] };
  const patchNames = emptyPatchOpNames();
  const lines = js.oneOf.map((branch) => {
    const name = branch.properties['op']?.const;
    if (typeof name !== 'string') throw new Error('schema-derive: oneOf 分支缺少 op 常量');
    const required = new Set(branch.required ?? []);
    const fields = Object.keys(branch.properties)
      .filter((k) => k !== 'op')
      .map((k) => `${k}${required.has(k) ? '' : '?'}${annotate(branch.properties[k] as JsonProp)}`);
    const note = patchNames.has(name) ? '   至少一个字段' : '';
    return `- ${name}: ${fields.join(', ')}${note}`;
  });
  return [
    'Op 速查表（ops 数组每一项形如 { "op": "...", ... }）：',
    ...lines,
    `id 字段是 UUID；新增时省略 id 由服务端生成。一次最多 ${MAX_OPS_PER_CHANGE} 个 Op。`,
  ].join('\n');
}

// —— 快照组装（服务端进程内 memoize；插件用捆绑版计算自身指纹） ——

export function opsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(OpsSchema) as Record<string, unknown>;
}

/** 捆绑/服务端 schema 的版本指纹：sha256(canonical JSON Schema) 前 16 位 */
export function opsSchemaVersion(): string {
  return sha256Hex(canonicalJson(opsJsonSchema())).slice(0, 16);
}

let snapshotCache: OpsSchemaResponse | undefined;

/** GET /api/ops/schema 的响应体；同进程内稳定（无时间戳，指纹幂等） */
export function opsSchemaSnapshot(): OpsSchemaResponse {
  snapshotCache ??= {
    version: opsSchemaVersion(),
    opCount: OpSchema.options.length,
    schema: opsJsonSchema(),
    quickref: deriveOpQuickref(),
  };
  return snapshotCache;
}
