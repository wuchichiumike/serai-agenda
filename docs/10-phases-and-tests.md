# 10 · 分阶段实施与测试

每个阶段完成后都要满足三个条件才能进入下一阶段：`pnpm test` 全部通过、`pnpm typecheck` 没有错误、本阶段验收清单逐项通过。每个阶段单独提交一次。

> [SolAudit-C 2026-11-10] 本文件是计划清单，`[ ]` 不回填；全部六个阶段的逐项完成态与证据以 **docs/DELIVERY.md §2 勾检**为准（基线 44b32c4），交付后增量见 DELIVERY.md §8。

## Phase 0 · 脚手架

- [ ] 搭好 pnpm workspace：`shared`、`server`、`web`、`dsh-plugin` 四个包。tsconfig 用 strict，开启 `noUncheckedIndexedAccess`。
- [ ] 配好 eslint 和 prettier。根 scripts 包括 `dev`（server 用 `tsx watch`，web 用 vite，两者并行运行）、`build`、`test`、`typecheck`。
- [ ] 写好 `.gitignore`、`.env.example`（01 §4 全部变量，带注释）。
- [ ] 完成 `shared/limits.ts`、`shared/dates.ts`、`shared/ops.ts`（zod 定义齐全，暂时不需要 handler）。

验收：`pnpm build` 成功；`node -e "require('node:sqlite')"` 不报错。

## Phase 1 · 数据层与写入协议

- [ ] `db/*`、`migrations/001_init.sql`、`domain/rows.ts`、`domain/ops/*`、`apply.ts`、`position.ts`、`summarize.ts`、`preview.ts`、`coalesce.ts`、`undo.ts`。
- [ ] `query/*`、`stats.ts`。
- [ ] `maintenance/backup.ts`。

测试（`server/test/domain/*.test.ts`，使用内存库）：

1. **可逆性（属性测试）**：对每一种 Op，先随机生成一个初始状态，执行 `applyOps`，再 `undoChange`，然后比较全表导出（忽略 `updated_at`），结果必须和初始状态**完全相同**。另外随机生成 50 组多 Op 序列做同样的检查。
2. **slot.move**：覆盖 `fail`、`overwrite`、`swap` 三种模式；源不存在的情况；跨天移动的情况。
3. **合并**：60 秒内同一个 coalesceKey 只产生 1 条 change；撤销后回到第一次编辑之前的状态；61 秒后开始新的一条 change；不同的 key 不合并。
4. **撤销冲突**：A 修改某格，B 再修改同一格，此时撤销 A 应返回 `UndoConflict`；带 `force` 时成功。
5. **position**：连续 60 次插入到同一位置，触发重排之后顺序依然正确。
6. **yearStats**：只统计非空标题；城市先 trim 再去重，并且只统计已勾选的。
7. **规范化**：slot 写入空白文本等于删除；单行字段里的换行被替换成空格。
8. 非法输入：2 月 30 日、hour 25、rate 6、空 patch，都返回 `ValidationError`。

## Phase 2 · HTTP 与鉴权

- [ ] `auth/*`、`http/*`、`routes/*`（agent 路由除外）、`cli.ts` 的 `check-env`、`sessions`、`backup`、`export` 命令。

测试（`server/test/http/*.test.ts`，用 `app.inject`）：

1. 登录成功后返回的 cookie 属性正确；账号或密码错误返回 401，并且两种情况的响应**文案和耗时相近**（用户不存在时也会计算哈希）。
2. 限流：第 6 次失败返回 429，并带 `retryAfterSec`；时钟前进 15 分钟后可以再次尝试。
3. 用 `USERNAME` / `PASSWORD` 调用 `/api/auth/token`（client=`dsh`）能拿到 token，用这个 token 写入时 source 是 `dsh`。如果配置了可选的 agent 账号：它调用 `/api/auth/login` 返回 403，用它的 bearer token 访问 `/api/agent/*` 和 `/api/export` 返回 403。
4. CSRF：cookie 会话发 POST 时，不带 `X-Agenda-CSRF` 返回 403；Origin 不在允许列表返回 403；bearer 请求不受这两条影响。
5. Host 不在允许列表时返回 421。
6. 修改 `.env` 的 PASSWORD 后重启（重新调用 syncUsers），旧会话全部失效；密码不变时重启，users 表的 hash 不变，会话也保留。
7. `/api/ops` 的 source 由服务端决定：cookie 会话写入时 source 是 web；token 的 client 为 `dsh` 时 source 是 dsh。
8. agent 撤销 owner 的 change 返回 403。
9. 日志快照里不包含 `password`、`sat_`、`sa_session=`。

验收：`pnpm agenda check-env` 全部显示 `<set>`；手动 curl 走通「登录 → 写入 → 撤销」。

## Phase 3 · 前端移植

- [ ] 按 06 完成全部模块。逐个移植 prototype 中的视图，每完成一个视图就截图，和 prototype 截图对比，**布局应当一致**。
- [ ] 登录页、最近修改页、保存状态、SSE 自动刷新。

测试：

1. 单元测试（vitest + happy-dom）：`binding.toOp` 覆盖 06 §4 表中的每一行；`withGhosts` 在占位行上首次输入时产生 `*.add`；`router.parse`/`href` 互为逆操作。
2. E2E（Playwright，连接真实的 server 和临时数据目录）：
   - 登录，在日计划第 9 行输入文字，刷新页面后内容还在。
   - 在 tab A 编辑，tab B 在 2 秒内看到更新。
   - 新建项目、删除项目、在 toast 里撤销，项目恢复。
   - 年度页的城市计数等于已勾选、去重后的城市数。
   - 断网（`context.setOffline(true)`）后继续输入，状态显示「离线」；恢复网络后自动保存。
3. 周日起始：2026-11 月格第一格是 11/1（周日）；年历 2026 年 2 月第一格前面有 0 个空格（2026-02-01 是周日）。

## Phase 4 · 网站 agent

- [ ] 按 07 完成全部模块，前端 chat 面板接入真实接口。

测试：

1. 规则后备回归：下面 15 句话在 `today='2026-11-09'`、prototype 示例数据下，产出的 Op 要和预期完全一致：「明天下午3点和导师开会」「把今天9点的事移到10点」「牙医预约推迟一小时」「明天有什么安排」「后天哪里有空」「加个待办：买打印纸」「周五上午9点到11点写报告」「把健身改到周六」「删除牙医预约」「取消明天15点」「把明天9点改成线上会议」「今天晚上8点看电影」「下周三10:30开组会」「11月20号下午两点体检」「清空后天」。预期值从 prototype 的运行结果导出，做成 fixture（`shared/test/fixtures/rule-agent.json`）。
2. 模拟 LLM（本地 HTTP 服务器，返回预先写好的 SSE 分片），覆盖这几种情况：纯文本回复；先读后提案；tool 参数非法后模型自行修正；超过 6 轮被截断；LLM 返回 500 时前端收到 error 事件。
3. 提案生成之后，有人在网页上改了同一格，这时应用提案返回 `ProposalStale`。
4. 同一个会话并发发两条消息，第二条返回 409。

验收：在没配 LLM 时，界面行为和 prototype 一致；配置 `LLM_*` 之后，用自然语言完成一次「查询 → 提案 → 应用 → 撤销」。

## Phase 5 · dsh 插件

- [ ] 先按 08 的「核对记录」核对 API。完成 `client.ts`（实况改名 `agenda-client.ts`，原因见 08 §7 偏差① [SolAudit-C]）、`credentials.ts`、`tools.ts`、`prompt.ts`、`format.ts`。
- [ ] 面板（`panel`）放到最后做。如果 dsh 的 client API 和预期不符，可以只交付工具部分，在 08 §7 记录原因。

测试：

1. 对 `AgendaClient` 做单元测试，使用模拟服务端：首次调用会登录；401 后重新登录一次再重试；连续两次 401 抛错；429 不重试。
2. `credentials`：文件的各种写法（注释、引号、空行）都能正确解析；忽略进程环境里的 `USERNAME`；不读取 `LLM_API_KEY`；错误信息里不包含密码。
3. 集成测试：用 `dsh plugin --profile desktop add <path>` 安装插件，然后在 dsh 会话里说「明天下午4点加一个组会」，网站上能看到这条修改，并且来源徽章显示 dsh。再说「撤销刚才的修改」，内容消失。

## Phase 6 · 部署

- [ ] 完成 `deploy/*`、`agenda doctor`。
- [ ] 按 09 安装，`ACCESS_MODE=both`。

验收：

1. `pnpm agenda doctor` 全部是 ✓。
2. 用手机的蜂窝网络访问 `https://agenda.serainetwork.com`，可以登录、编辑，并实时看到桌面端的修改。
3. 在 tailnet 内的另一台设备上访问 `https://caelum.taila9ec07.ts.net`，同样可以使用。
4. 重启 Mac 后，服务自动恢复，tunnel 自动重连。
5. 用备份文件按 09 §6 的步骤恢复，数据完整。

## 不做 / 之后再说

注册、多用户、提醒和推送、ICS 订阅、分钟级日程、离线编辑、移动端原生 App、Cloudflare Access 集成。这些都等 v1 稳定后再评估。
