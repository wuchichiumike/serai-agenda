// @vitest-environment happy-dom
/**
 * [MonthUx-fixR17] 无登记封顶终态 DOM 层回归（qa t26 复现收编）：
 * 真实 main 首屏月 scope，months GET 每次落地前推进确认代号（非登记类确认，
 * 无快照无台账）→ 首读 3 连判旧封顶：渲染链不得收到已判旧快照——
 * 编辑框不得被 stale 值填充（终态解析 null → renderRoute 既有 catch 落提示
 * sheet：非白屏、非旧数据），快频重验自愈。
 * 证据范围注记（qa）：确认代号由 mock 的 GET 落地侧推进，非完整 POST 链。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

let slot9 = 'old';

const me = {
  user: { id: 'u1', name: 'me', role: 'owner' },
  session: { kind: 'cookie', expiresAt: 0 },
  tz: 'Asia/Shanghai',
  today: '2026-11-09',
};

const monthView = () => ({
  month: '2026-11',
  rate: 0,
  money: { income: '', expense: '', balance: '', saving: '' },
  todos: [{ id: 't1', month: '2026-11', text: 'A', done: false, position: 1024 }],
  habits: [{ month: '2026-11', idx: 0, name: slot9, checked: [] }],
  days: [],
});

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
}

function ok(data: unknown): Response {
  return { ok: true, status: 200, json: async () => data } as unknown as Response;
}

let monthsGets = 0;

vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
  const u = String(url);
  if (/api\/auth\/me/.test(u)) return ok(me);
  if (/api\/days\?/.test(u)) return ok([]);
  if (/api\/days\//.test(u)) return ok({ date: '2026-11-09', grid: '', summary: '', mood: null, weather: null, slots: {} });
  if (/api\/months\//.test(u)) {
    monthsGets += 1;
    const frozen = structuredClone(monthView());
    const refresh = await import('../src/refresh.js');
    refresh.confirmDrafts(); // 每次落地前推进确认代号（非登记类确认）
    return ok(frozen);
  }
  if (/api\/ops/.test(u)) {
    return ok({ changeId: 'op-1', noop: false, scopes: [], summary: '', created: {}, preview: [] });
  }
  if (/api\/agent\/status/.test(u)) return ok({ mode: 'rules', name: '规则' });
  if (/api\/agent\/conversations/.test(u)) return ok({ id: 'conv1', messages: [] });
  return ok({});
}));
vi.stubGlobal('EventSource', MockES);

async function boot(hash: string): Promise<void> {
  document.body.innerHTML = '<div id="root"></div>';
  monthsGets = 0;
  MockES.instances = [];
  window.location.hash = hash;
  vi.resetModules();
  await import('../src/main.js');
  await vi.waitFor(
    () => {
      const v = document.getElementById('view');
      expect(v).toBeTruthy();
      expect(v!.innerHTML).toContain('sheet'); // 提示 sheet（非白屏）
    },
    { timeout: 2000, polling: 10 },
  );
}

beforeEach(() => {
  slot9 = 'old';
});

describe('QA no registered base DOM', () => {
  it('first read three stale responses must not render stale editing base', async () => {
    await boot('#/month/2026-11');
    const input = document.querySelector<HTMLInputElement>('[data-bind="habit:2026-11:0:name"]');
    console.log('UNREGISTERED_DOM', { value: input?.value, gets: monthsGets });
    expect(input?.value).not.toBe('old'); // 已判旧快照不得填充编辑框
    expect(input?.defaultValue).not.toBe('old');
  });
});
