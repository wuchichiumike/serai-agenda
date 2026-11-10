# 07 · 网站内置 agent（`server/src/agent`）

这个 agent 有两种模式：配置了 LLM 时走 `llm` 模式，没配置时走 `rules` 模式。两种模式对**业务数据**都只输出「提案」，**不直接写库**（D9）。唯一例外是 `update_persona`（§2）：persona 是 agent 自身设置（名字/偏好备忘），不是日程业务数据，直接写库生效。[SolAudit-C 2026-11-10：16a2d32 上线 update_persona 后按代码现势（server/src/agent/tools.ts `case 'update_persona'` 注释）补记此例外，D9 边界同步见 docs/00。]

## 1. LLM 客户端（`llm.ts`）

只支持 OpenAI 兼容的 `POST {LLM_BASE_URL}/chat/completions`，带 `stream: true` 和 `tools`。不引入 SDK，直接用 `fetch` 加 SSE 解析。

```ts
export interface ChatMsg { role: 'system'|'user'|'assistant'|'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export async function* streamChat(cfg: LlmConfig, req: { messages: ChatMsg[]; tools: ToolSpec[]; signal: AbortSignal; log?: Logger; maxTokens?: number }):
  AsyncGenerator<{ type: 'text'; text: string } | { type: 'tool_calls'; calls: ToolCall[] } | { type: 'finish'; reason: string }>
```
- 按 `index` 累积 `choices[0].delta.tool_calls[]` 的分片。收到 `finish_reason` 后，一次性产出 `tool_calls`。部分 provider 不发 `finish_reason` 直接 `data: [DONE]`：此时也按已积累的分片收尾产出 `tool_calls`（`llm.ts` 168–175）。[SolAudit-C：`log`/`maxTokens` 为后加可选参数，`max_tokens = max(LLM_MAX_TOKENS, req.maxTokens)`；依据 llm.ts 现势签名。]
- 超时用 `AbortSignal.timeout(cfg.timeoutMs)`，和调用方传入的 signal 合并（`AbortSignal.any`）。
- 收到非 2xx 响应或网络错误时，抛 `AppError('LlmUnavailable', …)`。不重试，由用户重新发送。
- 日志里不记录 `apiKey`，也不记录完整的 messages，只记录 token 用量和耗时。

**实测记录（2026-11-09，Tencent Cloud `deepseek/deepseek-flash`）**
- 非流式和 `stream: true` 都返回 200。流式响应的 Content-Type 是 `text/event-stream`，格式是标准的 `data: {...}` 行，以 `data: [DONE]` 结束。
- 这是推理模型：delta 里会出现 `reasoning_content`，并且它**计入 `max_tokens`**。`max_tokens: 8` 时，8 个 token 全部用于推理，`finish_reason` 是 `length`，content 为空。所以每轮请求的 `max_tokens` 至少设为 **2000**（常量 `LLM_MAX_TOKENS`），doctor 的连通性检查至少用 64。
- `reasoning_content` **不转发给前端**，也不存进 `agent_messages`。回传 assistant 的 tool_calls 消息时，不需要带上 `reasoning_content`（已验证，带和不带都返回 200）。
- 流式的 tool_calls 按 `index` 分片下发，`finish_reason` 是 `tool_calls`。测试中模型正确地把「明天」解析成了 2026-11-10，并发出了 `get_days` 调用。
- 系统提示用 `system` 角色（这个 provider 不支持 `developer` 角色）。

## 2. 工具（`tools.ts`）

工具分两类。读工具立即执行，结果作为 tool 消息回传给 LLM。写工具两个：`propose_changes` 只生成提案；`update_persona` 直接写库保存 agent 自身设置（见开头例外说明与 §2 末）。共 10 个工具。[SolAudit-C：16a2d32 后代码现势为 10 工具（tools.ts `toolSpecs()`），原表 9 个缺 `update_persona`。]

| name | 参数（JSON Schema 要点） | 执行 |
| --- | --- | --- |
| `get_days` | `{ from: date, to: date }`，区间不超过 14 天 | `getDayBriefs`，每天的 slots 都完整返回 |
| `get_day_detail` | `{ date }` | `getDayView` |
| `find_entries` | `{ query: string, from?: date, to?: date }` | `search`，取前 10 条 |
| `get_month` | `{ month }` | `getMonthView` 的 todos、habits、money（不含 days） |
| `get_year` | `{ year }` | `getYearView` 的清单部分（wish/travel/shopping/readings/movies）、stats 与年度字段（planRate/notes/sentence/moments/momentsRate） |
| `list_projects` | `{}` | `listProjects`；输出尾行附「已归档 N 个」（PROJECT-REDESIGN p2 归档计数） |
| `get_project` | `{ id }` | `getProject` |
| `free_slots` | `{ date, from?: 8, to?: 22 }` | 返回该日 [from, to] 中没有 slot 的整点 |
| `propose_changes` | `{ summary: string(≤80), ops: Op[] }`，Op 的 JSON Schema 由 `shared/ops.ts` 的 zod 定义经 zod v4 内置的 `z.toJSONSchema()` 生成（全项目统一用 zod v4） | 见 §4 |
| `update_persona` | `{ name?: string(≤40), notes?: string(≤2000), reason?: string(≤200) }`，name/notes 至少其一；name 空串 = 清除名字回落「日程助理」，notes 全文覆盖 | 直接调 `setPersona` 写 `agent_persona` 表（迁移 003），不走提案 |

```ts
export function toolSpecs(): ToolSpec[]
export async function runTool(ctx, name: string, argsJson: string, turn: TurnState): Promise<{ content: string; proposal?: ProposalView }>
```
- 参数解析失败或 zod 校验失败时，**不抛错**，而是把 `{"error":"…","issues":[…]}` 作为工具结果返回，让模型自行修正。
- 工具结果序列化后如果超过 8000 字符，就截断并附上 `"truncated": true`。
- 同一轮对话最多调用 `propose_changes` 一次。第二次调用时，返回错误「本轮已生成提案，请等待用户确认」。

### persona（16a2d32）

`agent_persona` 表（迁移 003）单行 `id='default'`，`{ name, notes }`。`name` 空串 = 未命名，显示与自称回落默认「日程助理」（`DEFAULT_PERSONA_NAME`）；`notes` 是用户偏好备忘。`GET /api/agent/status` 的响应带 `name` 字段（chat 标题显示用；docs/04 端点表的同步由 04 域处理）。[SolAudit-C：依据 routes/agent.ts 36–41、persona.ts 现势。]

## 3. 系统提示（`prompt.ts`）

```ts
export function buildSystemPrompt(input: { today: string; tz: string; view: { name: string; date?: string }; persona: { name: string; notes: string } }): string
```
内容要点（中文，控制在 1200 字以内）：

1. 身份：你是 SerAI Agenda 的日程助手，只处理这本手账里的数据。`persona.name` 非空时身份句为「你是『{name}』…」；为空时提示「目前还没有名字；用户想给你起名时可以接受并用 update_persona 记住」。`persona.notes` 非空时注入「用户对你的偏好备忘（请遵守）」段。[SolAudit-C：16a2d32 后签名与身份段按 prompt.ts 现势更新。]
2. 当前上下文：今天是 `{today}`（周X），时区 `{tz}`；用户正在看 `{view.name}` `{view.date}`。用户没说日期时，日计划页以 `view.date` 为准，其它页面以今天为准。
3. 数据规则：日程按**整点**记录，范围 5–24 点。「下午 3 点到 5 点」表示 15 和 16 两格。半点向下取整，并在回复中说明。
4. 周的约定：「这周 / 下周 X」按周一为一周的开始来理解（D14）。日期一律输出 `YYYY-MM-DD`。
5. 流程：先用读工具确认现状，再调用一次 `propose_changes`。如果时段被占用，在 summary 里说明，并用 `slot.move` 的 `onConflict` 或 `slot.set` 覆盖，不要静默丢失原有内容。
6. 用户只是在查询时，不要调用 `propose_changes`。
7. 回复要简短：一两句话说明你打算做什么。不要复述提案里的每一项，界面会单独展示 diff。
8. 不要编造工具没有返回的数据。

## 4. 回合执行（`runner.ts`）

```ts
export async function runTurn(ctx, input: { conversationId; text; view; userId }, sse: SseStream, signal: AbortSignal): Promise<void>
```
1. 把 user 消息写入 `agent_messages`（`seq = max+1`），`meta.viewContext = view`。
2. 如果 `ctx.config.llm` 为空，走 `rules.runRulesTurn()`（§6），然后 return。
3. 构造 messages：系统提示（含 persona，§3），加上这个会话最近 **20 条**消息（user、assistant、tool 都按原样还原），再加上当前这条 user 消息。
4. 循环，**最多 6 轮工具调用**：
   - `for await (ev of streamChat(...))`：`text` 事件转发为 SSE 的 `delta`，并累积到 assistant 文本；`tool_calls` 事件记下调用列表。
   - 没有 tool_calls 时结束循环。
   - 有 tool_calls 时，写入 assistant 消息（`meta.toolCalls`）。对每个调用：发 SSE `tool:start`，执行 `runTool`，写入 tool 消息，发 SSE `tool:done`。如果产生了提案，再发 SSE `proposal`。
5. 超过 6 轮时，追加 assistant 文本「这次请求比较复杂，我先停在这里」，然后结束。
6. 写入最终的 assistant 消息（`meta.proposalId`），发送 `done`。如果这是会话的第一条消息，用 user 文本的前 20 个字设置会话 title。
7. 任何异常都转换成 SSE 的 `error` 事件，然后关闭流。客户端断开时（signal aborted），中止 LLM 请求，已经写入的消息保留。

`TurnState = { conversationId; messageId; proposalCount: number }`

## 5. 提案（`proposals.ts`）

```ts
export function createProposal(ctx, input: { conversationId; messageId; ops: Op[]; summary: string }): ProposalView
export function applyProposal(ctx, id: string, auth: Auth): { changeId: string; scopes: string[] }
export function discardProposal(ctx, id: string): void
export function listProposals(db, conversationId: string): ProposalView[]
```
- `createProposal`：先用 `OpsSchema.parse` 校验 ops。接着计算 `preview = previewOps(ctx, ops)`。如果 preview 过程中抛出 Op 错误（比如 `slot.move` 的源不存在），**不创建提案**，把错误作为工具结果返回给模型。然后计算 `base_fp`：对 `touches` 涉及的每个键算指纹。最后插入一行 `status='pending'` 的记录。
- `applyProposal`：状态必须是 pending，否则返回 Conflict。在事务里重新计算 `base_fp` 中每个键的当前指纹，有不一致就把状态改为 `stale` 并抛 `ProposalStale`。一致时调用 `applyOps(ctx, ops, { source: 'web-agent', proposalId, summary })`，回填 `change_id`，状态改为 `applied`。
- 撤销已应用的提案时，统一走 `/api/changes/:id/undo`，`undoChange` 会同步把提案状态改为 `undone`（03 §8）。

## 6. 规则后备（`rules.ts` + `shared/rule-agent`）

把 prototype `app.js` 里的 `cnNum`、`DATE_RE`、`TIME_RE`、`parseDate`、`parseTimes`、`cleanContent`、`similarity`、`agent()` 移植到 `shared/src/rule-agent/`，改成纯函数：

```ts
export function ruleAgent(text: string, ctx: { today: string; viewDate?: string; read: RuleReader }): { reply: string; ops?: Op[] }
interface RuleReader { slotsOf(date: string): Record<number, string>; find(keyword: string, date?: string): { date; hour; text } | null }
```
- prototype 产出的 op 结构和新 Op 的对应关系：`add`/`mod` → `slot.set`；`del` → `slot.clear`；`move` → `slot.move`（`replaced` 不为空时用 `onConflict: 'overwrite'`）；`todo` → `todo.add`。
- 「今天」由参数 `ctx.today` 传入，不调用 `new Date()`，方便测试。
- `runRulesTurn`：调用 `ruleAgent`。返回 ops 时调用 `createProposal`，然后发送 `delta`（reply 全文）、`proposal` 和 `done`。
- 测试用例：prototype 阶段已经跑通的 15 句话（见 10 §3），全部要回归。

## 7. 防护

- 单条用户消息最长 2000 字。每个会话最多保留 200 条消息，超出后只保留最近 200 条。
- 同一个会话同一时间只允许一个回合在执行。用进程内的 `Map<conversationId, AbortController>` 控制，新回合到来时返回 409。
- 工具只能读写本库的数据，不提供任何网络访问或文件访问工具。
- 会话归档（d213d94，迁移 004）：`POST /api/agent/conversations/:id/archive` 幂等 204；会话列表排除归档项；归档会话 7 天内详情仍可读（响应带 `archived`），超期由维护任务按 proposals→agent_messages→会话 顺序物理删。[SolAudit-C：routes/agent.ts 43–94、maintenance 现势补记；04 端点表的同步由 04 域处理。]
