// @vitest-environment happy-dom
/**
 * chat 面板历史加载修复（[Chat-fix]）：
 * - mount() 不发消息即 GET 会话详情渲染历史（含提案卡片内嵌）；
 * - ensureConv 健壮性：404/401 → 新建覆盖 localStorage；
 *   网络错误/5xx → 保留 stored 不清，只读提示「历史加载失败，将重试」；
 * - 竞态：ensureConv 与 greet 两条异步路径任意先后都收敛到正确终态。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/api.js', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    details: Record<string, unknown>;
    constructor(
      code: string,
      status: number,
      message: string,
      details: Record<string, unknown> = {},
    ) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
      this.details = details;
    }
  }
  return { ApiError, get: vi.fn(), post: vi.fn(), postStream: vi.fn() };
});
vi.mock('../src/binding.js', () => ({ undoChange: vi.fn() }));
vi.mock('../src/embed.js', () => ({ isEmbed: () => false }));
vi.mock('../src/router.js', () => ({
  currentRoute: () => ({ view: 'day', date: '2026-11-09' }),
  goDay: vi.fn(),
}));
vi.mock('../src/store.js', () => ({
  me: () => ({ today: '2026-11-09' }),
  invalidate: vi.fn(),
}));
vi.mock('../src/ui/toast.js', () => ({ toast: vi.fn() }));

// Node ≥22 自带 globalThis.localStorage（无 --localstorage-file 时是无方法的坏对象），
// 且 vitest/happy-dom 的 window===globalThis，无法遮蔽它。测试内换成内存实现；
// 浏览器里 localStorage 是原生 Storage，生产代码（chat.ts）零改动。
function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as unknown as Storage;
}
Object.defineProperty(globalThis, 'localStorage', {
  value: makeStorage(),
  configurable: true,
  writable: true,
});

const CONV = '11111111-1111-4111-8111-111111111111';

type ApiMod = {
  ApiError: new (code: string, status: number, message: string) => Error & {
    code: string;
    status: number;
  };
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

function mountDom(): HTMLElement {
  document.body.innerHTML = `
    <div id="app">
      <aside class="chat">
        <header class="chat-head">
          <div><div class="chat-title">日程助手</div></div>
          <button class="chat-new" id="newChat">＋ 新对话</button>
          <button class="ghost small" id="closeChat">✕</button>
        </header>
        <div class="chat-body" id="chatBody"></div>
        <div class="chips" id="chips"></div>
        <form class="chat-input" id="chatForm">
          <textarea id="chatText"></textarea>
        </form>
      </aside>
      <div id="toast"></div>
    </div>`;
  localStorage.clear();
  return document.getElementById('chatBody')!;
}

async function freshChat(): Promise<{ mount: () => void; api: ApiMod }> {
  vi.resetModules();
  const chat = await import('../src/panels/chat.js');
  const api = (await import('../src/api.js')) as unknown as ApiMod;
  return { mount: chat.mount, api };
}

function detailFixture(): Record<string, unknown> {
  return {
    id: CONV,
    messages: [
      { id: 'm1', seq: 1, role: 'user', content: '明天下午4点开组会', createdAt: 1, meta: {} },
      {
        id: 'm2', seq: 2, role: 'assistant', content: '生成了变更提案', createdAt: 2,
        meta: { proposalId: 'p1' },
      },
      { id: 'm3', seq: 3, role: 'user', content: '再加个待办', createdAt: 3, meta: {} },
      { id: 'm4', seq: 4, role: 'assistant', content: '待办已加入提案', createdAt: 4, meta: {} },
    ],
    proposals: [
      {
        id: 'p1',
        status: 'pending',
        preview: [{ kind: 'add', label: '11/10 周二 16:00', after: '组会' }],
      },
    ],
  };
}

function routeGet(api: ApiMod, over: Partial<Record<string, () => Promise<unknown>>> = {}): void {
  api.get.mockImplementation((path: string) => {
    if (over[path]) return over[path]!();
    if (path === 'api/agent/status')
      return Promise.resolve({ mode: 'rules', name: '' });
    if (path === `api/agent/conversations/${CONV}`)
      return Promise.resolve(detailFixture());
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('mount 加载历史（[Chat-fix] 刷新后不发消息即显示）', () => {
  it('GET 详情成功 → chatBody 渲染 4 条消息 + 提案卡片，不新建会话、无欢迎语', async () => {
    const body = mountDom();
    localStorage.setItem('sa.conv', CONV);
    const { mount, api } = await freshChat();
    routeGet(api);

    mount();
    await vi.waitFor(() =>
      expect(body.innerHTML).toContain('待办已加入提案'),
    );
    expect(body.innerHTML).toContain('明天下午4点开组会');
    expect(body.innerHTML).toContain('生成了变更提案');
    expect(body.innerHTML).toContain('变更提案 · 1 项'); // 提案卡片（assistant.meta.proposalId 内嵌）
    expect(body.querySelectorAll('.proposal')).toHaveLength(1);
    expect(body.innerHTML).not.toContain('你好，我可以帮你'); // ensureConv 先到 → greet 跳过
    expect(api.post).not.toHaveBeenCalled();
  });

  it('竞态：status 先回（greet 先渲染欢迎语）→ ensureConv 完成后清空并重渲染历史', async () => {
    const body = mountDom();
    localStorage.setItem('sa.conv', CONV);
    const { mount, api } = await freshChat();
    routeGet(api, {
      [`api/agent/conversations/${CONV}`]: async () => {
        await new Promise((r) => setTimeout(r, 80));
        return detailFixture();
      },
    });

    mount();
    await vi.waitFor(() => expect(body.innerHTML).toContain('你好，我可以帮你'), {
      interval: 5,
    });
    await vi.waitFor(() => expect(body.innerHTML).toContain('明天下午4点开组会'));
    expect(body.innerHTML).not.toContain('你好，我可以帮你'); // 历史清空重渲染，欢迎语不残留
    expect(body.querySelectorAll('.msg.user')).toHaveLength(2);
  });
});

describe('ensureConv 失败路径（[Chat-fix] 健壮性）', () => {
  it('网络错误（ApiError Network）→ 保留 localStorage，bot 提示将重试，不新建', async () => {
    const body = mountDom();
    localStorage.setItem('sa.conv', CONV);
    const { mount, api } = await freshChat();
    routeGet(api, {
      [`api/agent/conversations/${CONV}`]: () =>
        Promise.reject(new api.ApiError('Network', 0, '网络请求失败')),
    });

    mount();
    await vi.waitFor(() => expect(body.innerHTML).toContain('历史加载失败，将重试'));
    expect(localStorage.getItem('sa.conv')).toBe(CONV); // 不清 stored
    expect(api.post).not.toHaveBeenCalled(); // 不静默新建覆盖
  });

  it('5xx → 同样保留 stored 只读提示', async () => {
    mountDom();
    localStorage.setItem('sa.conv', CONV);
    const { mount, api } = await freshChat();
    routeGet(api, {
      [`api/agent/conversations/${CONV}`]: () =>
        Promise.reject(new api.ApiError('Internal', 500, '服务器开小差了')),
    });

    mount();
    await vi.waitFor(() =>
      expect(document.getElementById('chatBody')!.innerHTML).toContain('历史加载失败，将重试'),
    );
    expect(localStorage.getItem('sa.conv')).toBe(CONV);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('404 会话失效 → 新建会话并覆盖 localStorage', async () => {
    mountDom();
    localStorage.setItem('sa.conv', CONV);
    const NEW = '22222222-2222-4222-8222-222222222222';
    const { mount, api } = await freshChat();
    routeGet(api, {
      [`api/agent/conversations/${CONV}`]: () =>
        Promise.reject(new api.ApiError('NotFound', 404, '会话不存在')),
    });
    api.post.mockImplementation(async (path: string) => {
      if (path === 'api/agent/conversations') return { id: NEW };
      throw new Error(`unexpected POST ${path}`);
    });

    mount();
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledWith('api/agent/conversations', {}));
    expect(localStorage.getItem('sa.conv')).toBe(NEW);
  });
});
