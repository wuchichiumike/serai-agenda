# 01 · 架构

## 1. 请求路径

```
浏览器(公网) ──HTTPS──▶ Cloudflare 边缘 ──Tunnel(agenda-mac)──▶ cloudflared ──▶ 127.0.0.1:8080
浏览器(tailnet) ─HTTPS─▶ tailscale serve (caelum.taila9ec07.ts.net:443) ─────▶ 127.0.0.1:8080
dsh 插件(本机) ──HTTP──▶ 127.0.0.1:8080            (Bearer token)
dsh 插件(他机) ──HTTPS─▶ tailnet 或公网域名          (Bearer token)
                                                     │
                                         ┌───────────▼───────────┐
                                         │ agenda-server (Fastify)│
                                         │  ├ static  web/dist    │
                                         │  ├ /api/*  REST + SSE  │
                                         │  ├ applyOps / changes  │
                                         │  └ web-agent (LLM)  ───┼──▶ LLM_BASE_URL（OpenAI 兼容）
                                         └───────────┬───────────┘
                                                     ▼
                                   ~/Library/Application Support/SerAI Agenda/agenda.db
```

- 已有资源（2026-11-09 已核实）：Cloudflare tunnel `agenda-mac`（id `ffbfeb5b-d6d2-4d52-b781-a20872beaf85`）；`~/.cloudflared/config.yml` 已经配好 `agenda.serainetwork.com → http://127.0.0.1:8080`；DNS 已解析到 Cloudflare。tunnel 目前没有连接。本机 tailnet 名是 `caelum.taila9ec07.ts.net`，目前没有 serve 配置。8080 端口空闲。
- 两条入口都在本机终止 TLS 之后，再反代到 loopback。服务端不处理证书。

## 2. 进程（launchd，见 09）

| Label | 程序 | 说明 |
| --- | --- | --- |
| `com.serai.agenda.server` | `node --env-file=<env> server/dist/main.js` | 主服务。KeepAlive |
| `com.serai.agenda.tunnel` | `cloudflared tunnel --config <repo>/deploy/cloudflared.yml run agenda-mac` | 只在 `ACCESS_MODE` 包含 cloudflare 时安装 |
| （无） | `tailscale serve --bg --https=443 http://127.0.0.1:8080` | 由 Tailscale 自己持久化，只需配置一次 |

## 3. 仓库布局

```
serai-agenda/
├─ package.json              # pnpm workspace 根；scripts: dev / build / test / lint
├─ pnpm-workspace.yaml       # packages: [shared, server, web, dsh-plugin]
├─ tsconfig.base.json
├─ .env.example
├─ .gitignore                # .env* (除 .example)、*.db、dist/、node_modules/
├─ docs/                     # 本规格
├─ prototype/                # 已定稿的前端原型（只读参考，不参与构建）
├─ shared/                   # @serai-agenda/shared：前后端和插件共用
│  └─ src/
│     ├─ ops.ts              # Op 的 zod schema + TS 类型
│     ├─ views.ts            # 读视图的 TS 类型（DayView、MonthView…）
│     ├─ dates.ts            # 日期工具（周日起始、ymd、范围）
│     ├─ limits.ts           # 字段长度和数值约束常量
│     └─ rule-agent/         # 从 prototype 移植的规则解析器（parseDate/parseTimes/ruleAgent）
├─ server/                   # @serai-agenda/server
│  ├─ src/                   # 见 05-server-modules.md
│  ├─ migrations/            # 001_init.sql …
│  └─ test/
├─ web/                      # @serai-agenda/web（Vite）
│  ├─ index.html
│  └─ src/                   # 见 06-web-frontend.md
├─ dsh-plugin/               # dsh-serai-agenda（cordis 插件）
│  └─ src/                   # 见 08-dsh-plugin.md
└─ deploy/
   ├─ cloudflared.yml        # tunnel 配置（复制自 ~/.cloudflared/config.yml）
   ├─ launchd/*.plist.tmpl
   └─ install.sh / uninstall.sh
```

## 4. 配置（env）

服务端和 AI 客户端共用**项目根目录的 `.env`**（`~/Downloads/serai-agenda/.env`，权限 600，已加入 `.gitignore`）。[SolAudit-C 2026-11-10：项目已搬家，现势路径为 `/Users/mikewu/Desktop/serai-agenda/.env`（DELIVERY D5 全局映射；dsh-plugin config.ts 默认值与 cordis.patch.yml 均已用 Desktop 路径）。] 仓库里另外提交一份不含真实值的 `.env.example`。启动时由 `node --env-file=<repo>/.env` 加载。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 仅 `127.0.0.1` / `localhost` / `::1` 可直接使用；其它值（含 `0.0.0.0`）必须同时设 `ALLOW_PUBLIC_BIND=1`，否则启动报错 |  <!-- [SolAudit-A 2026-11-10] --> 依据：config.ts LOOPBACK 判定
| `PORT` | `8080` | 1..65535 的整数 |
| `ALLOW_PUBLIC_BIND` | 未设 | 可选；仅精确值 `1` 解锁非 loopback HOST |  <!-- [SolAudit-A 2026-11-10] -->
| `DATA_DIR` | `~/Library/Application Support/SerAI Agenda` | 存放 db 和 backups；`~` / `~/` 前缀展开为主目录 |  <!-- [SolAudit-A 2026-11-10] -->
| `TZ_NAME` | `Asia/Shanghai` | 用于计算「今天」；须通过运行时 `Intl.DateTimeFormat` 合法性校验，否则启动报错 |  <!-- [SolAudit-A 2026-11-10] -->
| `ACCESS_MODE` | `cloudflare` | `cloudflare` \| `tailscale` \| `both`。只影响 install 脚本和 doctor 的检查项 |
| `PUBLIC_ORIGINS` | `https://agenda.serainetwork.com` | 逗号分隔，各项 trim 后必须能被 `new URL()` 解析（否则启动报错）。用于 Origin 和 Host 校验。启用 tailscale 时须手动追加 `https://caelum.taila9ec07.ts.net`（代码不自动追加） |  <!-- [SolAudit-A 2026-11-10] -->
| `USERNAME` | — | 必填；trim + 转小写后须匹配 `^[a-z0-9._-]{2,32}$`。唯一账号（role=owner）的用户名，已由用户填写 |  <!-- [SolAudit-A 2026-11-10] -->
| `PASSWORD` | — | 必填，明文，长度 ≥8（不去首尾空白）。启动时哈希后存入 users 表（D4 credentialsFile 同源 .env），已由用户填写 |  <!-- [SolAudit-A 2026-11-10] --> 依据：config.ts；D8 是 E2E 凭据传递、D4 才是 credentials 文件路径（DELIVERY §3）
| `AGENT_USERNAME` / `AGENT_PASSWORD` | 空 | 可选：两项必须同填同空；填时用户名 trim+小写并匹配 `^[a-z0-9._-]{2,32}$`、不得与 USERNAME 相同，密码 ≥8。默认不配，AI 直接用 `USERNAME` / `PASSWORD` |  <!-- [SolAudit-A 2026-11-10] -->
| `SESSION_TTL_DAYS` | `30` | cookie 会话，滑动续期 |
| `TOKEN_TTL_HOURS` | `24` | Bearer token，不续期，过期后客户端重新换 |
| `COOKIE_SECURE` | `1` | 仅接受 `0` / `1`。只在本机 HTTP 开发时设 `0` |  <!-- [SolAudit-A 2026-11-10] -->
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | 已填 base URL、model 和 key | [SolAudit-C 2026-11-10：key 已填入并由 doctor 第 9 项真连验证通过（DELIVERY-PHASE6 §自检证据、DELIVERY §4.1「9/9 全 ✓」）] Tencent Cloud `deepseek/deepseek-flash`。三项任一为空时使用规则后备 |
| `LLM_TIMEOUT_MS` | `60000` | |
| `BACKUP_KEEP_DAYS` | `14` | |
| `LOG_LEVEL` | `info` | |
| `LOG_DIR` | `~/Library/Logs/SerAI Agenda` | 仅 deploy/install.sh 与 plist 模板读取，config.ts 不读 |  <!-- [SolAudit-A 2026-11-10] -->
| `ENV_FILE` | 未设 | 仅 agenda CLI 读取：优先加载它指向的 .env，其次仓库根 .env、当前目录 .env（取首个存在者）；进程环境覆盖文件同名键 |  <!-- [SolAudit-A 2026-11-10] --> 依据：cli.ts envFileCandidates

AI 客户端（dsh 插件或其它脚本）直接读取同一个 `.env` 里的 `USERNAME` / `PASSWORD`。如果需要指定服务地址，可以额外设置 `AGENDA_BASE_URL`，默认是 `http://127.0.0.1:8080`。

`.env` 的格式是标准 dotenv：每行 `KEY=VALUE`，`#` 开头为注释。用户最初写的是 `KEY:VALUE`，2026-11-09 已转换成标准格式。

## 5. 安全模型

- **网络暴露**：只监听 loopback。外部只能经 Cloudflare 或 tailnet 进来。
- **Host 校验**：请求的 `Host`（转小写）必须在 `PUBLIC_ORIGINS` 的 host 列表（URL.host，含非默认端口）里，或者是 `127.0.0.1:PORT` / `localhost:PORT` / `[::1]:PORT`，或无端口的 `127.0.0.1` / `localhost`，否则返回 421。用于防 DNS rebinding。  <!-- [SolAudit-A 2026-11-10] --> 依据：config.ts allowedHosts
- **owner 会话**：cookie `sa_session`，属性 `HttpOnly; SameSite=Lax; Path=/; Secure`（`COOKIE_SECURE=1` 时）。值是 32 字节随机数的 base64url，数据库只存它的 sha256。
- **CSRF**：用 cookie 鉴权的非 GET 请求必须同时满足两个条件：`Origin` 在允许列表中（`PUBLIC_ORIGINS` 加上 loopback origin），并且带请求头 `X-Agenda-CSRF: 1`。Bearer 请求不检查。
- **agent token**：`Authorization: Bearer sat_<base64url>`，数据库只存 sha256。token 的权限见 `04-http-api.md` §2。
- **登录限流**：同一个（IP, 用户名）15 分钟内失败 5 次，锁 15 分钟；同一个用户名在全部 IP 上 15 分钟内失败 20 次，也锁 15 分钟。IP 的取法：优先 `CF-Connecting-IP`，其次 `X-Forwarded-For` 的第一段，最后用 socket 地址。只有 socket 地址是 loopback 时才信任这两个头。
- **密码**：scrypt，参数 `N=2^15, r=8, p=1, keylen=64`，盐 16 字节。存储格式是 `scrypt$15$8$1$<salt_b64>$<hash_b64>`，比较时用 `timingSafeEqual`。
- **响应头**：`Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`。经 Cloudflare 访问时加 `Strict-Transport-Security: max-age=15552000`。
- **日志**：不记录请求体、`Authorization` 头、cookie、密码和 token。审计信息写在 `changes` 表里。
- **可选加固**（不在 v1 必做范围）：在 Cloudflare Zero Trust 上给 `agenda.serainetwork.com` 加一层 Access 策略。这不影响本机 dsh 插件，因为插件走 loopback。
