# SolAudit-C · agent / dsh-plugin / 横切文档审计

- 审计器：执行器 C（agent 与插件实现 + 横切文档域）· 日期：2026-11-10
- 基线：主项目 HEAD `054486d`（不含 serai-agenda-test；design-lab/ 为演示产物不在范围）
- 核对模型：本地 `gpt-6.1-sol`（`/v1/responses`，reasoning=medium，status=completed，94 条逐条判定），输入为 docs/07、docs/08、docs/00 全文 + 从源码逐文件核实的代码现势事实摘要
- 红线执行：**代码零修改**；仅写/改文档，全部带 `[SolAudit-C]` 注释与依据

## 统计

- **文档过时 24 处已修**（07×7、08×8、00×3、01×2、02×4、03×2、05×2、10×2、DELIVERY×1、README×1，按问题合并计）
- **代码缺陷 2 项待修（P2×2，只报告未动代码）** + 1 项锁定决策张力（D9，已按现势落文档、建议用户确认）
- **跨文档矛盾 12 项已消除**（本域修 9 项；04/06 的 3 项经核对已由 SolAudit-B `9fb8cfd` 落位，未重复改）

## ① docs/07（网站 agent）vs `server/src/agent` + `routes/agent.ts`

| 项 | 判定 | 处置 |
| --- | --- | --- |
| §2 工具表 9 个 | **文档过时**：代码现势 10 工具，缺 `update_persona`（16a2d32 已上线主项目，persona.test.ts + tools.test.ts 4 组用例在位） | 已补第 10 行（name≤40/notes≤2000/reason≤200，直写 `agent_persona` 不走提案） |
| §2 引言「只有一个写工具 propose_changes」+ 开头「都不直接写库（D9）」 | **文档过时（边界）**：`update_persona` 直写；代码注释声明为有意偏差（persona 非业务数据） | 已改写为「业务数据只提案；persona 为例外」并指向 00/D9 |
| §2 get_year 行「清单部分和 stats」 | 文档过时：现势还返回 planRate/notes/sentence/moments/momentsRate | 已补 |
| §2 list_projects 行 | 文档过时：输出尾行附「已归档 N 个」（PROJECT-REDESIGN p2） | 已补 |
| §1 streamChat 签名 | 文档过时：req 增可选 `log`/`maxTokens`；provider 无 `finish_reason` 直接 `[DONE]` 时按已积累分片收尾 | 已补（llm.ts 60/168–175） |
| §1 实测记录（2026-11-09 Tencent deepseek-flash） | **一致**：system 角色、max_tokens≥2000（`LLM_MAX_TOKENS`）、doctor≥64、reasoning_content 不转发不入库、按 index 分片、409/超时/不重试/日志脱敏逐条对得上代码；带日期历史记录保留不改写 | 未动 |
| §3 buildSystemPrompt 签名与要点 | 文档过时：缺 `persona` 入参；身份段随 persona.name 变化、notes 注入「偏好备忘（请遵守）」 | 已更新签名与要点 1 |
| §4 回合流程 1–7 | **一致**：user 落库+viewContext、无 LLM 走 rules、最近 20 条、最多 6 轮、超限文案、title 前 20 字、异常转 SSE error、`TurnState` 全对；SSE `tool` 事件带 `status:'error'` 态（04 表已载，07 措辞涵盖） | 仅步骤 3 补 persona |
| §5 提案 | **一致**：OpsSchema.parse→previewOps 抛错不落提案→base_fp→apply 指纹校验→stale/ProposalStale→undoChange 同步 undone，全对 proposals.ts | 未动 |
| §6 规则后备 | **一致**：rule-agent 导出（cnNum/DATE_RE/TIME_RE/parseDate/parseTimes/cleanContent/similarity→LCS/ruleAgent）与 §6 移植清单一一对应；op 映射 add/mod→slot.set、del→slot.clear、move→slot.move(overwrite)、todo→todo.add 属实 | 未动 |
| §7 防护 | 文档过时：缺会话归档生命周期（d213d94/迁移 004：archive 幂等 204、列表排除、7 天可读、purge 顺序） | 已补第 4 条 |
| persona 在 07 的整体记载 | 文档过时：07 原零记载 | 已新增「persona」小节（表/单行 default/空名回落/status.name） |
| **跨域报告**：`GET /api/agent/status` 返回 `name`（routes/agent.ts 36–41）vs docs/04 端点表 | 04 由 A 域管 | **经核对 SolAudit-B 已在 04 补 `AgentStatus.name` 与 archive 端点（9fb8cfd），不重复改** |

## ② docs/08（dsh 插件）vs `dsh-plugin/src`

| 项 | 判定 | 处置 |
| --- | --- | --- |
| §4 工具表 | **一致**：10 个 `agenda_*` 与 tools.ts 注册逐一对应（get_days/get_day_detail/find/get_month/get_year/list_projects/get_project/apply/undo/recent_changes）；31 天上限、limit=20、dsh 全部+其它 5 条、force 冲突转述等细节属实 | 补 get_year(released/note)、list_projects(归档尾行)、get_project(groups 渲染+空名回退) 三行 |
| §4 Op 速查表「应含 32 Op」 | **代码缺陷 P2**：`OP_QUICKREF` 头注释称 32 种，实际列 **31 行——缺 `project.unarchive`**；且 `movie.add/patch` 行缺 `released`/`note`（shared/ops.ts 现势 32 种为准，26+5 组模型+1 hardDelete 口径对得上） | 只报告（§7 新增核对行）；文档正文不动速查表数值 |
| §4「ops 参数的 JSON Schema 由 shared/ops.ts 生成（和 07 §2 共用）」 | **代码违反文档**→按现势裁决：插件侧实为 `items:{type:'json'}` + 描述附速查表 + 本地 `OpsSchema.safeParse`；z.toJSONSchema 只用于网站 agent。文档改述 | 已改写（07 §2 侧该行属实保留） |
| §4 `output?` | 文档内自相矛盾（§7 核对记录明确 output 必填） | 已去问号并注明 `{text}` 模式 |
| §2 credentialsFile `~/Downloads/serai-agenda/.env`（yaml+Config 默认） | **跨文档矛盾**：§7 偏差② 已声明 Desktop 作废旧路径；代码 config.ts/cordis.patch.yml 均为 `/Users/mikewu/Desktop/serai-agenda/.env` | 正文两处已同步 Desktop |
| §1 树 + §3 代码块 `client.ts` | 跨文档矛盾：§7 偏差① 已记录改名 `agenda-client.ts` | 正文两处已同步 |
| §2 安装命令 | 文档过时（实况）：desktop profile 归应用托管，`dsh plugin` CLI 被拒 → plugin_manager 安装成功（adf4b97 修 tsdown 打包 shared） | 已加实况注记 |
| §3 凭证/客户端行为 | **一致**：token 内存缓存/5min 余量/并发共享/401 重试一次/429 不重试带 retryAfterSec/AgendaError/baseUrl 凭证优先逐条对上 agenda-client.ts；credentials 解析支持 `export` 前缀与行尾注释（超集，已补记） | 小补 |
| §7 核对记录 | **7+ 行确认**：现 8 行（4 类 API 签名、systemPrompt、webServer、面板、registry、偏差、验收），带日期历史结论与代码不冲突，全部保留 | 追加 2 行（2026-11-10 验收状态更新 + 速查表逐条核对） |
| §7「安装插件留待用户验收」 | 文档过时：80dc043 真机五轮全过、DELIVERY §4.6 | 已更新（历史行保留） |

## ③ docs/00 锁定决策 D1–D16 与产品范围

- **D4**「所有写入都走 applyOps」：`setPersona` 直写构成例外 → 已限定为「业务数据」，persona 边界补记（依据 tools.ts 注释 + persona.ts）。
- **D9**「agent 只能提案」：同上张力。模型判定「代码违反文档，代码注释不能自行修改锁定决策」→ 处置：文档按现势记录边界，并在 docs/00 明示这是**约束范围的调整，建议用户正式确认**（不假称原文允许）。
- 其余逐条对现实**一致**：D1 Node+Fastify/pnpm workspace ✓；D2 node:sqlite/WAL ✓；D3 DATA_DIR ✓；D5 change 快照撤销 ✓（注：persona 变更不在撤销范围，边界已写明）；D6 只监听 127.0.0.1:8080 ✓（install/doctor 7 项在验）；D7 一账号两会话+source ✓（token→dsh 闭环真机过）；D8 .env scrypt ✓；D10 dsh 直写 ✓（confirmWrites=false 五轮全过）；D11 Vite+原生 TS ✓；D12 hash 路由 ✓（#/settings 新增不违）；D13 整点 5–24 ✓（limits HOUR_MIN/MAX=5/24、slots CHECK）；D14 UI 周日/NL 周一 ✓（WEEKDAYS 周日起始、07/08 提示周一）；D15 三计数只读 ✓（yearStats 派生不存表）；D16 TZ_NAME 默认 Asia/Shanghai ✓（config/limits）。
- 产品范围 4「网站内置 agent」：已补 persona 例外一句（经 D9 注记承载）。
- **「待用户确认」节已过时 → 已更新**：1/2/4 划线确认在位；第 3 项改「已按默认验收」（真机五轮）；新增「交付后状态注记」：重复日计划**已取消**未进主项目；沙箱功能**未整体合并**（仅主题外科式移植 4896b31+054486d，夜班/动效明确排除）。

## ④ docs/10 与 DELIVERY 完成态

- docs/10 六阶段 `[ ]` 为计划原样，DELIVERY §2 已逐条勾检全过 → 一致；docs/10 顶部已加指向 DELIVERY 的说明行；Phase 5「client.ts」已注记改名实况。
- DELIVERY 基线 44b32c4（311/311）之后 45 个提交**全部未入报告** → 新增 **§8 交付后增补**：真机验收收口（80dc043）、品牌、i18n 7 语言 297 key、移动端、迁移 003–008（persona/归档/movie 字段/组模型/清行/补行）、项目页 v1–v4 全链、导航顺序 d915ccd、静态守卫 dc57208、**主题移植 4896b31/054486d（点名缺项，已补记）**；门禁数字按提交记录引用（471/471 为 4896b31 记录值，未冒充 054486d 复跑）；§2「26 种 Op」标注为 44b32c4 时点历史。
- DELIVERY-PHASE6：doctor 九项/静态头/安装脚本/备份演练叙述与现状无冲突（其「schema_version=2 最新」为当时时点输出样例，历史证据保留）。

## ⑤ README（根）

- 恢复步骤（bootout→移走→cp→bootstrap→doctor）与 docs/09 §6、deploy/uninstall/install.sh 实况一致；日常命令 5 条与 cli.ts 一致；升级三步与 09 §7 一致；Tailscale/Cloudflare 指引与 install 脚本行为一致 → **无需改**。
- i18n 节「253 key」→ 实测 zh/en 各 297 key → **已改 297**（注明旧值为 95d0ab1 时点）。

## ⑥ 横切矛盾清单（12 项）与裁决

| # | 矛盾 | 裁决（以代码为准） | 落点 |
| --- | --- | --- | --- |
| 1 | Op 数量：docs/03 §1 列 26 vs shared/ops.ts 32 vs 插件速查表称 32 实列 31 | 32 种为准（26+5 v2+1 unarchive） | 03 已改 32；速查表缺陷 P2 报告 |
| 2 | 组模型：02 不变量3「恰好 15 行 3×5」/03「15 个空条目行」/04「items[3][5]」vs 代码 v4「3 组×3 条=9 行基线，grp/idx 非负可增删」 | 9 行创建基线+可变模型（9 非永久总数） | 02/03 已改；04 已由 B 改 groups（9fb8cfd） |
| 3 | 迁移数量：02 只见 001/schema_version=1 vs 现势 8 个迁移/schema=8 | 补 002–008 清单注记，001 DDL 保留历史快照身份 | 02 已改 |
| 4 | 语言数/key 数：README 253 vs 代码 7 目录各 297 | 297 | README 已改；06 §12 由 B 记 297（一致） |
| 5 | 导航顺序：d915ccd 日→月→年→项目 vs 06 原无记载 | 06 由 B 已补导航行；目录树序≠导航序，不判违规 | 已闭环（B） |
| 6 | 项目路径：01 §4/08 §2/09 §1 `~/Downloads/serai-agenda` vs 实况 Desktop | Desktop（D5 全局映射）；01/08 正文就地更新；09 依 D5 约定保留全局映射不逐处改 | 01/08 已改 |
| 7 | credentialsFile：08 正文 ~/Downloads vs §7②/代码 Desktop | Desktop | 08 已改 |
| 8 | 客户端文件名：08 §1/§3、docs/10 Phase5 `client.ts` vs 代码 `agenda-client.ts` | 改名（tsdown 输出冲突，§7① 依据） | 08/10 已改 |
| 9 | movie 字段：03 §1 无 released/note vs schema（迁移 005）/format.year 已展示 | 补字段 | 03 已改 |
| 10 | 04 `status.name` 缺载（routes/agent.ts 返回 name） | 04 域 | B 已补（9fb8cfd），不重复 |
| 11 | 04 archive 端点缺载 | 04 域 | B 已补（9fb8cfd），不重复 |
| 12 | 插件 ops「JSON Schema 由 shared 生成（与 07 共用）」vs 代码 json items+本地 safeParse | 按代码改述；07 侧 z.toJSONSchema 属实 | 08 已改 |

## 代码缺陷清单（只报告，未动代码）

1. **P2** `dsh-plugin/src/tools.ts` `OP_QUICKREF`：头注释「32 种 Op」名不副实——清单实列 31 行，**缺 `project.unarchive`**（模型无法从速查表得知恢复归档的写法）。修法：补一行 `- project.unarchive: id  恢复已归档项目`。
2. **P2** 同文件速查表 `movie.add`/`movie.patch` 行缺 `released`/`note` 字段（schema 005 起已有，format.year 已展示），模型写电影卡会漏字段。修法：两行补字段。
3. **建议用户确认**（非缺陷）：`update_persona` 直写与锁定决策 D9/D4 的绝对文字存在张力；代码注释自declare 例外，文档已按现势落边界（00/D4、D9，07 开头与 §2），建议用户对该范围调整做一次正式确认。

## 一致项（抽查通过，未动）

07 §1 实测记录、§4 回合流程、§5 提案、§6 规则后备；08 §2 挂载四步、§3 客户端语义、§5 提示段、§6 面板交付态、§7 前 6 行核对记录；docs/00 D1–D16 其余各条；README 恢复/命令/升级全部；docs/10 Phase 结构与 DELIVERY §2 勾检对应关系。
