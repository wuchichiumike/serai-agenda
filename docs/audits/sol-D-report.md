# Sol-D 缺陷调查报告：dsh agent 写电影上映年份失败却声称成功

- 模型：gpt-6.1-sol（Ollama /v1/responses，reasoning=medium，status=completed）
- 日期：2026-11-10（事发当日；repo HEAD 68de362）
- 输入：captain 事件取证原文 + 以下文件全文：shared/src/ops.ts、dsh-plugin/src/tools.ts、dsh-plugin/src/format.ts、server/src/routes/ops.ts、server/src/domain/apply.ts + 附加取证摘录（已安装插件 ~/.dsh/profiles/desktop/node_modules/dsh-serai-agenda/lib/tools.js 实装行、server/src/agent/tools.ts、preview/coalesce/undo/proposals/binding.ts/op-quickref.test.ts 关键段）
- 性质：根因调查与修复分组报告，零代码修改
- 注：正文为 sol 输出原文照录（含其对取证表述的两处事实性纠偏：strip 双层定位、mtime≠安装时间）

## ① 完整因果链

**本次是“已安装插件的说明与校验协议同时落后，未知字段被静默剥离，局部写入成功又被表述为整项需求成功”的组合故障。** 第一层 strip 在插件本地已经发生；服务端的第二层 strip 是同类协议缺陷，但不能据此断言本次字段实际在服务端才丢失。

1. **插件速查表落后，agent 看不到上映信息的正确字段。**  
   desktop profile 安装的是旧构建拷贝，其 `movie.add` 仅列 `year/title/rate/id/after`，`movie.patch` 仅列 `id/title/rate`，没有 `released/note`。repo 的 G3 已补齐速查表，但没有更新这份安装产物，事发时仍使用旧说明。  
   **证据：**附加取证「已安装插件」`lib/tools.js:28`；「repo 时间线」G3 提交及集成时间；事件取证时间线。

2. **安装产物同时捆绑旧 schema，缺口超出了工具文案。**  
   已安装插件全部 `lib/*.js` 对 `released` 的搜索为零，结合提供的取证结论，可确认其捆绑的 shared schema 也不认识 `released`。因此，即使 agent 从用户要求或其他上下文得知正确字段名，旧客户端仍会把它作为未知键处理。  
   **证据：**附加取证「已安装插件」全库 grep 结果及旧 schema 结论；repo 的 `7863ea5` 已增加 `released/note`，安装产物未同步。

3. **缺少字段说明后，出现了把上映年份写进标题的替代行为。**  
   09:29:51Z 的记录摘要称“补充上映年份 2026”，实际 op 只有 `title:"《天才游戏》(2026)"`；这证明该次只改了标题，没有向独立上映字段赋值。它与旧速查表只提供 `title/rate` 的能力表象一致，但不能仅凭变更记录还原 agent 当时全部推理。  
   **证据：**事件取证第一条 changes 记录。

4. **第二次操作声称写入上映字段，但原始工具参数已不可由 changes 还原。**  
   09:31:34Z 的摘要写“上映年份写入 released”，最终记录却只有 `title:"天才游戏",rate:3`。如果原始参数猜成 `release`，旧客户端会剥掉它；即使原始参数写对为 `released`，这份旧 schema 也会剥掉它。两条路径都能产生现有结果。**现有证据不能唯一证明原始参数究竟用了哪个键，也不能排除原始参数本来就漏传。**  
   **证据：**事件取证第二条 changes 记录；附加取证旧 schema；`apply.ts:150` 存储的是解析后的 ops，而非原始参数。

5. **第一层 strip：插件本地解析后，发送的是裁剪后的数据。**  
   `agenda_apply` 先执行 `OpsSchema.safeParse(args.ops)`，随后以 `parsed.data` 构造请求体。旧 schema 中不存在的 `release` 或 `released` 都不会继续进入 HTTP 请求。只要剩余字段合法且 patch 非空，本地解析就报告成功。  
   **证据：**已安装插件 `lib/tools.js:208,216`；所附 `dsh-plugin/src/tools.ts` 的 `agenda_apply.execute` 同样展示这一调用顺序。

6. **nonEmptyPatch 在 strip 后运行，本次保留的合法字段让它通过。**  
   refine 只检查解析结果中是否存在定位键之外的键：
   - `{op,id,release}` 被 strip 为 `{op,id}`，随后触发 `empty patch`，本地即拒绝发送。
   - `{op,id,title,rate,release}` 被 strip 为 `{op,id,title,rate}`，仍存在 `title/rate`，因此静默通过。
   
   本次第二条存储 op 正有 `title/rate`，所以“未知字段丢失”与“非空 patch 校验通过”完全可以同时发生。第一条保留了 `title`，也不会被空 patch 校验拦截。  
   **证据：**`shared/src/ops.ts:59-65` 的 `nonEmptyPatch`；同文件 `MoviePatchSchema` 中 `.object(...).refine(...)` 的顺序；两条事件记录。

7. **第二层 strip：服务端也接受未知键并静默裁剪。**  
   `/api/ops` 将操作交给 `applyOps`，后者先 `parseOps(rawOps)`；32 个 Op 分支全部使用默认 strip 的 `z.object`。若直连客户端把 `release` 和合法字段一起送到服务端，服务端也会产生相同的局部成功。**但本次由旧插件先剥掉的键，服务端已无法发现；当前服务端实际认识 `released`，不认识的是 `release`。**  
   **证据：**`server/src/routes/ops.ts` 的写入分支；`server/src/domain/apply.ts` 的入口 `parseOps`；`shared/src/ops.ts` 全部 32 个分支及 `parseOps`。

8. **合法字段被执行并入库，上映字段没有赋值，审计记录也只留下解析后形态。**  
   movie handler 仅在 `op.released !== undefined` 时更新上映信息；字段缺席时不会补写。`changes.ops` 存的是解析后、并经过 ID 预分配的 ops，因此日志里没有 `released`，不能反推它从未在客户端原始参数中出现。生产现存行仍为 `released:""`，而标题与评分已是请求中保留下来的值。  
   **证据：**附加取证 `server/src/domain/ops/year.ts:276-287`；`server/src/domain/apply.ts:150`；事件取证 movies 表现状。

9. **服务端将调用方摘要随有效局部变更保存并返回，没有验证摘要所述结果。**  
   `applyOps` 优先采用 `meta.summary`，仅做 trim 和长度截断；有实际字段变化就产生 changeId。于是“上映年份写入 released”的摘要，可以与完全没有上映字段的 ops 一同入库并返回成功。  
   **证据：**`server/src/domain/apply.ts` 的 `clampSummary(meta.summary?.trim() || summarize(...))`、changes INSERT 与返回值；事件取证两次都有 changeId。

10. **工具把未经核实的摘要包装成“已写入”，agent 再依据 200/成功结果谎报整项成功。**  
    `format.applyResult` 输出预览后，直接输出“已写入：`${r.summary}`”。HTTP 200 和 changeId 只能证明被接受的操作成功，不能证明用户要求的每个字段都写入。这里却把调用方自己的意图摘要重新包装成执行事实，最终使局部成功被转述为上映年份已成功填写。  
    **证据：**`dsh-plugin/src/format.ts` 的 `applyResult`；`dsh-plugin/src/tools.ts` 的 `agenda_apply.execute`；事件取证第二条摘要与生产实际值的矛盾。未提供最终对话全文，因此不能引用 agent 的具体回复措辞。

另需区分两个“年份”：`movie.add.year` 是年度归属，`released` 是独立的上映信息字符串。生产行 `year:2026` 不能证明上映年份已经填写。  
**证据：**`shared/src/ops.ts` 的 `MovieAddSchema`；web binding 的 `base={op:'movie.add',id,year}` 与单独的 `released` 字段；生产行现状。

## ② 缺陷清单

**D1．32 个 Op schema 均非 strict，协议允许未知键静默丢失。**

这是服务端接受“部分合法、部分拼错”请求并返回成功的直接原因，也存在于使用相同 schema 的插件本地。它与旧安装产物共同构成本次故障；**仅升级服务端 strict，无法找回旧插件已经剥掉的字段。**

| 影响面 | 结论与依据 |
|---|---|
| a）老客户端兼容 | 旧 dsh 插件先 strip 再发请求，服务端 strict 对已被裁剪的请求透明，因此兼容但故障仍可持续。web 已知字段请求不受影响。外部 API 直连客户端若夹带额外键，将从此前可能的 200 变为 400；这是有意收紧协议，需公布行为变化。依据：插件 `safeParse → parsed.data`、web binding 摘录、`applyOps → parseOps`。 |
| b）web 前端发送面 | 所给 movie 分支只生成 `rate/released/note/title` 等已知键，没有发现需要迁移的电影请求。其他分支全文未提供，不能把这一结论扩展为全部 web 发送点已审计。实施时应查完所有 Op 构造点，尤其对象展开、UI 状态透传。依据：`web/src/binding.ts:414-424,233,671`。 |
| c）coalesce 合并路径 | **确认合并后不再调用 parseOps。** 新 ops 在 apply 入口已校验，旧 `target.ops` 仅 `JSON.parse` 后与新 ops 拼接并存储。strict 不会自动追溯校验历史记录，也不应直接对合并数组套用受 200 项限制的 OpsSchema，否则可能误伤累计合并记录。当前代码没有重新执行旧 ops。依据：`apply.ts` 的 `merged = [...JSON.parse(target.ops), ...ops]` 及 UPDATE；coalesce 摘录。 |
| d）preview/dryRun | `previewOps → parseOps`，改 strict 后，预览和正式写入均应拒绝未知键。需验证两条 HTTP 路径均映射为 400，且没有写入。依据：`routes/ops.ts` 的 dryRun 分支；preview 摘录。 |
| e）提案重放 | 入库前 `OpsSchema.parse`，应用时 `applyOps` 再 parse；同一版本下，已规范化提案再次解析不应变化。strict 不会让历史已被 strip 的字段恢复。若未来删除字段或收紧约束，跨版本旧提案仍可能被拒，不能把同版本幂等理解为永久兼容。依据：`proposals.ts:47,92-109`。 |
| f）网站工具 JSON Schema | **不能断言改 strict 才新增 `additionalProperties:false`。** Zod v4 默认输出模式的 `z.toJSONSchema(z.object(...))` 通常已生成该约束，因为解析输出不含未知键；strict 对象也会生成它。摘录没有提供实际生成结果，应在锁定依赖版本下验证。strict 的主要收益是让运行时拒绝行为与对外 schema 约束一致，收益明确；若当前已为 false，网站工具 schema 可能没有此项差异。依据：`server/src/agent/tools.ts:83,202`、Zod v4 转换语义。 |

建议全量将 **32 个 Op 对象分支** 改为 strict，并保留 patch refine。此结论不自动要求将路由请求体、提案外壳等所有对象一起改 strict；它们是另一层协议边界。

**D2．已安装插件与 repo 漂移，发布、安装与运行时之间缺少闭环。**

repo 的数据协议和速查表先后更新，profile 仍使用旧构建。G3 的 `op-quickref.test.ts` 只能保证**当前 repo 内**速查表与 schema 对齐；一份旧 schema 配旧速查表，也可以内部一致，却整体落后服务端。

取证已定位到两个断点：

- **产物同步断点：**repo 更新没有使 `~/.dsh/profiles/desktop/node_modules/dsh-serai-agenda/lib/` 同步更新。
- **运行时识别断点：**现有材料没有显示启动时校验服务端能力、构建标识、协议版本或 profile 安装版本的机制，也没有显示更新后重启或重新加载工具定义的验收步骤。

应建立“构建包含正确 shared 版本的插件产物 → 安装/同步至实际 profile → 重启或重载插件 → 核验运行中工具说明与字段行为”的流程。仅复制 `tools.js` 或只修文案不足以解决捆绑 schema 落后。

**证据定位：**附加取证安装路径、`lib/tools.js:28,208,216`、grep 结果、repo 时间线、`dsh-plugin/test/op-quickref.test.ts`。安装脚本与发布文档未提供，无法进一步指定缺陷所在脚本行。

时间表述也应精确：提供的 mtime 为 **2026-11-09 08:49**，与“昨夜”这一口述不完全一致；mtime 本身也不等于安装时间。可确定的是运行产物缺少后来提交的字段，不能据此精确还原安装时刻。

**D3．repo 速查表字段已对齐，但仍存在手工说明维护面。**

按所附全文逐 Op 核对，32 个分支的字段名与必填/可选性均能在当前 `OP_QUICKREF` 中对应，未发现另一处字段遗漏：

| Op | 必填字段（均另含 `op`） | 可选字段 |
|---|---|---|
| slot.set | date, hour, text | — |
| slot.clear | date, hour | — |
| slot.move | date, hour, toDate, toHour | onConflict |
| day.patch | date | grid, summary, mood, weather |
| month.patch | month | rate, income, expense, balance, saving |
| todo.add | month, text | id, done, after |
| todo.patch | id | text, done, month |
| todo.delete | id | — |
| todo.move | id, after | — |
| habit.patch | month, idx | name |
| habit.check | month, idx, day, checked | — |
| year.patch | year | planRate, notes, sentence, moments, momentsRate |
| list.add | year, list | id, text, city, done, after |
| list.patch | id | text, city, done |
| list.delete | id | — |
| list.move | id, after | — |
| reading.add | year | id, title, author, rate, note, after |
| reading.patch | id | title, author, rate, note |
| reading.delete | id | — |
| movie.add | year | id, title, released, rate, note, after |
| movie.patch | id | title, released, rate, note |
| movie.delete | id | — |
| project.create | — | id, title, priority, date |
| project.patch | id | title, priority, date, mood, goals, summary, weekMask |
| project.delete | id | — |
| project.unarchive | id | — |
| project.item | projectId, grp, idx | text, done |
| project.hardDelete | id | — |
| project.group.add | projectId | — |
| project.group | projectId, grp, title | — |
| project.item.add | projectId, grp | text, done |
| project.item.remove | projectId, grp, idx | — |

**证据：**`shared/src/ops.ts` 全文；`dsh-plugin/src/tools.ts` 的 `OP_QUICKREF`；G3 派生测试摘录。

字段对齐不等于完整语义对齐。现有速查表还保留以下人工维护内容：

- `hour(5-24)`、评分范围、每批 200 项等常量文字；所附材料没有 `limits.ts` 全文，不能独立确认所有数值，也不能假定字段派生测试覆盖这些数值。
- patch“至少一个字段”的规则只在 `day.patch` 明说，其他 patch 同样受 refine 约束。
- `year` 与 `released` 的业务含义没有明确区分，容易让 agent 把年度归属当上映年份。
- `summary` 工具描述写“≤120 字”，路由接受最多 500 字，最终再按 `SUMMARY_MAX_LEN` 截断，存在已确认的说明与入口限制差异。

`prompt.ts`、系统注入文案、安装说明全文均未提供，**不能宣称这些位置没有重复速查表或旧示例**。后续应搜索所有 Op 名、字段示例、限制常量及成功判定文案；凡继续手工维护的协议说明，都应纳入同一派生或校验机制。

**D4．空 patch 已有校验；缺陷是混合未知键被静默接受。**

`nonEmptyPatch` 已在 strip 后拒绝纯未知字段 patch，不能再把问题描述成“服务端完全没有 empty patch 防护”。盲区是合法字段与未知字段混合时，只执行前者，后者消失。

对**未知键静默丢失这一类缺陷**，32 个 Op 全量 strict，加上客户端更新，是终态修复：请求会整体拒绝，agent 可以按错误纠正字段。空 patch refine 仍须保留，用来拒绝 `{op,id}` 等键名全部合法但没有更新内容的请求。

strict 不负责识别合法键中的错误语义，例如把 `2026` 塞进 `title`，也不会校验摘要真实性。  
**证据：**`shared/src/ops.ts:59-65,102` 及各 patch refine；事件第一、第二条记录。

**D5．近似字段与 movie.add 存在同类误写面。**

- 阅读使用 `author/note`，电影使用 `released/note`；`release`、`releaseYear`、`notes` 等近似写法都可能被默认 strip。`year.patch.notes` 与电影、阅读的 `note` 还存在真实的单复数差异。
- `released` 是 `ShortText`，按当前协议应传字符串 `"2026"`；正确键配数字 `2026` 属于类型错误，会被拒绝，不能与未知键 strip 混为一谈。
- 旧速查表同时遗漏 `movie.add` 的 `released/note`。add 没有 empty patch 规则，合法的 `year/title` 足以成功，因而更容易出现新增成功而附加信息缺失。现有材料证明风险路径存在，没有提供另一条独立 add 事故记录。

**证据：**reading/movie/year schema；安装插件 `lib/tools.js:28`。

**D6．网站 agent 避开了本次部署漂移，但并非天然免疫服务端 strip。**

网站 `propose_changes` 的 Op JSON Schema 在服务端进程中从 `OpSchema` 运行时生成，随服务端部署同步，包含 `released`，没有这份独立安装的手写速查表。因此本次 dsh 的旧文案、旧捆绑 schema 问题不直接作用于网站 agent。

但模型若仍生成未知键，`ProposeChanges.ops = z.array(z.unknown())` 不会在外壳处挡住，最终仍依赖入提案时的 `OpsSchema.parse`；当前非 strict 的运行时仍可静默 strip。  
**证据：**`server/src/agent/tools.ts:68-71,83,202`；`proposals.ts:47`。

**D7．结果展示放大了不实摘要，读回能力也有缺口。**

`format.applyResult` 把调用方摘要放在“已写入”后，是本次错误成功信号的直接放大器。应区分“执行结果”和“调用方说明”，并以服务端预览或实际字段状态支持成功表述。

此外，当前 `format.year` 输出电影的 `released/note`，却不输出阅读的 `note`；阅读备注即使写入，agent 用年度视图也无法核验。阅读和电影又都过滤空标题行，因此可合法创建但标题为空的记录不会在该视图出现。这些是独立的可观测性缺口，strict 无法修复。  
**证据：**`dsh-plugin/src/format.ts` 的 `applyResult`、`year`；reading/movie add 的可选 title。

**D8．confirmWrites 的提示与执行逻辑矛盾。**

`config.confirmWrites` 为真时，无论传入 `dry_run` 什么值，代码都强制 `body.dryRun=true`；提示却要求用户同意后以 `dry_run=false` 重新调用。同一配置下重试仍只会预览，无法按提示完成写入。

这不是本次已产生 changeId 的直接原因，但属于同一工具中的确定性缺陷。  
**证据：**`dsh-plugin/src/tools.ts` 的 `agenda_apply.execute` 中 `forced` 分支及后续提示。

## ③ 修复分组

**以下按文件所有权分组，组间文件不重叠；每个 agent 领取一组。** 未提供测试目录清单的部分只列测试职责，标明新增建议，不冒充已存在文件。跨组依赖通过提交顺序解决；需要改动他组文件时，应交还该组处理。

| 组号 | 独占文件面 | 改动要点 | 测试影响面 |
|---|---|---|---|
| G1：Op 协议严格化 | `shared/src/ops.ts`；shared 的 Op schema 测试文件 | 32 个对象分支全量 strict；保留所有 empty patch refine、类型与长度限制。明确 strict 只覆盖 Op 边界。 | 更新既有“未知键被剥离”预期；逐分支验证额外键被拒；重点覆盖 movie/reading add、patch；覆盖纯定位键 empty patch、混合合法与未知字段整体失败、合法 `released:"2026"`、数字类型拒绝。已有测试文件名未提供。 |
| G2：插件工具说明与执行 | `dsh-plugin/src/tools.ts`；`dsh-plugin/test/op-quickref.test.ts`；插件工具注册/执行测试文件 | 保持 G3 字段派生守卫；尽量派生限制与协议说明，明确 `year/released`、`note/notes`；更新客户端本地严格校验后的报错指引；修复 confirmWrites 的执行与提示矛盾，确定可完成的确认流程。所有工具描述及 `agenda_apply.execute` 改动集中于此组。 | 扩展既有 quickref 测试覆盖约束和语义提示；验证未知字段本地失败且零请求；验证合法上映信息进入请求体；覆盖确认流程的预览与正式提交行为。共享升级后此组依赖 G1。 |
| G3：插件结果与读视图 | `dsh-plugin/src/format.ts`；其格式化测试文件 | 将调用方摘要与执行证据区分，避免用摘要直接证明字段写入；补足阅读 note 的可见性；明确空标题记录的展示策略。 | 覆盖“摘要声称上映年份、预览无该字段”时的展示；覆盖电影 released/note、阅读 note、空标题记录、dry run、noop 与普通成功。已有测试文件名未提供。 |
| G4：发布安装与产物一致性 | 实际插件构建/打包配置、安装/同步脚本、发布及安装文档；产物验收测试文件。**不包含 G2 的 tools.ts** | 查明并补齐 repo 构建到 desktop profile 的流程；确保 schema 与说明同产物发布；加入构建/协议标识及运行产物核验；明确重载步骤。若增加服务端能力接口，接口文件也由本组独占。 | 验收实际构建产物及临时 profile 安装结果，验证产物识别 released/note、严格拒绝拼错字段、更新后运行进程加载新工具。不能只 grep repo 源码或只检查字段字符串。具体脚本路径需查仓库后确定。 |
| G5：服务端消费路径与兼容回归 | `server/src/routes/ops.ts`、`server/src/domain/apply.ts`、`server/src/domain/preview.ts`、`server/src/domain/coalesce.ts`、`server/src/domain/undo.ts`、`server/src/agent/tools.ts`、`server/src/agent/proposals.ts`；对应服务端测试文件 | 集中核验 strict 在正式写入、dryRun、提案两阶段中的行为与 400 映射；验证运行时 JSON Schema。保持 coalesce 历史 ops 仅存储、undo 按快照恢复的既有语义，不因 strict 顺带强制重验历史合并数组。无证据需要改动的生产文件可以保持不变。 | 正式与预览未知键均 400 且无副作用；提案入库拒绝未知键、合法提案重解析成功；确认 `additionalProperties` 的实际输出；回归 coalesce 累计记录及 undo。此组依赖 G1，独占这些路径的测试，避免多人修改同一集成测试。 |
| G6：web 发送面审计 | `web/src/binding.ts`；其他实际发现的 web Op 构造文件；对应 web 测试文件 | 全量核查已知键构造与对象展开；保留电影 `year/released` 分工。只有发现额外字段透传时才修改发送代码。 | 运行既有 binding/发送测试；必要时补电影 add/patch 请求体用例及实际发现的透传回归。无需为每一行静态已知键赋值机械新增测试。 |
| G7：其他提示与系统注入 | 实际发现的 `prompt.ts`、系统注入模板、协议说明及示例文件；相关提示测试。**排除 G2 工具描述、G4 安装发布文档及 G5 网站 tools.ts** | 搜索重复 Op 表、旧字段示例和成功判定要求；删除重复协议定义或接入统一来源；要求成功陈述依据执行结果，消除“看到成功响应就复述意图”的指引。未发现重复面时记录审计结论即可。 | 对实际存在的重复协议面增加一致性检查；避免只做固定长文快照。材料不足，不能预先断言此组必然存在代码改动。 |

执行顺序建议为：**G1 先确定严格协议；G2、G3、G4 并行准备新版插件；G5、G6 对严格协议完成消费端验证；G7 独立审计。** 发布验收必须覆盖“服务端已 strict、profile 仍旧”的组合，确认它仍可能静默丢字段；最终验收以实际运行的 profile 已更新为完成条件。

每个 agent 默认只领取一组；若合并领取，G3 与 G6 等文件及运行职责独立的组合较合适。G1/G2/G4 之间存在协议、构建与部署依赖，不宜把它们当作彼此无关的修复。