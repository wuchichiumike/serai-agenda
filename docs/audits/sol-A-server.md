# SolAudit-A · server 域文档-代码一致性审计报告

- 审计执行器：A（server 域）
- 审计模型：gpt-6.1-sol（本地 http://127.0.0.1:11435/v1/responses，reasoning effort=medium；6 段调用全部 status=completed，未触发 incomplete 重试）
- 日期：2026-11-10
- 基线：主项目 HEAD `054486d`（工作树含队友未提交 docs 改动，不纳入审计范围；未触碰 serai-agenda-test 与 design-lab/）
- 纪律执行：代码文件零修改；仅修改 docs/ 下文档，每条改动带 [SolAudit-A] 注释与依据文件:行

## 1. 输入清单

| 类别 | 文件 |
| --- | --- |
| 文档（7） | docs/01-architecture.md、02-data-model.md、03-ops.md、04-http-api.md、05-server-modules.md、09-deploy-ops.md、DELIVERY.md（§3 偏差 D1-D9） |
| 迁移（8） | server/migrations/001_init.sql … 008_backfill_items.sql（确认**无 009-011**） |
| server 源码（59 个 .ts，其中 56 全文 + tools.ts 头部；prompt.ts/rules.ts 属 docs/07 域，仅核对存在性与签名） | config/errors/ctx/main/cli、db/{open,migrate,tx}、auth/{password,users,sessions,ratelimit}、http/{app,guards,client-ip,security-headers,sse}、routes/{auth,read,ops,changes,agent,events,export,static}、domain/{rows,apply,position,summarize,preview,undo,coalesce,labels,ops/{index,types,common,day,month,year,project}}、query/{day,month,year,project,calendar,stats,search}、agent/{llm,tools,runner,proposals,persona}、events/bus、maintenance/{backup,purge,scheduler,doctor} |
| shared（4） | ops.ts、views.ts、limits.ts、dates.ts（导出签名） |
| 部署（7+2） | deploy/install.sh、uninstall.sh、launchd/*.plist.tmpl×2、newsyslog/serai-agenda.conf、cloudflared.yml(.example)；.env.example、.env 键名清单（不含值） |

核对文件总数：**87**。

## 2. 方法

分六段调用 gpt-6.1-sol（①DDL 净效果 ②Op 语义 ③HTTP 端点 ④模块清单与签名 ⑤部署与 doctor ⑥config env 表），每段输入=相关文档全文+代码全文（④含全量文件树与 export 签名 grep）。模型裁决类别：DOC_STALE / CODE_DEFECT(P0-P2) / ADVANCED / KNOWN(D1-D9 在案) / OK。**模型每条发现由审计执行器对照代码原文二次验证后才采信**；不采信项见 §6。

## 3. 差异统计

| 类别 | 条数 |
| --- | --- |
| DOC_STALE（文档落后） | **25**（A 改入 13 · 已由 SolAudit-B/C 修入 HEAD 12：02 不变量3、03 movie/item/create/六新 Op 行、04 projects·status·conversations·archive、05 persona 树、01 LLM 行——A 逐条复核现文语义覆盖，未重复改动） |
| CODE_DEFECT（代码违反文档/缺陷，仅报告） | **13**（P0 2 · P1 4 · P2 7） |
| ADVANCED（文档超前描述 009-011/mutationId/requestId/outbox） | **0**（docs 01-05、09 均未提及，无超前描述） |
| KNOWN（D1-D9 合法偏差） | 9 全部在案（DELIVERY.md §3 逐条确认，含 D1 apply 签名扩展、D2 ON CONFLICT DO UPDATE、D5 路径映射、D9 doctor 退出码） |

主要根因：v1 交付后落地的 **Project-v2/v3/v4 组模型**（迁移 006-008 + 6 个新项目 Op + movie.released/note + agent persona/归档）只更新了代码与 DELIVERY，docs/02、03、04、05、09、01 的对应描述未跟进。

## 4. DOC_STALE 明细（25 条：13 条由 A 本次改入 docs，12 条经比对已由并行审计 SolAudit-B/C 修入 HEAD，A 复核其现文覆盖后不重复改动）

### docs/02-data-model.md
1. §1 标题与净结构：DDL 块只覆盖 001；补「净效果（001-008）」小节（proposals.summary、agent_persona 表、agent_conversations.archived_at、movies.released/note、project_groups 表、project_items CHECK 放开为 >=0）。依据：migrations 002-008、domain/rows.ts TABLES。
2. §2 常量表：LEN_SHORT 用途补 movie.released、LEN_LONG 补 movie.note（依据 shared/src/ops.ts ShortText/MoneyText 用法、005 迁移注释）；补列 HABIT_SLOTS、COALESCE_WINDOW_MS、SUMMARY_MAX_LEN、MONTH_GRID_CELLS（依据 limits.ts）。
3. §3 不变量 3「恰好 15 行 3×5、只更新不增删」→ 现行 project.create=1 项目+3 组+9 条目（3×3），item.add/remove 增删行（依据 domain/ops/project.ts projectCreate/projectItemAdd/projectItemRemove）。
4. §3 不变量 6「changes 只追加」→ 补合并窗口内 UPDATE 与 undone_by 回填两个既有例外（依据 apply.ts 合并分支、undo.ts:113）。
5. §5 EntityKey 表补 project_groups 行（依据 rows.ts TABLES.project_groups）。

### docs/03-ops.md
6. 开篇「所有写入都通过 applyOps…包括撤销」→ 撤销经 undoChange 独立事务直接 restoreRow（依据 domain/undo.ts:84-85）。
7. §1 Op 清单 26→32：补 project.unarchive / project.hardDelete / project.group.add / project.group / project.item.add / project.item.remove；movie.add/patch 补 released?/note?；project.item 的 grp/idx 由 0|1|2、0..4 放开为非负整数（依据 shared/src/ops.ts 各 schema 与 [Project-v2] 注释）。
8. §2 语义表：project.create 行改 13 行（1+3+9）；新增 6 个项目 Op 的 touches/apply/错误码行（依据 ops/project.ts）。
9. §3 步骤 8/9：事件字段 sessionId→originSession；返回字段 diff→preview；补 noop 返回形态（依据 apply.ts:142-158）。
10. §6 summarize(ops, before)→summarize(ops, previews)（依据 summarize.ts:36）。
11. §7 previewOps(ops, tx)→previewOps(ctx, ops)（依据 preview.ts:14）。
12. §8 undoChange meta 补 role；补 undoable 30 天为展示层判定（依据 undo.ts:43、133-135）。

### docs/04-http-api.md
13. 开篇：`Cache-Control: no-store` 声明补 SSE 例外（hijack 后 writeHead `no-cache, no-transform`，依据 http/sse.ts:19-24）。
14. §1 ValidationError 行：Fastify 自身 4xx（含 413）映射为 ValidationError 保留原状态码；zod issues 只保留 path/message/code（依据 http/app.ts:57-78、errors.ts:70-75）。
15. §2：req.auth 补 username/expiresAt 字段；CSRF 安全方法集合 GET/HEAD/OPTIONS；cookie 续期行为（依据 guards.ts:30、AuthInfo、136-137）。
16. §3 认证：/api/auth/token 同样做 Origin 校验；login/token 请求体长度约束 1..64/1..256（依据 routes/auth.ts:32-39、89-91）。
17. §3 读取：GET /api/projects 补 ?archived=1；GET /api/projects/:id 响应由 items: ProjectItem[3][5] 改为 groups: ProjectGroup[] + archived?（依据 routes/read.ts:71-75、query/project.ts:63-99、views.ts Project/groups）。
18. §3 写入：POST /api/ops 请求字段约束（ops 1..200、summary ≤500、coalesceKey ≤200）；dryRun 返回完整响应包形状（依据 routes/ops.ts:17-41）。
19. §3 agent：status 响应补 name（persona）；会话列表=最近 20 个**活跃**会话；详情补 archived；POST conversations 为 201；**补 POST /api/agent/conversations/:id/archive 端点行**（迁移 004 功能，文档完全缺失）；messages 请求约束与 400/409/流内 error 语义；apply/discard 补 NotFound/Conflict（依据 routes/agent.ts:36-149、views.ts AgentStatus/ConversationDetail）。
20. §4 静态：/assets/* 缺失返回 404（不回退 index.html）；仅 GET/HEAD 回退（依据 routes/static.ts:22-38 [Project-v2] 注释）。

### docs/05-server-modules.md
21. 文件树补 ctx.ts、domain/labels.ts、domain/ops/{index,types,common}.ts、agent/persona.ts、maintenance/doctor.ts；合并标题补 labels.ts。
22. 签名同步：positionAfter 返回补 renumberedBefore（D1 同族扩展）；findCoalesceTarget 补 ops 参数；listChanges 补 clock；scopesOfKey 补 row 参数；backupNow/pruneBackups 补 now 缺省参数；purgeOld 返回补 conversations + 补归档会话 7 天物理删语义；undoChange sessionId 可选；previewOps 归属 domain/preview.ts；exportAll(db, ctx.clock.now())；routes 导出名 registerXxxRoutes；allowedHosts 集合补 [::1]:port 与无端口 loopback；SSE 断连检测 req.raw→**reply.raw**（DELIVERY §5 已记录的修复，正文未同步）；main 步骤 3 backupNow(db, config.dataDir, …)、步骤 4 密码清空文案、步骤 7 退出顺序（先停 scheduler 再 close）；cli check-env 输出含 KEY=<default>、doctor 走 runAsync；通用约定「第一参数 db」放宽为 db/ctx 注入。

### docs/09-deploy-ops.md
23. §1 日志目录补 LOG_DIR 可配置（install.sh env_get LOG_DIR）；§2.4 占位符清单补 {{CLOUDFLARED}}、plist 摘录 EnvironmentVariables 补 DATA_DIR；§2.5/§4 tailscale 入口为**打印命令由用户手动执行**（红线：不代做）；§3 cloudflared 路径为 command -v 探测非写死 /opt/homebrew/bin；§5 标记集补 ⚠/─；§5.1 权限检查实现为「组/其他位为 0」；§5.4 公网检查地址取 PUBLIC_ORIGINS 首个非 .ts.net HTTPS origin；§5.9 输出内容明细；§7 newsyslog 为提示用户 sudo 复制（脚本不写 /etc）。

### docs/01-architecture.md
24. §4 env 表：HOST 规则完整化（非 loopback 一律需 ALLOW_PUBLIC_BIND=1，不止 0.0.0.0）；**补 ALLOW_PUBLIC_BIND、LOG_DIR、ENV_FILE 三行**；DATA_DIR ~ 展开、TZ_NAME 运行时合法性校验、PUBLIC_ORIGINS 解析规则、USERNAME trim+小写+正则、PASSWORD ≥8、AGENT 两项联动约束、COOKIE_SECURE 仅 0/1、LLM 三项默认空串（原「已填」为部署状态非代码默认值）；PASSWORD 行的 D8 引用改 D4（DELIVERY §3 D8=E2E 凭据传递，D4=credentialsFile 路径）。
25. §5 Host 校验集合补 [::1]:PORT 与无端口 127.0.0.1/localhost（依据 config.ts allowedHosts）。

## 5. CODE_DEFECT 明细（只报告，不改代码）

| # | 级别 | 缺陷 | 位置 | 依据/复现 |
| --- | --- | --- | --- | --- |
| Y1 | **P0** | 同批多个 project.item.add / project.group.add 时 touches 在整批执行前预收集，nextIdx/nextGrp 在 apply 时重算：第 2 个起新行不进写前快照/after_fp → 撤销漏删该行的删除、diff 与 UndoConflict 检测不完整 | domain/apply.ts:56-75（先全量 touches 后全量 apply）+ domain/ops/project.ts:230-232,286-287 | docs/03 §3 步骤 3-5 要求 touches 全集进快照；docs/03 §2 明确 create 的子行进 touches |
| Y2 | **P0** | 无效写键未从 before 剔除：after_fp 只含变化键，undo 冲突检查遍历 after_fp，恢复遍历**全部** before 键。场景：change1 含 slot.clear（空槽，无 diff）→ change2 在该槽写入 → 撤销 change1 时该键不参与冲突检查，按 before=null 被 DELETE，静默丢失 change2 数据 | domain/apply.ts:89-132（before 用全 keys，afterFp 只用 changed）+ domain/undo.ts:56-85 | docs/03 §3 步骤 5「去掉 before 和 after 指纹相同的键（无效写）」——代码只去了一半 |
| Y3 | P1 | GET /api/export 的 EXPORT_TABLES 缺 project_groups：导出/恢复丢失组标题与空组（组模型数据不完整） | routes/export.ts:13-25 | docs/04 §3「包含所有业务表」；query/project.ts 读取该表 |
| Y4 | P1 | todo.patch 跨月移动只发布目标月 scope，源月份订阅者收不到失效通知（撤销同） | domain/rows.ts:234-237（after 行覆盖 before）+ apply.ts:89-91 | docs/03 §3 scopes 推导语义；SSE 实时性受损 |
| Y5 | P1 | coalesce 合并命中时接口返回 summary（合并前局部摘要），持久化的是 coalesceSummary（字段级「编辑…」）：同一 change 即时返回与活动列表文案不一致 | domain/apply.ts:111-116 | docs/03 §4「summary 重新生成」 |
| Y6 | P1 | GET /api/changes/:id 的 preview 在当前数据上重放生成：before 读到提交后的现值；重放遇 id 已存在的 add 类 Op 即 break，preview 残缺 | domain/undo.ts:184-201 | docs/03 §7 OpPreview before=旧值语义；历史详情不可复现 |
| Y7 | P2 | doctor 第 1 项自称「等同于 check-env」，实际丢弃 .env 格式坏行（loadEnvForCli 不检查 badLines），必填齐全文案无条件输出 | cli.ts:89-97,212 + maintenance/doctor.ts:123-124 | docs/09 §5.1 |
| Y8 | P2 | doctor/check-env 权限判定为 mode&077==0（400、700 也通过），通过时固定文案「权限 600」失真 | doctor.ts:115-121、cli.ts:134-136 | docs/09 §5.1「权限是 600」 |
| Y9 | P2 | openDb 对磁盘库 chmod 600 失败被静默吞掉，文档为硬性要求且无任何告警（纵深防御+可观测性缺口） | db/open.ts:13-20 | docs/05「然后对 db 文件 chmod 600」 |
| Y10 | P2 | config.ts 两处错误消息内插配置值（`PUBLIC_ORIGINS 含非法 URL：${s}`、`TZ_NAME …：${tzName}`），违反文件头「错误信息只写变量名，绝不包含值」自约束；PUBLIC_ORIGINS 项理论上可携带 URL 内嵌凭据 | config.ts:120,128 | docs/05 config 节约束 + config.ts 头注释 |
| Y11 | P2 | 迁移 008 注释「净效果 = 每组恰好 3 行」不实：007 只删空行，历史 idx≥3 的非空行保留，迁移后可 >3 行 | migrations/008_backfill_items.sql:6-8 | 同文件 SQL 与 007 条件对照 |
| Y12 | P2 | limits.ts PROJECT_ITEM_GRPS=3/PROJECT_ITEM_IDX_PER_GRP=5 常量与注释仍表达废弃 3×5 模型，且全仓无调用点（死代码，误导后续开发） | shared/src/limits.ts:38-40 | grep 全仓零引用（除定义） |
| Y13 | P2 | deploy/newsyslog/serai-agenda.conf 字段顺序与 macOS newsyslog.conf（mode count **size when** flags）不符（`* 10M` 位置互换），`~` 路径不会被 root 守护进程展开，注释「J flag 按 ISO 时间戳」不实（J=bzip2 压缩）；按提示复制安装后轮转不生效 | deploy/newsyslog/serai-agenda.conf | docs/09 §7 承诺轮转；模板自身语法 |

P0 定级说明：Y1/Y2 直接影响撤销正确性（静默丢数据），为数据正确性问题。Y3 模型判 P0，执行器复核降 P1：在线数据完好，仅导出/恢复链路不完整。Y9/Y10 模型判 P0，复核降 P2：本机单用户部署、涉及值非凭据字段（Y10 有理论 URL 内嵌凭据面）。

## 6. 未采信项（模型发现经代码复核否决）

| 模型项 | 否决理由 |
| --- | --- |
| A1#9「meta.created_at 无迁移证据，文档超证」 | server/src/db/migrate.ts:57-62 runMigrations 在 to>0 时 `INSERT OR IGNORE INTO meta … 'created_at'`，docs/02 §1 陈述正确 |
| A4-CD3「undoChange 未强制 30 天/空快照拒绝 = P1」 | docs/03 §8 撤销流程本就不含窗口检查；docs/05:260 定义 undoable 为判定条件（列表展示字段），模型与文档不冲突；空快照撤销仅产生 noop 级 undo change，无数据损坏 |
| A2#7「项目摘要示例文案差异」 | docs/03 §6 为「示例」性描述，实现输出「项目《X》 新增：Priority A」；示例级差异不单列 |
| A1#5 PROJECT_ITEM_* 常量 | 计入 Y12（报告项），非行为缺陷 |

## 7. 一致项抽样（OK 组摘要）

迁移 001 与 docs/01 §1 DDL 逐字一致（迁移文件头自证）；02 §2 常量值、02 §5 指纹定义、03 §5 位置计算（追加/置顶/中点/1e-9 重排+快照回填）、03 §4 合并四条件、04 端点存在性 13 项（health/me/sessions/undo/days 62 天上限/calendar/search 等）、05 的 errors 码表/限流双阈值/scrypt 参数/DUMMY_HASH 等时/会话 token 格式、09 §2 install 六步与红线、doctor 九项主体、config env 默认值全表——与实现一致。

## 8. 本次已执行的文档修改

以上 §4 中 A 负责的 13 条已直接写入对应 docs 文件（每条带 `<!-- [SolAudit-A 2026-11-10] 依据 … -->` 注释）；代码文件零改动。修改文件：docs/01、02、03、04、05、09 + 本报告。

执行时序说明：本审计的输入与裁决全部基于 HEAD `054486d` 的代码（server/shared 代码在 B/C 的两个提交 `9fb8cfd`/`773acd7` 中零变化，两提交仅改 docs）。A 的文档修改落在 `773acd7` 之上；§4 中标注「已由 B/C 修入」的 12 条在应用前逐条比对现文，确认语义覆盖后跳过，无重复改动、无与 B/C 文本的冲突。
