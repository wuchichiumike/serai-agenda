<div align="center">

<img src="web/public/logo-mark-v5.svg" width="110" alt="SerAI Agenda logo" />

# SerAI Agenda

**一张自己的纸。日记、计划、账目、读书清单——全在一台你自己拥有的服务器上。**

*A self-hosted paper planner: days, months, years, projects, habits, money and books. Your data, your machine.*

</div>

---

大多数效率工具都在把你推向云端订阅。SerAI Agenda 反过来：**它是一页纸**——纸纹、点阵、宋体字、随手写——只不过这页纸恰好会提醒你、记得你写过什么、并且永远只属于你。

## 长这样

| 日计划：5–24 点整点时间轴，点一下就写 | 月计划：习惯打卡 + 碎银几两 + TO DO |
|:---:|:---:|
| ![日计划](screenshots/01-day-desktop.png) | ![月计划](screenshots/02-month-desktop.png) |

| 项目：目标、分组清单、进度环 | 日程助手：说人话改日程，先提案后写入 |
|:---:|:---:|
| ![项目](screenshots/03-project.png) | ![助手](screenshots/07-chat.png) |

| 手机 PWA · 夜墨 | 手机 PWA · 樱雾花笺 |
|:---:|:---:|
| ![移动夜墨](screenshots/05-mobile-day.png) | ![移动樱花](screenshots/06-mobile-month.png) |

## 为什么好用

- **像纸一样快**。打开就是一天，5 点到 24 点每格点进去直接写，没有弹窗、没有表单、没有"新建条目"按钮。周条一键跳日期，`今天` 永远在手边。
- **每一步都能反悔**。所有改动走统一的变更日志：「最近修改」面板逐条列出谁（你或助手）在什么时候改了什么，**一键撤销**，撤销本身也可以再撤销。手滑删掉一周安排？回来就是。
- **会听话的日程助手**。右上角 ✦ 打开助手，说"明天下午 4 点和导师开会、把今天 9 点的事移到 10 点"，它生成**变更提案**给你逐条确认才写入——AI 永远不会背着你改你的日程。（配任意 OpenAI 兼容 LLM 即活，不配也能用规则解析。）
- **纸面有八种质感**。米纸、霜蓝瓷、夜墨之外，还有燕麦亚麻、雾青水彩、竹青条纹、樱雾花笺、墨靛呢格——纹理全部纯 CSS 绘制，深色主题下 logo 自动反色。手机状态栏颜色随主题联动。
- **年、月、日、项目四层视角**。年计划放心愿/旅行/购物/读过的书/看过的电影和"给今年的一句话"；月计划管习惯打卡和收支；日计划管今天；项目页把大目标拆成每组三行的清单，进度环挂在卡片上。
- **两个设备同时打开，互相看得见**。基于 SSE 的实时同步：手机上写一笔，桌面浏览器自动刷新——正在输入的内容不会被覆盖。
- **它是你的**。单用户设计，没有账号体系、没有遥测、没有协作邀请入口。数据就是一个 SQLite 文件（外加 WAL），`pnpm agenda export` 一键导出全部 JSON，`backup` 自动留 14 天日备。
- **手机上像个真 App**。加到主屏幕就是全屏 PWA：底部标签栏、滑动切页、长按多选、键盘避让，深色模式齐活。
- **七种语言**。中/繁/英/日/韩/西/法，跟随系统语言自动选择，设置里随时改。
- **工程上认真**。664 个自动化测试；接口全部 zod strict 校验（多一个字段就 400）；每次数据库迁移前自动备份；`pnpm agenda doctor` 九项自检。

## 快速开始（macOS）

要求：Node ≥ 22.13、pnpm。

```bash
git clone https://github.com/wuchichiumike/serai-agenda.git
cd serai-agenda
cp .env.example .env && chmod 600 .env    # 填入 USERNAME / PASSWORD
pnpm install
bash deploy/install.sh --dry-run          # 先看要做什么
bash deploy/install.sh                    # 安装并启动 LaunchAgent
open http://127.0.0.1:8080
```

服务只监听 `127.0.0.1`。想从手机访问，两条安全路线二选一：

| 路线 | 适合 | 怎么做 |
|---|---|---|
| **Cloudflare Tunnel** | 有自己域名 | 命名隧道指向 8080，全程 HTTPS，不开任何端口 |
| **Tailscale Serve** | 只有自己的设备 | `tailscale serve --bg --https=443 http://127.0.0.1:8080`，仅 tailnet 内可达 |

完整部署、升级、备份恢复、日志轮转说明见 [docs/09-deploy-ops.md](docs/09-deploy-ops.md)。

### 日常命令

```bash
pnpm agenda doctor        # 九项自检：环境/凭据/服务/备份/入口……全 ✓ 才算装好
pnpm agenda backup        # 手动备份数据库
pnpm agenda export my.json  # 全量数据导出（JSON）
pnpm agenda sessions      # 查看/吊销登录会话
```

## 技术一览

```
pnpm monorepo
├─ shared/      zod v4 Op 协议（34 种操作，全部 strict）+ 视图类型 + schema 派生
├─ server/      Fastify 5 + node:sqlite(WAL)，单一写入路径 applyOps + 写前快照撤销
├─ web/         Vite + 原生 TypeScript，零框架、零运行时依赖，SSE 实时同步
└─ dsh-plugin/  可选：DeepSeek Harness 插件，让桌面 AI 也能读写你的日程
```

- 一切写入都是 **Op**：乐观更新 → 防抖合并 → 落库 → 广播。没有"保存"按钮，写完自动走。
- 撤销是**快照语义**：每条变更记录改动前的完整行数据，撤销即恢复原状，跨设备同理。
- 主题只有 CSS 变量 + 渐变/SVG 纹理，没有任何图片资源和运行时主题引擎。

## 文档

完整规格在 [docs/](docs/00-README.md)：架构、数据模型、Op 协议、HTTP API、服务端模块、前端、内置 Agent、插件、部署运维、测试计划。

## 许可

Private — © wuchichiumike。本仓库为个人自托管项目，暂不开放许可。
