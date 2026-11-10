# 09 · 部署与运维

目标机器是 `caelum`，macOS，Apple Silicon，Node 在 `/opt/homebrew/bin/node`（v25.8.1）。所有服务都以当前用户身份运行，用 LaunchAgent，不用 root。

## 1. 构建与目录

```
pnpm install
pnpm build            # shared → server(tsc) → web(vite build) → dsh-plugin(tsdown)
```

| 路径 | 内容 |
| --- | --- |
| `~/Downloads/serai-agenda/` | 代码仓库（运行时只读） |
| `~/Downloads/serai-agenda/.env` | 唯一的凭据和配置文件（600，已 gitignore） |
| `~/Library/Application Support/SerAI Agenda/` | 目录权限 700：`agenda.db`、`agenda.db-wal`、`backups/` |
| `LOG_DIR`（默认 `~/Library/Logs/SerAI Agenda/`，700） | `server.log`、`server.err.log`、`tunnel.log`；`LOG_DIR` 仅 install.sh/plist 模板读取，config.ts 不读 |  <!-- [SolAudit-A 2026-11-10] --> 依据：deploy/install.sh env_get LOG_DIR

## 2. `deploy/install.sh`

脚本要求幂等，可以重复执行。只操作 `com.serai.agenda.*` 这几个 LaunchAgent，以及本项目自己的 tailscale serve 配置，**不修改** `~/.cloudflared/config.yml` 和别的 tunnel。

1. 检查依赖：`node`（版本 ≥ 22.13，这个版本起 `node:sqlite` 不再需要 flag）、`pnpm`，以及 `ACCESS_MODE` 需要的 `cloudflared`、`tailscale`。
2. 创建第 1 节表里的目录并设置权限。`.env` 不存在时直接停下，提示用户填写，**不要**从 example 自动生成。`.env` 存在时，执行 `chmod 600 .env` 和 `pnpm agenda check-env`。
3. `pnpm install --frozen-lockfile && pnpm build`。
4. 从 `deploy/launchd/*.plist.tmpl` 生成 plist，写到 `~/Library/LaunchAgents/`，替换 `{{NODE}}`、`{{REPO}}`、`{{DATA_DIR}}`、`{{LOG_DIR}}`、`{{CLOUDFLARED}}`（安装时 `command -v cloudflared` 探测），  <!-- [SolAudit-A 2026-11-10] -->然后执行 `launchctl bootout gui/$UID/<label> 2>/dev/null; launchctl bootstrap gui/$UID <plist>`。
5. 按 `ACCESS_MODE` 配置入口（第 3、4 节）：Cloudflare 安装 tunnel LaunchAgent（config=deploy/cloudflared.yml，cloudflared 路径探测）；Tailscale 只打印需用户手动执行的 `tailscale serve` 命令，不代做（红线：绝不开 Funnel）。  <!-- [SolAudit-A 2026-11-10] --> 依据：install.sh 第 5 节
6. 运行 `pnpm agenda doctor`，打印结果。

`deploy/uninstall.sh` 执行 bootout 并删除这些 plist，同时执行 `tailscale serve --https=443 off`。**不删除数据目录。**

### `com.serai.agenda.server.plist.tmpl` 要点

```xml
<key>ProgramArguments</key>
<array><string>{{NODE}}</string><string>--env-file={{REPO}}/.env</string><string>{{REPO}}/server/dist/main.js</string></array>
<key>WorkingDirectory</key><string>{{REPO}}/server</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>{{LOG_DIR}}/server.log</string>
<key>StandardErrorPath</key><string>{{LOG_DIR}}/server.err.log</string>
<key>EnvironmentVariables</key><dict><key>NODE_ENV</key><string>production</string><key>DATA_DIR</key><string>{{DATA_DIR}}</string></dict>  <!-- [SolAudit-A 2026-11-10] --> 依据：deploy/launchd/com.serai.agenda.server.plist.tmpl
```

## 3. Cloudflare（默认）

现状：tunnel `agenda-mac` 已经存在，`agenda.serainetwork.com` 的 DNS 也已经指向 Cloudflare。

- 把 `~/.cloudflared/config.yml` 的内容复制成 `deploy/cloudflared.yml`。复制时**把 credentials-file 改成绝对路径**，ingress 保持不变：
  ```yaml
  tunnel: ffbfeb5b-d6d2-4d52-b781-a20872beaf85
  credentials-file: /Users/mikewu/.cloudflared/ffbfeb5b-d6d2-4d52-b781-a20872beaf85.json
  ingress:
    - hostname: agenda.serainetwork.com
      service: http://127.0.0.1:8080
    - service: http_status:404
  ```
  这个文件包含本机路径，加进 `.gitignore`。仓库里只放 `deploy/cloudflared.yml.example`。
- `com.serai.agenda.tunnel.plist.tmpl` 的 ProgramArguments：`<CLOUDFLARED> tunnel --no-autoupdate --config <REPO>/deploy/cloudflared.yml run agenda-mac`（`<CLOUDFLARED>` 为安装时 `command -v cloudflared` 探测的路径，本机现状 /opt/homebrew/bin/cloudflared），KeepAlive 为 true。  <!-- [SolAudit-A 2026-11-10] -->
- 本机的 `SerAI` tunnel 正由别的进程运行，**不要动它**。
- 验收：`cloudflared tunnel info agenda-mac` 显示有活跃连接；`curl -sI https://agenda.serainetwork.com/api/health` 返回 200。
- SSE 能否通过 Cloudflare：依赖 `/api/events` 每 25 秒一次的 ping，以及 `Cache-Control: no-cache, no-transform`。验收时连接要保持 5 分钟不断开。

## 4. Tailscale（给没有域名的部署者用）

```
tailscale serve --bg --https=443 http://127.0.0.1:8080
tailscale serve status        # 应显示 https://caelum.taila9ec07.ts.net → http://127.0.0.1:8080
```

- `.env` 的 `PUBLIC_ORIGINS` 要加上 `https://caelum.taila9ec07.ts.net`。
- 只有 tailnet 里的设备能访问。**不要**开 Funnel（`tailscale funnel`），否则服务会暴露到公网。
- 没有域名的部署者把 `ACCESS_MODE` 设为 `tailscale`：install 脚本会跳过 cloudflared 并打印需手动执行的 serve 命令，`PUBLIC_ORIGINS` 只填自己的 `https://<machine>.<tailnet>.ts.net`（代码不会自动追加）。  <!-- [SolAudit-A 2026-11-10] -->
- 如果对方不想用 `tailscale serve`，想直接访问 `http://100.x.y.z:8080`，就需要设 `HOST=0.0.0.0`、`ALLOW_PUBLIC_BIND=1`、`COOKIE_SECURE=0`。这条路径没有 TLS，**不推荐**。文档里写明风险，doctor 会给出警告。

## 5. `agenda doctor`

逐项检查（九项），每项输出 `✓`（通过）、`✗`（失败）、`⚠`（警告）或 `─`（未启用/跳过），失败项附修复提示：  <!-- [SolAudit-A 2026-11-10] --> 依据：maintenance/doctor.ts MARK

1. `.env` 存在且权限无组/其他位（mode&077==0；推荐 600，400/700 亦通过，通过时文案显示实际八进制与依据「权限 600/400/700（无组/其他位）」）；必填变量齐全（经 loadConfig 校验），且与 check-env 共用同一解析结果、含坏行格式检查（第 N 行不是 KEY=VALUE 时 ✗，只报行号不回显内容）；`git check-ignore .env` 确认它被忽略。  <!-- [SolAudit-A 2026-11-10] --> 依据：doctor.ts 第 1 项、cli.ts loadEnvForCli
2. 数据目录可写；`PRAGMA integrity_check` 返回 ok；`schema_version` 是最新版本。
3. `http://127.0.0.1:PORT/api/health` 返回 200。
4. ACCESS_MODE 包含 cloudflare 时：`launchctl print gui/$UID/com.serai.agenda.tunnel` 输出含 `state = running`；`PUBLIC_ORIGINS` 里第一个非 `.ts.net` 的 HTTPS origin（本部署即 https://agenda.serainetwork.com）的 `/api/health` 返回 200，并且响应头带 `cf-ray`。  <!-- [SolAudit-A 2026-11-10] -->
5. ACCESS_MODE 包含 tailscale 时：`tailscale serve status --json` 里有到 `127.0.0.1:PORT` 的映射；`PUBLIC_ORIGINS` 包含这个 ts.net 地址。
6. 最近 26 小时内有 daily 备份。
7. `HOST` 不是 loopback 时给出警告。
8. 用 `.env` 里的凭据真实换一次 token（client 为 `doctor`），成功后立即调用 logout。
9. `LLM_*` 三项都已填写时，向 `LLM_BASE_URL` 发一次最小的 chat 请求（`max_tokens: 64`，因为推理 token 也计入这个上限，见 07 §1），确认 key 可用；三项不齐输出 `─` 跳过。输出检查标记、请求路径与 max_tokens、HTTP 状态码（收到响应时）和耗时，失败附提示，不输出凭据。  <!-- [SolAudit-A 2026-11-10] -->

## 6. 备份与恢复

- 自动备份：每天一次加上每次迁移前一次，保留 14 天（05 maintenance）。
- 手动备份：`pnpm agenda backup`。
- 恢复步骤：先 `launchctl bootout gui/$UID/com.serai.agenda.server`，然后把 `agenda.db` 和 `-wal`、`-shm` 文件移到别处备份，再把要恢复的备份文件复制成 `agenda.db`，最后重新 bootstrap 并运行 doctor。这个流程写进 README，**不做**成自动恢复命令。
- 导出：页面上的 `GET /api/export`，或者 `pnpm agenda export file.json`。

## 7. 日志与升级

- 日志是 pino 输出的 JSON。轮转用 `newsyslog`：仓库提供 `deploy/newsyslog/serai-agenda.conf` 模板；install 脚本提示用户把模板里的 `<user>` 替换为自己的用户名后，自行 `sudo cp` 到 `/etc/newsyslog.d/serai-agenda.conf`，**这一步需要 sudo**，脚本不代执行，设为可选。  <!-- [SolAudit-A 2026-11-10] --> 依据：install.sh 第 6 节
- 升级流程：`git pull && pnpm install && pnpm build`，然后执行 `launchctl kickstart -k gui/$UID/com.serai.agenda.server`。服务启动时会自动迁移，迁移前会自动备份。
