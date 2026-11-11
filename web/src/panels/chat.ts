/**
 * 右侧对话面板（docs/06 §7）。替换 prototype 的 mock agent。
 * Phase 4：接真实 /api/agent/*（SSE 消息流 + 提案应用/放弃/撤销/过期态）。
 */

import type {
  AgentStatus,
  ChatMessage,
  ConversationDetail,
  OpPreview,
  ProposalView,
} from '@serai-agenda/shared/views';
import * as api from '../api.js';
import { ApiError } from '../api.js';
import { undoChange } from '../binding.js';
import * as embed from '../embed.js';
import { t } from '../i18n/index.js';
import * as router from '../router.js';
import * as store from '../store.js';
import { toast } from '../ui/toast.js';
import { esc } from '../ui/widgets.js';

type Msg =
  | { role: 'user'; text: string }
  | { role: 'bot'; text: string }
  | { role: 'proposal'; proposal: ProposalView };

const msgs: Msg[] = [];
let typing = false;
let mode: AgentStatus['mode'] = 'rules';
let modelName: string | undefined;
let convId: string | null = null;

const CONV_KEY = 'sa.conv';

function viewContext(): { name: string; date: string } {
  const r = router.currentRoute();
  return { name: r.view, date: r.date ?? store.me()?.today ?? '' };
}

/* —— 提案卡片渲染（沿用 prototype 的 .msg / .proposal 样式和 opHtml 结构）—— */

const OP_TAG: Record<OpPreview['kind'], [string, string]> = {
  add: ['add', 'chat.op.add'],
  mod: ['mod', 'chat.op.mod'],
  del: ['del', 'chat.op.del'],
  move: ['mod', 'chat.op.move'],
  todo: ['add', 'chat.op.todo'],
};

function opHtml(o: OpPreview): string {
  const [cls, nameKey] = OP_TAG[o.kind];
  const body = [
    `<span class="muted">${esc(o.label)}</span>`,
    o.before !== undefined || o.after !== undefined
      ? `${o.before ? `<span class="old">${esc(o.before)}</span> → ` : ''}${esc(o.after ?? '')}`
      : '',
    o.warn ? `<br><span class="muted">${esc(o.warn)}</span>` : '',
  ].join('');
  return `<div class="op"><span class="tag ${cls}">${t(nameKey)}</span><div>${body}</div></div>`;
}

const STATUS_TEXT: Record<ProposalView['status'], string> = {
  pending: 'chat.status.pending',
  applied: 'chat.status.applied',
  discarded: 'chat.status.discarded',
  undone: 'chat.status.undone',
  stale: 'chat.status.stale',
};

function renderMessage(m: Msg): string {
  if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
  if (m.role === 'bot') return `<div class="msg bot">${esc(m.text)}</div>`;
  const p = m.proposal;
  const st = p.status;
  const actions =
    st === 'pending'
      ? `<button class="ghost small" data-chat="discard" data-id="${p.id}">${t('chat.discard')}</button><button class="primary small" data-chat="apply" data-id="${p.id}">${t('chat.apply')}</button>`
      : st === 'applied'
        ? `<button class="ghost small" data-chat="view" data-id="${p.id}">${t('chat.view')}</button><button class="ghost small" data-chat="undo" data-id="${p.id}">${t('chat.undo')}</button>`
        : '';
  return `<div class="proposal ${st}">
    <div class="ph"><span>${t('chat.proposalTitle', { n: p.preview.length })}</span><span>${t(STATUS_TEXT[st])}</span></div>
    ${p.preview.map(opHtml).join('')}
    ${st === 'stale' ? `<div class="pa"><span class="stale-hint">${t('chat.staleHint')}</span></div>` : ''}
    <div class="pa">${actions}</div>
  </div>`;
}

function renderChat(): void {
  const body = document.getElementById('chatBody');
  if (!body) return;
  body.innerHTML =
    msgs.map(renderMessage).join('') +
    (typing ? `<div class="typing">${t('chat.typing')}</div>` : '');
  body.scrollTop = body.scrollHeight;
}

function renderChips(): void {
  const chips = document.getElementById('chips');
  if (!chips) return;
  chips.innerHTML = [0, 1, 2, 3, 4, 5]
    .map((i) => `<button>${esc(t(`chat.chip.${i}`))}</button>`)
    .join('');
}

/* —— SSE 逐事件解析（不能用 EventSource，它只支持 GET）—— */

export async function readSse(
  res: Response,
  on: (event: string, data: unknown) => void,
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i < 0) break;
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue; // 注释（ping 保活）
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      try {
        on(event, JSON.parse(dataLines.join('\n')) as unknown);
      } catch {
        /* 非 JSON data，忽略 */
      }
    }
  }
}

/* —— 会话与发送 —— */

/** 历史加载网络失败时的只读提示行（下次 send 的 ensureConv 会重试） */
function noteLoadFail(): void {
  const text = t('chat.loadFail');
  const last = msgs[msgs.length - 1];
  if (last && last.role === 'bot' && last.text.includes(text)) return;
  msgs.push({ role: 'bot', text });
  renderChat();
}

async function ensureConv(): Promise<string> {
  if (convId) return convId;
  const stored = localStorage.getItem(CONV_KEY);
  if (stored) {
    try {
      const detail = await api.get<ConversationDetail>(
        `api/agent/conversations/${stored}`,
      );
      convId = stored;
      msgs.length = 0;
      // 按消息顺序内嵌提案卡片（assistant.meta.proposalId 关联）
      const byId = new Map(detail.proposals.map((p) => [p.id, p]));
      const placed = new Set<string>();
      for (const m of detail.messages as ChatMessage[]) {
        msgs.push(
          m.role === 'user'
            ? { role: 'user', text: m.content }
            : { role: 'bot', text: m.content },
        );
        const pid = m.meta?.proposalId;
        if (pid) {
          const p = byId.get(pid);
          if (p) {
            msgs.push({ role: 'proposal', proposal: p });
            placed.add(pid);
          }
        }
      }
      for (const p of detail.proposals)
        if (!placed.has(p.id)) msgs.push({ role: 'proposal', proposal: p });
      renderChat();
      return stored;
    } catch (e) {
      // 仅 404/401 视为会话失效 → 新建并覆盖 localStorage；
      // 网络错误（fetch 抛 TypeError → ApiError('Network',0)）与 5xx：
      // 保留 stored 与 localStorage，本次只读提示，convId 留空让下次调用重试。
      if (!(e instanceof ApiError && (e.status === 404 || e.status === 401))) {
        convId = null;
        noteLoadFail();
        throw e;
      }
    }
  }
  const created = await api.post<{ id: string }>('api/agent/conversations', {});
  convId = created.id;
  localStorage.setItem(CONV_KEY, created.id);
  return created.id;
}

function findProposal(id: string): ProposalView | null {
  for (const m of msgs)
    if (m.role === 'proposal' && m.proposal.id === id) return m.proposal;
  return null;
}

async function send(text: string): Promise<void> {
  text = text.trim();
  if (!text) return;
  msgs.push({ role: 'user', text });
  typing = true;
  renderChat();
  let botText = '';
  try {
    const id = await ensureConv();
    const res = await api.postStream(`api/agent/conversations/${id}/messages`, {
      text,
      view: viewContext(),
    });
    await readSse(res, (event, data) => {
      if (event === 'delta') {
        botText += String((data as { text: string }).text ?? '');
        upsertBot(botText);
      } else if (event === 'tool') {
        const d = data as { name: string; status: string };
        if (d.status === 'start') upsertBot(`${botText}\n${t('chat.querying')}`.trim());
      } else if (event === 'proposal') {
        msgs.push({ role: 'proposal', proposal: data as ProposalView });
        renderChat();
      } else if (event === 'error') {
        const d = data as { code: string; message: string };
        if (d.code === 'ProposalStale') markStale();
        else {
          botText = botText || d.message || t('chat.error');
          upsertBot(botText);
        }
      }
    });
    if (!botText && !msgs.some((m) => m.role === 'proposal')) upsertBot(t('chat.noReply'));
  } catch (e) {
    const ph =
      e instanceof ApiError && e.code === 'Conflict'
        ? t('chat.busy')
        : t('chat.sendFail', { msg: e instanceof Error ? e.message : String(e) });
    upsertBot(ph);
  } finally {
    typing = false;
    renderChat();
  }
}

function upsertBot(text: string): void {
  const last = msgs[msgs.length - 1];
  if (last && last.role === 'bot') last.text = text;
  else msgs.push({ role: 'bot', text });
  renderChat();
}

function markStale(): void {
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m && m.role === 'proposal' && m.proposal.status === 'pending') {
      msgs[i] = { role: 'proposal', proposal: { ...m.proposal, status: 'stale' } };
    }
  }
}

async function apply(p: ProposalView): Promise<void> {
  try {
    const res = await api.post<{ changeId: string; scopes: string[] }>(
      `api/agent/proposals/${p.id}/apply`,
      {},
    );
    p.status = 'applied';
    p.changeId = res.changeId;
    store.invalidate(res.scopes);
    renderChat();
    // 跳转到受影响的那一天，并让对应行闪烁（prototype 的 goDay）
    const dayScope = res.scopes.find((s) => s.startsWith('day:'));
    if (dayScope) {
      const hours = p.preview
        .map((o) => /(\d{1,2}):00/.exec(o.label)?.[1])
        .filter((x): x is string => !!x)
        .map(Number);
      router.goDay(dayScope.slice(4), hours);
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'ProposalStale') {
      p.status = 'stale';
    }
    renderChat();
  }
}

async function discard(p: ProposalView): Promise<void> {
  try {
    await api.post<void>(`api/agent/proposals/${p.id}/discard`, {});
    p.status = 'discarded';
  } catch (e) {
    upsertBot(t('chat.discardFail', { msg: e instanceof Error ? e.message : String(e) }));
  }
  renderChat();
}

async function undo(p: ProposalView): Promise<void> {
  if (!p.changeId) return;
  await undoChange(p.changeId);
  p.status = 'undone';
  renderChat();
}

function showResult(p: ProposalView): void {
  const hit = p.preview
    .map((o) => /(\d{4})-(\d{2})-(\d{2})/.exec(o.label))
    .find(Boolean);
  if (hit) router.goDay(`${hit[1]}-${hit[2]}-${hit[3]}`);
}

/* —— 挂载 —— */

export function mount(): void {
  // 刷新后立即加载历史（bug 修复：原来只在首次 send 才 GET）。
  // 与 status 回调里的 greet() 并发安全：ensureConv 成功会清空 msgs 载历史重渲染，
  // greet 有 msgs.length 守卫——谁先到都收敛到正确终态。
  void ensureConv().catch(() => {
    /* 网络失败已在 noteLoadFail 提示，静默等下次 send 重试 */
  });
  renderChips();
  const chips = document.getElementById('chips');
  if (chips) {
    chips.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (b && chips.contains(b)) void send(b.textContent ?? '');
    });
  }
  const form = document.getElementById('chatForm') as HTMLFormElement | null;
  const text = document.getElementById('chatText') as HTMLTextAreaElement | null;
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!text) return;
    void send(text.value);
    text.value = '';
  });
  text?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form?.requestSubmit();
    }
  });
  document.getElementById('chatBody')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-chat]');
    if (!b) return;
    const p = findProposal(b.dataset.id ?? '');
    if (!p) return;
    const act = b.dataset.chat;
    if (act === 'apply') void apply(p);
    if (act === 'discard') void discard(p);
    if (act === 'undo') void undo(p);
    if (act === 'view') showResult(p);
  });

  const newChat = document.getElementById('newChat') as HTMLButtonElement | null;
  newChat?.addEventListener('click', () => void startNewChat(newChat));

  // agent 状态（Phase 4 后端已上线）；status 请求失败时防御性落到 rules 文案，保证有欢迎语
  void api
    .get<AgentStatus>('api/agent/status')
    .then((s) => {
      mode = s.mode;
      modelName = s.model;
      applyChatTitle(s.name ?? '');
      greet();
    })
    .catch(() => {
      mode = 'rules';
      greet();
    });

  if (embed.isEmbed()) setOpen(false);
}

function greet(): void {
  if (msgs.length) return;
  const intro =
    mode === 'llm'
      ? t('chat.greetLlm', { model: modelName ?? 'LLM' })
      : t('chat.greetRules');
  msgs.push({ role: 'bot', text: intro });
  renderChat();
}

/* —— 开启新对话（[Chat-new]，docs/04 §网站agent）—— */

/**
 * 「＋ 新对话」：当前会话有用户消息 → POST 归档（服务端保留 7 天可读，
 * 超期由 purge 物理清理）→ 清本地 → ensureConv 新建 + greet；
 * 空会话只重置本地不发 archive。归档失败 → toast 报错并中止，
 * 当前会话上下文（msgs/convId/localStorage）原样保留。
 */
async function startNewChat(btn: HTMLButtonElement): Promise<void> {
  if (typing) return;
  btn.disabled = true; // 防连点
  try {
    const hasUser = msgs.some((m) => m.role === 'user');
    if (hasUser && convId) {
      try {
        await api.post<void>(`api/agent/conversations/${convId}/archive`, {});
      } catch (e) {
        toast(t('chat.archiveFail', { msg: e instanceof Error ? e.message : String(e) }));
        return; // 中止：不丢当前会话
      }
    }
    msgs.length = 0;
    convId = null;
    localStorage.removeItem(CONV_KEY);
    try {
      await ensureConv();
    } catch {
      /* 新建会话失败：convId 为空，下次 send 的 ensureConv 会重试 */
    }
    greet();
  } finally {
    btn.disabled = false;
  }
}

/* —— 开合 —— */

// [Chat-default-closed] 日程助手默认关闭：只有用户点 ✦ 按钮（或移动端 FAB）才展开
let open = false;
let lastChatName = '';

/** chat 头部标题：persona 命名后显示名字，未命名保持「日程助手」。
 *  桌面侧栏与移动抽屉共用 .chat-title DOM，querySelectorAll 两处都覆盖。 */
function applyChatTitle(name: string): void {
  lastChatName = name;
  for (const el of document.querySelectorAll<HTMLElement>('.chat-title'))
    el.textContent = name || t('chat.title');
}

/** 语言切换后重渲染：消息列表 UI 标签 + chips + 头部标题（历史正文是数据不翻译） */
export function refresh(): void {
  renderChat();
  renderChips();
  applyChatTitle(lastChatName);
}

export function setOpen(v: boolean): void {
  open = v;
  document.getElementById('app')?.classList.toggle('chat-open', v);
}

export function toggleOpen(): void {
  setOpen(!open);
}
