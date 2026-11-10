# Coupling-Plan · 主项目缺陷清单耦合分组与修复工单计划

- 基线：HEAD `701425e`（工作目录 /Users/mikewu/Desktop/serai-agenda）
- 输入：三份审计报告缺陷节 —— `sol-A-server.md` §5（Y1–Y13）、`sol-B-web.md` 补充发现（S4）、`sol-C-agent-plugin.md` 代码缺陷清单（1、2）
- 方法：执行器逐条读代码确认触及文件/函数后，调用 gpt-6.1-sol（reasoning effort medium）做耦合分组；执行器对模型产出做了两处事实校正（G1 源文件计数、G4 测试文件归属），其余为模型原文
- 约束：本文档只规划分组与工单，不改任何代码

## 0. 缺陷编号映射（16 个原始编号 → 15 个独立缺陷）

| 工单编号 | 报告来源 | 一句话 |
|---|---|---|
| P0-1 | A/Y1 | applyOps 同批多 add touches 预收集/快照缺口（撤销漏删） |
| P0-2 | A/Y2 | 无效写键未从 before 剔除（撤销可静默删后续数据） |
| P1-1 | A/Y3 | export 缺 project_groups |
| P1-2 | A/Y4 | todo 跨月 scope 单侧（撤销同） |
| P1-3 | A/Y5 | coalesce 返回与持久化 summary 不一致 |
| P1-4 | A/Y6 | changes/:id preview 现数据重放 |
| P2-1 | A/Y7 | doctor≠check-env 坏行 |
| P2-2 | A/Y8 | 权限判定通过文案失真 |
| P2-3 | A/Y9 | openDb chmod 吞错 |
| P2-4 | A/Y10 | config 错误消息含值 |
| P2-5 | A/Y11 | 迁移 008 注释不实 |
| P2-6 | A/Y12 | shared/limits.ts PROJECT_ITEM_* 死常量 |
| P2-7 | A/Y13 | newsyslog conf 字段序不合法 |
| P2-8 | B/S4 | 同 P2-6（同项，合并处理） |
| P2-9 | C/1 | OP_QUICKREF 缺 project.unarchive 行 |
| P2-10 | C/2 | OP_QUICKREF movie 行缺 released/note |

## 1. 分组总表

**计数校正：题面实际列出了 16 个原始缺陷编号；将 P2-6/P2-8 合并后，是 15 个独立缺陷。以下按逐条列出的编号完整覆盖，P2-6/P2-8 只安排一次修复。** 本计划依据 HEAD `701425e` 代码审计事实制定。

采用严格的文件互斥策略：同一源文件的修改集中到一个 agent。最终安排 **6 个工单组、6 个 agent**；其中 3 组修复耦合缺陷，另 3 组各拼单两个互不耦合的缺陷。

| 组号 | 组名 | 成员缺陷 | 优先级 | 共同触及文件/函数 | 并行性 |
|---|---|---|---|---|---|
| G1 | 变更记录、撤销与历史预览一致性 | P0-1、P0-2、P1-2、P1-3、P1-4 | P0 → P1 | `domain/apply.ts:applyOps`；`domain/undo.ts:undoChange/getChange`；`domain/rows.ts:scopesOfKey`；`domain/ops/project.ts:projectItemAdd/projectGroupAdd.touches`；`domain/coalesce.ts` | 组内串行；与 G2–G6 并行 |
| G2 | 环境诊断一致性 | P2-1、P2-2 | P2 | `cli.ts:loadEnvForCli/cmdCheckEnv`；`maintenance/doctor.ts:环境检查与权限报告` | 组内统一修改诊断逻辑；与其它组并行 |
| G3 | 插件 Op 速查表补全 | P2-9、P2-10 | P2 | `dsh-plugin/src/tools.ts:OP_QUICKREF` | 同表一次修改；与其它组并行 |
| G4 | 导出完整性与废弃常量清理〔拼单〕 | P1-1；P2-6/P2-8〔同项〕 | P1 → P2 | 两项互不耦合：`routes/export.ts:EXPORT_TABLES/exportAll`；`shared/src/limits.ts:PROJECT_ITEM_*` | 两项由一个 agent 处理；与其它组并行 |
| G5 | 启动权限保障与配置错误脱敏〔拼单〕 | P2-3；P2-4 | P2 | 两项互不耦合：`db/open.ts:openDb`；`config.ts:PUBLIC_ORIGINS/TZ_NAME 校验` | 两项由一个 agent 处理；与其它组并行 |
| G6 | 迁移注释与日志轮转配置修正〔拼单〕 | P2-5；P2-7 | P2 | 两项互不耦合：`migrations/008_backfill_items.sql:注释`；`deploy/newsyslog/serai-agenda.conf` | 两项由一个 agent 处理；与其它组并行 |

**最少组数依据：** G1、G2、G3 分别构成一个耦合组，按规则不能再附带独立缺陷；剩余 6 个独立缺陷每个 agent 最多承接 2 个，因此至少再需要 3 组，总计至少 6 组。本方案达到该下限。

## 2. 依赖图（文字版）

组间没有必须串行的修复依赖，最大可并行集合为：

**{G1，G2，G3，G4，G5，G6}**

```text
HEAD 701425e
  ├─ G1：事务快照 → scope / coalesce / 历史预览 → 领域回归
  ├─ G2：环境解析诊断 → 权限判定与文案 → CLI/doctor 回归
  ├─ G3：OP_QUICKREF 两项补全 → 表内容校验
  ├─ G4：export 修复 + limits 清理 → 各自验证
  ├─ G5：chmod 失败处理 + 配置错误脱敏 → 各自验证
  └─ G6：迁移注释修正 + newsyslog 配置修正 → 各自验证
             ↓
       集成与统一回归
```

必须串行的顺序发生在 **G1 内部**：

- **P0-1 → P0-2**：先建立能够覆盖顺序执行中新建行的快照收集机制，再统一裁剪实际有效的 `before/after_fp` 键集，避免两套快照实现互相覆盖。
- **P0-1/P0-2 → P1-2**：先稳定快照及有效键，再对有效变化同时计算 before、after 的 scope。
- **P0-1/P0-2 → P1-3**：在最终持久化结构确定后，统一合并分支返回与持久化的 summary。
- **P0-1/P0-2 → P1-4**：历史预览需要使用可信的历史状态；实现前先确定新快照结构、已有记录可提供的信息以及兼容策略。

P1-2、P1-3、P1-4 之间没有必然的数据依赖，但同属 G1，由同一 agent 串行完成。

所有并行组均须遵守下一节的文件归属。读取其它组文件、运行相同测试不构成冲突；**修改其它组拥有的文件则必须移交给文件所属组**。新发现的共享文件修改需求应先更新分工，不能由两个 agent 分别落补丁。

## 3. 逐组工单卡

### G1：变更记录、撤销与历史预览一致性

- **组名 / 成员缺陷编号**：G1 / P0-1、P0-2、P1-2、P1-3、P1-4。
- **共同触及文件/函数**：
  - `server/src/domain/apply.ts:applyOps`
  - `server/src/domain/ops/project.ts:projectItemAdd.touches/projectGroupAdd.touches`
  - `server/src/domain/rows.ts:scopesOfKey`
  - `server/src/domain/undo.ts:undoChange/getChange`
  - `server/src/domain/coalesce.ts:findCoalesceTarget/coalesceSummary`
- **建议修复顺序**：P0-1 → P0-2 → P1-2 → P1-3 → P1-4。先修复写前状态和有效键，再修复依赖这些数据的通知、合并返回与历史展示。
- **修复要点**：
  1. 将 touches 的解析与各 Op 的顺序执行相协调，使第二个及后续 add 能按事务内最新状态确定新行键；每个键只在第一次写入前保存初始值，避免后续 Op 覆盖原始快照。
  2. 以有效变化键为准同步裁剪 `before` 和 `after_fp`，确保撤销恢复的每个键均受到对应冲突检查保护；明确纯无效写的返回和记录行为。对旧记录是否也存在此缺口制定兼容处理，不能只保护新生成的记录。
  3. 对有效变化键分别计算 before、after 的 scope 并去重；正向跨月移动与撤销均应通知源月、目标月。新增、删除时允许其中一侧不存在。
  4. coalesce 命中时只确定一次最终 summary，并供数据库更新和返回值共同使用；验证连续合并、窗口边界及最终净变化。
  5. `getChange` 停止在当前业务数据上重放历史 Op。先确定现有记录能准确支持的历史展示范围，再选择由历史快照构造预览或补充必要的历史存储；旧记录信息不足时应给出明确、稳定的降级结果，不能伪造历史值。
  6. 历史 add 的展示不得因当前行已存在而截断整批 preview；详情查询应保持只读，并验证连续 Op、后续修改和撤销后的历史展示。
- **组间依赖**：
  - 必须串行：无前置组；组内按上述顺序。
  - 可并行：G2、G3、G4、G5、G6。
  - **文件面互斥声明**：独占修改上述 5 个源文件，以及 `server/test/domain/undo.test.ts`、`reversibility.test.ts`、`undo-project-items.test.ts`、`coalesce.test.ts`、`coalesce-window.test.ts`。若预览方案需要其它持久化文件，由 G1 负责提出并登记文件归属；不得修改 G6 拥有的迁移 008。
- **预估测试影响面**：
  - **需增改并运行** `undo.test.ts`、`reversibility.test.ts`：空槽无效写后再写入、撤销不误删；跨月正向与撤销 scope；历史 preview 不受当前数据影响。
  - **需增改并运行** `undo-project-items.test.ts`：同批多个 item/group add、混合 add、整批撤销及后续修改触发冲突。
  - **需增改并运行** `coalesce.test.ts`、`coalesce-window.test.ts`：返回 summary 与落库值一致，合并窗口行为保持正确。
  - **需运行** `project-v2.test.ts`、`op-coverage.test.ts`、`project-archive.test.ts`、`normalization.test.ts`、`position*.test.ts`、`stats.test.ts`：覆盖事务执行顺序、有效键筛选和 scope 调整带来的领域回归。

### G2：环境诊断一致性

- **组名 / 成员缺陷编号**：G2 / P2-1、P2-2。
- **共同触及文件/函数**：
  - `server/src/cli.ts:loadEnvForCli/cmdCheckEnv`
  - `server/src/maintenance/doctor.ts:环境必填项检查、权限检查及报告`
- **建议修复顺序**：P2-1 → P2-2；先保留解析诊断，再统一两条命令的权限判定与输出。
- **修复要点**：
  1. 保留 `parseDotenv` 返回的 `badLines`，让 doctor 能使用解析诊断，避免仅凭已解析出的必填值宣布环境文件完全正常。
  2. 明确「必填项齐全」和「文件语法有效」两种结果；文件中必填项齐全但仍有坏行时，doctor 必须报告坏行。
  3. 依据项目文档确定权限契约：若要求精确 `0600`，则精确比较；若允许更严格权限，则显示实际权限及通过原因。两条命令必须采用一致口径。
  4. 为 `0400`、`0600`、`0700`、存在组或其它用户权限等情况提供准确文案，消除通过后固定显示「权限 600」的行为。
  5. 坏行诊断使用行号、变量名或类别，避免回显可能包含秘密的原始行。
- **组间依赖**：
  - 必须串行：无。
  - 可并行：G1、G3、G4、G5、G6。
  - **文件面互斥声明**：独占修改 `server/src/cli.ts`、`server/src/maintenance/doctor.ts`、`server/test/http/maintenance-cli.test.ts`、`server/test/maintenance/doctor.test.ts`。G4 通过修复 `exportAll` 覆盖 CLI 导出，不修改 `cli.ts`。
- **预估测试影响面**：
  - **需增改并运行** `maintenance-cli.test.ts`：doctor/check-env 对坏行、必填项及权限的判断一致。
  - **需增改并运行** `doctor.test.ts`：覆盖「必填齐全但有坏行」和多种权限模式，检查报告与状态一致。
  - **需运行** `security.test.ts`：确认诊断没有泄露环境值。

### G3：插件 Op 速查表补全

- **组名 / 成员缺陷编号**：G3 / P2-9、P2-10。
- **共同触及文件/函数**：`dsh-plugin/src/tools.ts:OP_QUICKREF`。
- **建议修复顺序**：一次编辑完成两项；先补 `project.unarchive`，再补 movie 字段，最后统一检查表格与计数。
- **修复要点**：
  1. 依据现有 schema 补入 `project.unarchive` 行，字段名称和必填性与实际定义一致。
  2. 为 `movie.add/movie.patch` 补充 `released`、`note`，保留已有字段，并准确表达各字段的可选性。
  3. 核对完整 Op 名称集合和头部计数，确保没有遗漏或重复；不改动已经存在的 Op 实现。
- **组间依赖**：
  - 必须串行：无。
  - 可并行：G1、G2、G4、G5、G6。
  - **文件面互斥声明**：独占修改 `dsh-plugin/src/tools.ts`；无需修改共享 schema、服务端 Op 文件或其它组测试。
- **预估测试影响面**：
  - **需运行** `shared/test/ops.test.ts`、`server/test/domain/movie-fields.test.ts`、`project-archive.test.ts`，确认速查表引用的字段及 Op 契约。
  - 对 `OP_QUICKREF` 本身进行逐项静态核对，并运行插件现有类型检查或构建。上述服务端测试不能直接证明表格文案完整，无需为两处文案修正扩写服务端行为测试。

### G4：导出完整性与废弃常量清理〔拼单〕

- **组名 / 成员缺陷编号**：G4 / P1-1；P2-6/P2-8〔同项合并〕。
- **共同触及文件/函数**：两项无共同修改点，分别为：
  - `server/src/routes/export.ts:EXPORT_TABLES/exportAll`
  - `shared/src/limits.ts:PROJECT_ITEM_GRPS/PROJECT_ITEM_IDX_PER_GRP`
- **建议修复顺序**：先修 P1-1，再处理 P2-6/P2-8；仅为优先级排序，无技术依赖。
- **修复要点**：
  1. 将 `project_groups` 加入导出表集合，检查 `exportAll` 是否还有配套的类型、排序或序列化要求。
  2. 使用包含真实 group 数据的样例验证 HTTP 与 CLI 两个消费入口，确保实际数据被导出。
  3. 清理两个废弃常量及「3 组 × 5 个圆点」注释，不将旧模型替换成另一组固定数量。
  4. 删除前检查仓库源码、公开导出入口、包发布配置及现有外部消费证据。仓内零引用不能单独证明外部零消费；若无法确认，则先采用明确的弃用兼容方案，并在交付中说明删除仍受兼容约束。
  5. `shared/dist` 按现有构建流程生成，不手工修改残留构建产物。
- **组间依赖**：
  - 必须串行：无。
  - 可并行：G1、G2、G3、G5、G6。
  - **文件面互斥声明**（执行器校正：现网导出断言位于 `security.test.ts` 与 `acceptance-extra.test.ts`，`read.test.ts` 无导出覆盖；`security.test.ts` 归 G5 独占）：独占修改 `server/src/routes/export.ts`、`shared/src/limits.ts`、`server/test/http/acceptance-extra.test.ts`。不修改 `cli.ts`、`security.test.ts` 或 shared Op schema。
- **预估测试影响面**：
  - **需增改并运行** `acceptance-extra.test.ts`：断言导出包含 `project_groups` 及真实数据。
  - **需运行** `backup.test.ts`、`project-v2.test.ts`：验证相关项目数据与备份行为。
  - **需运行** `shared/test/ops.test.ts`，并执行 shared 及消费者构建，检查常量清理造成的导入或类型问题。
  - CLI 导出通过临时数据库执行现有命令验证，不占用 G2 的测试文件。

### G5：启动权限保障与配置错误脱敏〔拼单〕

- **组名 / 成员缺陷编号**：G5 / P2-3；P2-4。
- **共同触及文件/函数**：两项无共同修改点，分别为：
  - `server/src/db/open.ts:openDb`
  - `server/src/config.ts:PUBLIC_ORIGINS/TZ_NAME 校验`
- **建议修复顺序**：先处理 P2-3，再处理 P2-4；两项可独立验证。
- **修复要点**：
  1. 对磁盘数据库权限设置失败采取符合 docs/05 硬性要求的失败行为，停止静默吞错。
  2. 权限设置失败时妥善关闭已创建的连接等资源，避免留下不可用连接；保留内存数据库的适用分支。
  3. 模拟权限设置失败并验证错误传播，避免依赖测试运行用户权限制造不稳定用例。
  4. 从 `PUBLIC_ORIGINS`、`TZ_NAME` 错误中移除输入值，保留变量名和必要的错误类别。
  5. 检查这两处错误的上层包装与输出，确保没有再次附带原始配置值。
- **组间依赖**：
  - 必须串行：无。
  - 可并行：G1、G2、G3、G4、G6。
  - **文件面互斥声明**：独占修改 `server/src/db/open.ts`、`server/src/config.ts`、`server/test/http/security.test.ts`。如需新增 `openDb` 的故障注入测试文件，由 G5 独占；不修改 CLI 或 doctor。
- **预估测试影响面**：
  - **需增改并运行** `security.test.ts`：输入具有明确标记的非法配置值，断言错误文本不包含这些值。
  - **需补充直接覆盖 `openDb` 的失败用例**：验证 chmod 异常传播、连接清理及内存库行为；已有 HTTP 测试不能替代这一验证。
  - **需运行** `backup.test.ts`、`maintenance-cli.test.ts`、`doctor.test.ts`：确认数据库打开失败行为与维护入口兼容。

### G6：迁移注释与日志轮转配置修正〔拼单〕

- **组名 / 成员缺陷编号**：G6 / P2-5；P2-7。
- **共同触及文件/函数**：两项无共同修改点：
  - `server/migrations/008_backfill_items.sql:第 6–7 行注释`
  - `deploy/newsyslog/serai-agenda.conf:字段说明及配置行`
- **建议修复顺序**：两项无技术依赖；可先完成迁移注释，再校验部署配置。
- **修复要点**：
  1. 将迁移注释改为准确描述：007 清除空行，008 补充基础行；历史 `idx ≥ 3` 的非空行可能保留，不能声称每组最终恰好 3 行。
  2. P2-5 只修改注释，保持 SQL 执行内容一致。
  3. 按 macOS `newsyslog.conf` 的 `mode count size when flags` 顺序修正字段，并依据目标平台语法表达 10 MiB 阈值，不能只交换原始字符串便认定有效。
  4. 采用部署时确定的绝对日志路径，或使用明确的安装模板替换机制；最终安装配置不能依赖 root 守护进程展开 `~`。
  5. 将 `J` 的说明修正为 bzip2 压缩；依据目标 macOS 的手册及 dry-run 校验整行配置，不执行真实轮转。
- **组间依赖**：
  - 必须串行：无。
  - 可并行：G1、G2、G3、G4、G5。
  - **文件面互斥声明**：独占修改 `server/migrations/008_backfill_items.sql`、`deploy/newsyslog/serai-agenda.conf`。若必须更新安装模板或说明，由 G6 登记并独占对应部署文件。
- **预估测试影响面**：
  - **需运行** `server/test/http/migration-order.test.ts`：确认迁移仍能正常执行。
  - **需运行** `server/test/domain/project-v2.test.ts`：验证历史项目数据相关行为。
  - newsyslog 使用目标 macOS 的配置 dry-run 验证；项目单元测试不能证明系统配置合法。若执行环境缺少该工具，交付中明确记录尚未完成的平台验证，不将静态检查写成验证通过。

## 4. 特别判定回答

1. **P0-1 与 P0-2 是否同组？是。** 两者都修改 `applyOps` 同一事务块中的 touches、写前快照和有效键管线，必须由一个 agent 统一实现。
2. **P0-2 与 P1-4 是否因函数语义强制同组？否；本方案是否同组？是。** `undoChange` 与 `getChange` 是不同函数，不能仅凭函数语义认定强耦合；但两项修改同一个 `undo.ts`，且历史预览需要考虑快照格式，因此按文件互斥规则归入 G1。
3. **P2-6/P2-8 是否合并为一条？是。** 两个编号指向同一对废弃常量和同一段旧模型注释，G4 只执行一次修复和兼容性核查。
4. **P2-9/P2-10 是否同组？是。** 两者修改 `tools.ts` 内同一张 `OP_QUICKREF` 表，统一归入 G3。
5. **P1-2 与 P0-1/P0-2 是否存在交集、是否同组？是。** 即使 scope 修复只改局部计算行，它仍修改 `apply.ts:applyOps` 和 `undo.ts:undoChange`，属于文件交集，且与有效键筛选存在语义联系；本计划安排 G1 内串行处理。
6. **P1-3 是否可因只改合并分支 return 而拆组？否。** 它仍修改 `apply.ts:applyOps`，按题设文件互斥规则必须与 P0 组同组串行，不能仅凭代码行距离判断可并行。

## 5. 并行批次建议

**最多 6 个 agent 同时开工，首批即可启动全部 6 组。**

| 批次 | Agent 分派 | 执行要求 |
|---|---|---|
| 批次 1：并行修复 | Agent A → G1；Agent B → G2；Agent C → G3；Agent D → G4；Agent E → G5；Agent F → G6 | 均从 HEAD `701425e` 创建独立工作分支或 worktree；遵守源文件与测试文件归属；G1 优先处理两个 P0 |
| 批次 2：集成验证 | 集成负责人汇总 G1–G6 | 依次应用各组提交，检查文件归属和覆盖清单，在同一最终版本上运行相关回归、shared/插件构建，并记录 macOS 配置验证结果 |

第二批是对全部修改的集成验收，不代表修复组之间存在串行依赖。若首批发现新的共享文件修改需求，应将改动集中给该文件所属 agent，并补充明确的先后关系，再继续实施。

交付时逐项勾销 **16 个原始编号、15 个独立缺陷**；P2-6 与 P2-8 必须指向同一份修复结果。对外部消费兼容性或 macOS 平台验证仍缺乏证据的事项，应如实记录状态，不作为已验证完成项关闭。
