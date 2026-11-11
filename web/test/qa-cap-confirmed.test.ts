/**
 * [MonthUx-fixR15] 封顶终态回归（t20 复验 R15，qa 外部复现收编）：
 * 真实月 DOM 连续 3 次冻结 GET，每次 POST 确认后 30ms 释放该 GET——
 * 三次读取全部判旧、重取封顶进安全过期终态后：
 * - 登记值随确认写入更新（不再攥首块缓存的旧引用）；
 * - scheduleRevalidate 成功提交走 invalidate→重渲染通知路径（与 SSE change
 *   同），UI 自愈：终态 server=UI=defaultValue=cache=confirmed-3。
 * 防环：重验成功不触发作废链（提交即缓存命中，渲染不再发请求）。
 */

// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* —— 数据夹具（可变，模拟服务端演进） —— */

let slot9 = 'old';
let todoText = 'A';

const me = {
  user: { id: 'u1', name: 'me', role: 'owner' },
  session: { kind: 'cookie', expiresAt: 0 },
  tz: 'Asia/Shanghai',
  today: '2026-11-09',
};

const dayView = () => ({
  date: '2026-11-09',
  grid: '',
  summary: '',
  mood: null,
  weather: null,
  slots: { '9': slot9 },
});

const monthView = () => ({
  month: '2026-11',
  rate: 0,
  money: { income: '', expense: '', balance: '', saving: '' },
  todos: [{ id: 't1', month: '2026-11', text: todoText, done: false, position: 1024 }],
  habits: [{ month: '2026-11', idx: 0, name: slot9, checked: [] }],
  days: [],
});

const opsRes = (n: number) => ({
  changeId: `op-${n}`,
  noop: false,
  scopes: [],
  summary: '',
  created: {},
  preview: [],
});

/* —— fetch / EventSource stub —— */

let calls: string[] = [];
let opsBodies: string[] = [];
let opsN = 0;
let daysGets = 0;
let monthsGets = 0;
let slowResolve: ((v: unknown) => void) | null = null;
/** 开启后 days GET（首屏之后）返回未决 Promise，由测试手动放行（模拟慢 GET 旧快照迟到） */
let slowMode = false;
/** [MonthUx-fixR10] 开启后 api/ops POST 挂起，由 resolveOps(i) 逐个放行（模拟落库在途窗口） */
let slowOps = false;
let postOps = 0;
let opsResolvers: Array<() => void> = [];

class MockES {
  static instances: MockES[] = [];
  listeners: Record<string, (ev: { data: string }) => void> = {};
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    MockES.instances.push(this);
  }
  addEventListener(type: string, cb: (ev: { data: string }) => void): void {
    this.listeners[type] = cb;
  }
  close(): void {}
  emitChange(scopes: string[]): void {
    const data = { changeId: `r-${MockES.instances.length}-${scopes.join('/')}`, scopes };
    this.listeners.change?.({ data: JSON.stringify(data) });
  }
}

function ok(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  calls.push(u);
  if (/api\/auth\/me/.test(u)) return ok(me);
  if (/api\/days\?/.test(u)) return ok([]);
  if (/api\/days\//.test(u)) {
    daysGets += 1;
    if (slowMode && daysGets > 1) {
      // 未决 Promise，响应体在 resolve 时刻取 slot9（键入只改 DOM 不改夹具 → 旧快照）
      return new Promise((r) => {
        slowResolve = () => r(ok(dayView()));
      });
    }
    return ok(dayView());
  }
  if (/api\/months\//.test(u)) {
    monthsGets += 1; const frozen=structuredClone(monthView()); if(monthsGets>=2 && monthsGets<=4)return new Promise(r=>{slowResolve=()=>r(ok(frozen));});
    return ok(frozen);
  }
  if (/api\/ops/.test(u)) {
    opsBodies.push(String(init?.body ?? '')); const body=JSON.parse(String(init?.body)); if(body.ops?.[0]?.op==='habit.patch')slot9=body.ops[0].name;
    const n = ++opsN;
    postOps += 1;
    if (slowOps) {
      return new Promise((r) => {
        opsResolvers.push(() => r(ok(opsRes(n))));
      });
    }
    return ok(opsRes(n));
  }
  if (/api\/agent\/status/.test(u)) return ok({ mode: 'rules', name: '规则' });
  if (/api\/agent\/conversations/.test(u)) return ok({ id: 'conv1', messages: [] });
  return ok({});
}));
vi.stubGlobal('EventSource', MockES);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function boot(hash: string): Promise<void> {
  document.body.innerHTML = '<div id="root"></div>';
  calls = [];
  opsBodies = [];
  opsN = 0;
  postOps = 0;
  opsResolvers = [];
  daysGets = 0;
  monthsGets = 0;
  slowResolve = null;
  MockES.instances = [];
  window.location.hash = hash;
  vi.resetModules();
  await import('../src/main.js');
  await vi.waitFor(
    () => {
      const v = document.getElementById('view');
      expect(v).toBeTruthy();
      expect(v!.innerHTML).toContain('sheet');
    },
    { timeout: 2000, polling: 10 },
  );
}

function emitChange(scopes: string[]): void {
  expect(MockES.instances.length).toBeGreaterThan(0);
  MockES.instances[MockES.instances.length - 1]!.emitChange(scopes);
}

beforeEach(() => {
  slot9 = 'old';
  todoText = 'A';
  slowMode = false;
  slowOps = false;
});

describe('QA capped safety latest confirmed edits',()=>{it('three stale reads preserve latest confirmed value not initial old',async()=>{
 await boot('#/month/2026-11');const sel='[data-bind="habit:2026-11:0:name"]';const store=await import('../src/store.js');
 let input=document.querySelector(sel);input.focus();input.value='confirmed-1';input.dispatchEvent(new InputEvent('input',{bubbles:true}));input.blur();emitChange(['month:2026-11']);input.focus();
 for(let i=1;i<=3;i++){
   await vi.waitFor(()=>expect(monthsGets).toBe(i+1));
   if(i>1){input=document.querySelector(sel);input.focus();input.value='confirmed-'+i;input.dispatchEvent(new InputEvent('input',{bubbles:true}));}
   await vi.waitFor(()=>expect(postOps).toBe(i));await sleep(30);expect(slot9).toBe('confirmed-'+i);slowResolve();
 }
 await sleep(80);console.log('CAP_ACTUAL',{server:slot9,value:document.querySelector(sel).value,def:document.querySelector(sel).defaultValue,cache:store.peek('month:2026-11'),gets:monthsGets});
 await sleep(3200);console.log('CAP_AFTER_REVALIDATE',{server:slot9,value:document.querySelector(sel).value,cache:store.peek('month:2026-11')?.habits[0].name,gets:monthsGets});expect(document.querySelector(sel).value).toBe('confirmed-3');
  expect(document.querySelector(sel).defaultValue).toBe('confirmed-3');
  expect(store.peek('month:2026-11')?.habits[0].name).toBe('confirmed-3');
},{ timeout: 12000 });

it('R16：封顶窗口内继续键入 → 基底为台账最新确认（confirmed-3X 全链），退化值不得写回/写入编辑 DOM',async()=>{
 await boot('#/month/2026-11');const sel='[data-bind="habit:2026-11:0:name"]';const store=await import('../src/store.js');
 let input=document.querySelector<HTMLInputElement>(sel)!;input.focus();input.value='confirmed-1';input.dispatchEvent(new InputEvent('input',{bubbles:true}));input.blur();emitChange(['month:2026-11']);input.focus();
 for(let i=1;i<=3;i++){
   await vi.waitFor(()=>expect(monthsGets).toBe(i+1));
   if(i>1){input=document.querySelector<HTMLInputElement>(sel)!;input.focus();input.value='confirmed-'+i;input.dispatchEvent(new InputEvent('input',{bubbles:true}));}
   await vi.waitFor(()=>expect(postOps).toBe(i));await sleep(30);expect(slot9).toBe('confirmed-'+i);slowResolve();
 }
 // 封顶终态：确认台账（sync 回执登记，不依赖缓存对象）覆盖退化快照——
 // 编辑字段显示最新确认 confirmed-3，而非乐观旧快照 confirmed-1
 await vi.waitFor(()=>{
   const e=document.querySelector<HTMLInputElement>(sel)!;
   expect(e.value).toBe('confirmed-3');
   expect(e.defaultValue).toBe('confirmed-3');
 },{ timeout: 1500, polling: 10 });
 // 3s 重验窗内正常续输：追加 X —— 基底必须是 confirmed-3（退化基底会发 confirmed-1X）
 input=document.querySelector<HTMLInputElement>(sel)!;input.focus();
 const base=input.value;expect(base).toBe('confirmed-3');
 input.value=base+'X';input.dispatchEvent(new InputEvent('input',{bubbles:true}));
 await vi.waitFor(()=>expect(postOps).toBe(4),{ timeout: 1500, polling: 10 });
 await sleep(30);
 expect(slot9).toBe('confirmed-3X'); // 服务端：最新确认+新字符
 expect(opsBodies.some((b)=>b.includes('confirmed-1X'))).toBe(false); // 退化值从未发出
 // 重验成功 → cache 与 UI 收敛 confirmed-3X（自愈保持）；GET 计数有界：
 // 首屏1 + 三轮冻结 2/3/4 + 重验 5（终态未再发链上重取）
 await vi.waitFor(()=>expect(monthsGets).toBe(5),{ timeout: 4000, polling: 20 });
 expect(store.peek<{habits:{name:string}[]}>('month:2026-11')!.habits[0]!.name).toBe('confirmed-3X');
 expect(document.querySelector<HTMLInputElement>(sel)!.value).toBe('confirmed-3X');
},{ timeout: 15000 });
});