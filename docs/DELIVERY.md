# DELIVERY · SerAI Agenda v1 全量评审与交付报告

- 评审人：qa（t14）· 日期：2026-11-09
- 基线 HEAD：`44b32c4`（工作树干净；OPS-1/OPS-2 已修复，见 §6.1 闭环记录）
- 结论：**v1 六个阶段全部实现并验收通过，全量门禁绿；真机验收 6 项 + dsh 会话集成留用户。**

---

## 1. 全量门禁证据（t14 独立复跑）

| 命令 | exit | 关键输出 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | Done in 416ms（pnpm 11.28.5） |
| `pnpm build` | 0 | shared/server/web/dsh-plugin 四包 Done；web bundle 61.99 kB（zod 不入包） |
| `pnpm typecheck` | 0 | 四包 tsc `Done`（strict + noUncheckedIndexedAccess） |
| `pnpm test` | 0 | **311/311 通过**（shared 46 · server 182 · web 44 · dsh-plugin 39，含真 LLM 冒烟脚本与 E2E 基建） |
| `pnpm lint` | 0 | `eslint .` 零告警 |
| `pnpm agenda doctor`（临时 DATA_DIR + 端口 18983） | 约定 | 1/2/3/6/7/8/9 ✓（8 真 token+logout 204；9 真 LLM 200/1850ms）；4 ✗=tunnel 未启动（LaunchAgent 未装，约定行为）+ 可操作提示；5 ─（ACCESS_MODE=cloudflare） |
| git 历史泄密扫描 | 0 | `.env` 真实值（USERNAME/PASSWORD/LLM_API_KEY）在 `git log --all -p` 全历史 **0 命中**；`PASSWORD=` 命中仅测试夹具与 `.env.example`；`.env`、`deploy/cloudflared.yml` 未被 git 跟踪 |

## 2. docs/10 逐条勾检

### Phase 0 · 脚手架（t1 实现 / 验收并入 t3 前置）
- [x] pnpm workspace 四包、strict + noUncheckedIndexedAccess — 根 `tsconfig.base.json`；`pnpm typecheck` 绿
- [x] eslint/prettier + 根 scripts（dev 并行 tsx watch+vite / build / test / typecheck） — `package.json` scripts
- [x] `.gitignore`、`.env.example`（01 §4 全变量带注释） — 文件在位；check-env 验证（t5）
- [x] `shared/limits.ts`/`dates.ts`/`ops.ts`（26 Op zod 齐全） — `shared/test/ops.test.ts`（17）、`dates.test.ts`（12）
- [x] 验收：build 成功；`node:sqlite` 可用 — 上表

### Phase 1 · 数据层与写入协议（t2 实现 / t3 验收，8/8 组）
1. [x] 可逆性属性测试 — `reversibility.test.ts`（400 单 Op+50 序列+失败回滚，seed 固定）；补强 `op-coverage.test.ts`（26 种 Op 确定性全覆盖+注册表断言）、`undo-project-items.test.ts`（15 条 project_items 级联陷阱 4 场景）
2. [x] slot.move fail/overwrite/swap/源不存在/跨天 — `slot-move.test.ts` 6 用例
3. [x] 合并 60s/61s/异 key/撤销回段首前 — `coalesce.test.ts` + `coalesce-window.test.ts`（60.000/60.001 边界、链式刷新、跨 session）
4. [x] UndoConflict 与 force — `undo.test.ts`
5. [x] 60 连插重排 — `position.test.ts` + `position-rebalance.test.ts`（重排确实触发 max position=32、间距不变量、重排可撤销）
6. [x] yearStats — `stats.test.ts`
7. [x] 规范化（空白=删除、换行转空格） — `normalization.test.ts`
8. [x] 非法输入 → ValidationError — `validation.test.ts`

### Phase 2 · HTTP 与鉴权（t4 实现 / t5 验收，9/9 组）
1. [x] cookie 属性+401 等时 — `auth.test.ts`（HttpOnly/SameSite/Path/Max-Age/Secure；两 401 文案全等+墙钟比值<8+DUMMY_HASH 完整 scrypt）
2. [x] 限流 429+retryAfterSec+15min 解锁 — `ratelimit.test.ts`（双阈值）+ `acceptance-extra.test.ts`（递减 900→300、大小写同桶）
3. [x] token client=dsh→source=dsh；agent login 403、/api/export 403 — `auth.test.ts`、`security.test.ts`
4. [x] CSRF 两条件+bearer 豁免 — `security.test.ts` + 公网 Origin 用例
5. [x] Host 421 — `security.test.ts`
6. [x] 改密失效/不改密 hash 不变会话保留 — `security.test.ts` users 同步
7. [x] source 服务端判定 — `security.test.ts`（[web,dsh,api,api] 序列断言）
8. [x] agent 撤 owner 403 — `security.test.ts`
9. [x] 日志无 password/sat_/sa_session= — `read.test.ts` 快照 + 真实启动 grep 0（t5 复验）
- [x] cli check-env/sessions/backup/export、maintenance purge/scheduler — `maintenance-cli.test.ts`

### Phase 3 · 前端移植（t6 实现 / t7 验收 → t15 修复 → t16 复验转 pass）
1. [x] 单测：toOp 覆盖 06 §4 全 13 行 / withGhosts *.add / router 互逆 — `binding.test.ts`(22) `ghost.test.ts`(5) `router.test.ts`(7) + qa 补 `wire.test.ts`（rate/pick 再点取消、weekMask XOR、ghost 行勾选）+ `sync.test.ts`（状态机 5：offline→退避→saved、4xx 不重试+invalidate、flush 链式、saving 语义）
2. [x] E2E（Playwright 真 server+临时 DATA_DIR）7 场景全绿 — `web/e2e/01-day-basic`（登录→写入→刷新；离线→恢复自动保存）、`02-sse-sync`（tab A→B 2 秒真 SSE+反轮询）、`03-project-cities`（新建→删除→toast 撤销恢复；城市计数=勾选去重）、`04-sunday-start`（11/1 首格；2026-02 前导 0）
3. [x] 周日起始断言 — 同上 04-sunday-start
4. [x] 视觉一致（prototype 为准）— qa 自建基线 `web/scripts/seed-demo.ts`+`visual-qa.mjs` 双端 7 视图截图逐对比对一致（差异仅 06 §10 预期项）
- 缺陷闭环：P3-1（ghost 兄弟控件残留→重复 add→Conflict）、P3-2（toast pointer-events:none）由 t7 发现（f9e533d）→ t15 修复（c698ff6）→ t16 复验全绿（16bd3d8）

### Phase 4 · 网站 agent（t8 实现 / t9 验收，4/4 + 验收）
1. [x] 15 句规则回归 fixture — `shared/test/fixtures/rule-agent.json` + `rule-agent.test.ts`（17 用例）；qa 独立重放校验：vm 钉 Date 跑 prototype 原始 agent()，15/15 reply 逐字一致、ops 13/15 字节级 + 2 查询句 []→null 归一
2. [x] 模拟 LLM 5 场景 — `runner-llm.test.ts`（纯文本/先读后提案/参数非法自纠/6 轮截断/500→error）
3. [x] ProposalStale — `agent-api.test.ts`（409+status=stale+重复 apply Conflict）
4. [x] 并发 409 — `agent-api.test.ts`
- [x] 验收：无 LLM 时界面行为同 prototype（rules 模式，`agent-api.test.ts` 规则回合）；配 LLM_* 自然语言「查询→提案→应用→撤销」— qa 独立重跑 `server/scripts/qa-llm-smoke.mts` 16 断言全过、日志零泄密
- [x] SSE 真 TCP 生命周期（inject 网眼回归钉）— `sse-lifecycle.test.ts`（agent 流）+ qa 补 `events-tcp.test.ts`（/api/events）

### Phase 5 · dsh 插件（t10 实现 / t11 验收，2/2 + 集成标注）
1. [x] AgendaClient 四场景 — `dsh-plugin/test/client.test.ts`（首调登录/401 重登重试一次/连续 401 抛错/429 带 retryAfterSec 不重试）
2. [x] credentials — `credentials.test.ts` + qa 补 `acceptance-extra.test.ts`（忽略进程 env USERNAME/PASSWORD/AGENDA_BASE_URL 只认文件、缺 USERNAME 不泄密码值、tsdown 产物 node import、exports 无悬空）
3. [x] 集成（自动化部分）— `integration.test.ts` 真 server token→apply source=dsh→undo 闭环
4. [~] **dsh 会话内安装插件**（`dsh plugin --profile desktop add` + 自然语言写入/撤销 + 来源徽章 dsh）— 测试环境无法起 dsh GUI，**留用户验收**（docs/08 §7 验收状态行已标）

### Phase 6 · 部署（t12 实现 / t13 验收，本机可验项 5/5）
1. [x] `pnpm agenda doctor` 本机可验证项全 ✓（4/5 外部依赖 ✗/─ + 可操作提示 = 约定行为；全 ✓ 需 install 后真机复跑，见 §4）
2. [x] 静态托管真 listen 头（index no-cache/assets immutable//api no-store/回退）— curl 实测 + `static-headers-tcp.test.ts`
3. [x] SSE 5 分钟保活 — 真跑 300s 连接保持、pings=11（25s 节奏精确）；脚本判分线 off-by-one 见 §6.1 OPS-1
4. [x] 备份恢复演练（临时 DATA_DIR，README §6 五步）— backup→破坏→恢复→slot9 还原/slot10 时点丢弃/integrity ok；pre-migrate 备份门 = `migration-order.test.ts`
5. [x] install.sh bash -n + dry-run 幂等（归一化随机 tmpdir 后逐字节一致）+ 红线静态审（tailscale/sudo/bootstrap 全为提示不代执行；uninstall 只删 com.serai.agenda.* 不删数据；LaunchAgents 零副作用）
6. [x] doctor 12 单测真实性审计（8 项断言 client=doctor+Bearer logout+输出不泄密；9 项断言 max_tokens=64/stream:false/输出不含 key/失败分支退出码）

## 3. 与规格的偏差清单（不改 docs 正文，逐条记录）

| # | 偏差 | 位置/记录 | 评估 |
| --- | --- | --- | --- |
| D1 | `OpHandler.apply` 签名扩展 `created`+`extra` 两参数（重排行写前快照需要）；`preview` 多 `today` 参数（相对日标签） | docs/05 伪代码未列；t2 交付说明 | 实现细节超集，语义不变 |
| D2 | `restoreRow` 用 `INSERT ... ON CONFLICT DO UPDATE` 而非 REPLACE（REPLACE 触发 FK 级联删 project_items 15 条） | `domain/rows.ts`；t3 `undo-project-items.test.ts` 钉死 | 必要正确性偏差 |
| D3 | `src/client.ts` 改名 `agenda-client.ts`（tsdown 输出 lib/client.js 与 tsc 路径冲突） | docs/08 §7 偏差记录①；t11 exports 自洽测试 | 已按 08 流程记录 |
| D4 | `credentialsFile` 默认写死 `/Users/mikewu/Desktop/serai-agenda/.env`（08 原文 ~/Downloads 旧路径作废） | docs/08 §7 偏差记录② | 环境适配 |
| D5 | **路径映射总声明**：docs 全文 `~/Downloads/serai-agenda` 一律映射为项目根 `/Users/mikewu/Desktop/serai-agenda` | 团队约定（goal） | 全局适用 |
| D6 | pnpm 11 用 `allowBuilds`（非 onlyBuiltDependencies）批准 esbuild postinstall | t1 记录 | 工具链版本差异 |
| D7 | 新增 `shared/rule-agent/similarity.ts` 与 YearStats 补 wish 计数字段（02 §4 未列 wishFilled/wishDone） | t2；`stats.test.ts` | 超集，review 页需要 |
| D8 | E2E 凭据经 tmpdir 0600 文件传递（Playwright worker 独立进程 + config 二次求值会重写随机密码） | `web/playwright.config.ts` 注释 | 测试基建，非产品面 |
| D9 | `pnpm agenda doctor` 在外部依赖未装时退出码 1（09 §5 未明说退出码语义） | `doctor.ts`；t13 约定「✗+提示」 | 真机 install 后应全 ✓ |

## 4. 待用户验收清单

**真机 6 项**（详见 docs/DELIVERY-PHASE6.md）：
1. [x] `bash deploy/install.sh` 已执行（2026-11-09 08:44，server+tunnel LaunchAgent 已 bootstrap）；`pnpm agenda doctor` **9/9 全 ✓**（08:47 复跑）。首装踩坑：launchd 首次启动因 TCC Desktop 授权检查慢启动约 70s，doctor 当时误报 3 ✗，kickstart 重启后正常。修复 2 项：`acf09da` doctor 第 5 项兼容 tailscale 1.104+（DNSName 移到 Self 下）；profile `pnpm-workspace.yaml` 固定 storeDir。
2. [ ] 手机蜂窝访问 `https://agenda.serainetwork.com`：登录、编辑、实时看到桌面端修改（本机 curl 公网入口已 200+cf-ray，蜂窝需你手机验证）
3. [x] tailnet 访问：`tailscale serve --bg --https=443` 已配置，`https://caelum.taila9ec07.ts.net/api/health` 返回 200；PUBLIC_ORIGINS 已含双域名，ACCESS_MODE=both
4. [ ] 重启 Mac：服务自动恢复、tunnel 自动重连（需你重启验证）
5. [x] 生产库备份恢复演练：哨兵A→manual 备份→哨兵B→bootout→移走 db→恢复备份→bootstrap→**A 还原、B 按时点丢弃**，DRILL PASS；历史库保留在 /tmp/agenda-recover-*；演练数据已清理
6. [x] dsh 插件：`dsh plugin` CLI 被拒（desktop profile 归应用托管），经 plugin_manager 安装成功。真机修复 1 项：`adf4b97` tsdown 主构建把 @serai-agenda/shared 打进 lib/index.js（workspace 依赖在 profile 无链接）。新会话实测 4 轮：agenda_apply 写入→source=dsh→agenda_get_days 确认→agenda_undo→格子清空，全过。dsh 侧栏 Agenda 面板标签页需 GUI 目测

## 5. 已知限制（v1 范围外，docs/10「不做」清单）

注册、多用户、提醒推送、ICS 订阅、分钟级日程、离线编辑（断网可输入+恢复自动保存，非完整离线）、移动端原生 App、Cloudflare Access。

其它工程性限制：
- **inject 测试网眼（根因记录）**：`app.inject` 拿不到 `@fastify/static`（send）在 setHeaders 之后写的默认头，Phase 2/3 全绿期间 assets 实际是 `public, max-age=0`（ec5d2a1 发现并一行修复 `cacheControl:false`）；同类「真实服务器语义」网眼还有 Node≥16 `req.raw 'close'`（ae0ab7e，openSse 改挂 reply.raw）。两者均已补真 listen/TCP 回归（`static-headers-tcp.test.ts`、`events-tcp.test.ts`、`sse-lifecycle.test.ts`）。**规约：涉及响应头/流生命周期的测试必须真 listen。**
- web bundle 61.99 kB（gzip 19.9 kB）：shared 子路径导出（./ops ./views ./limits ./dates，纯 exports 映射零逻辑）使 web 不再打包 zod，94→61.8KB；zod 子路径深导入受 eslint deep-imports 规则限制一事已由该导出方案消解。
- chat.ts 的 Phase 3 占位 404 死分支已在 c698ff6 清理（send 404 文案、discard 吞错改失败上报、status 注释）。

## 6. 未决项与交接

### 6.1 OPS-1 / OPS-2（已闭环，t17 → commit `44b32c4`）
- **OPS-1** 已修：`server/scripts/ops-sse-keepalive.mts` 判分线改 `floor((DURATION-1)/25)`（300s 阈值 12→11，消除边界 ping 误报；60s 阈值 2 不变）。ops 自测 SECONDS=60 收 2 ping PASS、SECONDS=120 收 4 ping PASS。服务端行为在 t13 已实证正确（300s 连接保持、pings=11、事件实时送达）。
- **OPS-2** 已修：`deploy/uninstall.sh` 注释如实说明该命令关闭本机 443 端口整个 tailscale serve 映射（文件头摘要同步），执行前 `read -p` 确认仅 y 才执行，非交互跳过并打 ⚠ 警告；dry-run/非交互/交互拒绝三分支实测，本机 serve 配置零变更。

### 6.2 门禁基线声明
本报告 §1 全量门禁数字（311/311 等）由 qa 基于 HEAD `56c6765` 复跑；captain 在 t17 落地后于 HEAD `44b32c4` 复核最终门禁：`pnpm test` 311/311、`pnpm typecheck` 四包全绿、工作树干净、`.env` 与 `deploy/cloudflared.yml` 未被 git 跟踪。t17 仅验收脚本阈值与注释变更，与预期一致。

## 7. 证据链（commits）

`a1e4e6e` P0 → `0a88b2e` P1 → `d199de0` P1 验收 → `a0c3557` P2 → `f926bee` P2 验收 → `742e320`+`cf7c77e` P3 → `f9e533d` P3 验收（发现 P3-1/2）→ `0223c89`+`ae0ab7e` P4 → `d03e509` P5 → `c9be946` P5 fix → `7bdcb9e` P5 验收 → `c698ff6` P3 fix → `16bd3d8` P3 复验 → `136a661` P4 验收 → `ec5d2a1` P6 → `56c6765` P6 验收 → `eace82a` 全量评审报告 → `44b32c4` P6 fix（OPS-1/2，t17）。
各阶段证据文档：docs/DELIVERY-PHASE6.md（Phase 6）；其余阶段证据内嵌于对应测试文件与本文件 §2。

## 8. 交付后增补（[SolAudit-C] 2026-11-10 补记 · HEAD 054486d）

§1–§7 的基线是 `44b32c4`（311/311）。此后主项目又落地 45 个提交（用户验收驱动的迭代），本报告未覆盖，补记如下（详证在各提交说明与 docs/PROJECT-REDESIGN、docs/06 §11–§13）：

- **真机验收收口**：`80dc043`——1/3/5/6 项通过（doctor 9/9、tailnet 200、备份恢复 DRILL PASS、dsh 插件五轮全过），蜂窝/重启两项留用户（§4 已同步）。
- **品牌**：`8296338`/`a942ae4`/`74567f8`/`8ccc2cb` logo 与资产。
- **i18n**：`8ede0c7`+`1542734`（zh/en 框架+设置页）→ `95d0ab1`+`b7bca9b`（扩至 7 语言 zhtw/ja/ko/es/fr，现势各 **297 key** 对齐）。
- **移动端**：`1ba276b` 响应式外壳（≤768px）+ `e0ab7a5`/`58425c5`/`05ea530` 选择器与标题；沙箱的「重复日计划」试验**已取消未合并**（docs/00 交付后注记）。
- **数据层扩展**：`7863ea5`+`dbe0185` 电影 released/note（迁移 005）；`d213d94` 会话归档（迁移 004）；`16a2d32` agent persona（迁移 003，`update_persona` 直写例外见 07/00）。
- **项目页改版**：`64ca46f` 方案 → p1–p3（`49fc3f5`/`c4fb8fe`/`76579e5`）→ v2 组模型放开+hardDelete（`0e5d59d`–`90329d0`，迁移 006，Op 26→32）→ v3（`b58999d`–`ab42d37`，迁移 007）→ v4 虚项改回实项 3×3（`6a1e630`+`cad598b`，迁移 008）→ 导航顺序 `d915ccd`。
- **稳定性**：`46389a7` add-moment 竞态修复；`dc57208` /assets/* 缺失改 404 no-store（不再回退 index.html）。
- **主题移植（本报告的点名缺项）**：`4896b31` [Theme-port] 霜蓝瓷/夜墨双主题从 design-lab 沙箱**外科式移植**——仅主题机制（`web/src/theme.ts` 三主题运行时 + `styles.css` 色令牌化 + 设置页外观组 + `data-theme` 首帧内联 + `sa.theme` 持久化 + 9 条单测），**明确排除**沙箱夜班功能、全部动效与其它未合并特性；`054486d` [Theme-fix] iOS 主屏状态栏 `black-translucent` 随主题。移植时门禁 `pnpm test` **471/471**（4896b31 提交说明记录；`054486d` 为 meta 属性一行修复，未重跑记录）。
- 各阶段历史测试计数（311/371/378/379/397/422/441/450/454/461/462/468/471 等）随功能递增属正常演进；§2 的「26 种 Op」是 44b32c4 时点的历史记录，现势 32 种（docs/03 §1 注记）。
