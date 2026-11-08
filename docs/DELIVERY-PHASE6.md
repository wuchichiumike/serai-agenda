# DELIVERY · Phase 6 部署脚本与 doctor（ops，2026-11-09）

## 交付物

| 文件 | 内容 |
| --- | --- |
| `deploy/install.sh` | 幂等安装（09 §2 六步 + dry-run）。只动 `com.serai.agenda.*`；绝不修改 `~/.cloudflared/config.yml`、不碰其它 tunnel、不删数据 |
| `deploy/uninstall.sh` | bootout + 删两个 plist + `tailscale serve --https=443 off`；保留数据与日志 |
| `deploy/launchd/com.serai.agenda.server.plist.tmpl` | 09 §2 要点逐条（env-file、KeepAlive SuccessfulExit、ThrottleInterval 10、日志路径） |
| `deploy/launchd/com.serai.agenda.tunnel.plist.tmpl` | 09 §3：`cloudflared tunnel --no-autoupdate --config <REPO>/deploy/cloudflared.yml run agenda-mac`，KeepAlive true |
| `deploy/cloudflared.yml.example` | 模板（占位 UUID/路径 + 生成方法说明） |
| `deploy/cloudflared.yml` | 真实文件：从 `~/.cloudflared/config.yml` 复制，credentials-file 绝对路径 `/Users/mikewu/.cloudflared/ffbfeb5b-....json`，ingress 不变。**已确认 `git check-ignore` 命中，不入库** |
| `deploy/newsyslog/serai-agenda.conf` | 日志轮转模板（需 sudo，install.sh 只提示不代做，09 §7） |
| `server/src/maintenance/doctor.ts` | 09 §5 九项检查，fetch/exec/now 全注入可单测；输出零凭据 |
| `server/src/cli.ts` | `agenda doctor` 接线（`runAsync`，同步 `run` 签名不变，qa 的 maintenance-cli 测试零修改） |
| `README.md` | 安装/入口（tailscale serve 命令 + PUBLIC_ORIGINS 追加 `https://caelum.taila9ec07.ts.net` 指引）/升级/**09 §6 恢复步骤（桌面路径）**/命令速查 |
| `server/scripts/ops-sse-keepalive.mts` | SSE 长连接验收脚本（`SECONDS=300` 可跑 09 §3 的 5 分钟验收） |
| `server/test/maintenance/doctor.test.ts` | doctor 单测 12 个 |

**按团队约定未自动执行**：LaunchAgent bootstrap、tailscale serve、tunnel 启动——脚本交付 + 文档，真实安装是用户验收项。

**连带修复（自检暴露，1 行）**：`server/src/routes/static.ts` 的 `@fastify/static` 默认 `cacheControl` 在 `setHeaders` 之后覆盖响应头，导致 assets 实际是 `public, max-age=0`（04 §4 要求 `max-age=31536000, immutable`）。加 `cacheControl: false` 修复，实测头已正确。

## 自检证据（本机真实运行）

### doctor 九项（临时 DATA_DIR=/tmp/serai-p6-data、端口 18977，不碰生产 8080）

```
✓ 1 · .env：权限 600，必填齐全，git 已忽略
✓ 2 · 数据与 schema：integrity ok，schema_version=2 最新
✓ 3 · 本机 health：http://127.0.0.1:18977/api/health → 200（v0.0.0）
✗ 4 · Cloudflare 入口：tunnel 未运行，agenda.serainetwork.com → HTTP 530
    → 提示：未安装/未启动：bash deploy/install.sh（需 deploy/cloudflared.yml，见 09 §3）
─ 5 · Tailscale 入口：ACCESS_MODE=cloudflare，未启用
✓ 6 · daily 备份：agenda-20261109-062100-daily.db（26h 内）
✓ 7 · 监听地址：HOST=127.0.0.1（loopback，D6）
✓ 8 · 凭据换 token：token 200（client=doctor），logout 204
✓ 9 · LLM 连通：chat/completions（max_tokens=64）→ HTTP 200，1189ms
doctor：1 项 ✗
```

- 本机可验证项全部真跑通（8 为真实 token 换取+logout；9 为真实 provider 请求）。
- 4 的 ✗ 是约定行为：tunnel 未启动（530 = DNS 指向 Cloudflare 但 origin 无连接，证明配置就位）。
- 输出泄密扫描：doctor 全文不含 `sat_`、`.env` 中 PASSWORD/LLM_API_KEY 值（脚本比对，0 命中）。

### 静态与 SSE

- `GET /` → 200 text/html（index.html）；`/assets/index-*.js` → `cache-control: max-age=31536000, immutable`；`/` → `no-cache`；`/api/health` → `no-store`。
- `ops-sse-keepalive.mts` 60s：`SSE 60s: pings=2 events=0 连接保持 PASS`（25s ping 节奏正确；5 分钟版 `SECONDS=300` 留给真机验收）。

### 安装脚本

- `bash -n` 两脚本通过。
- `install.sh --dry-run` 连续两次输出逐字节一致（幂等），plist 渲染 0 个未替换占位符，fake HOME 下真实 `~/Library/LaunchAgents` 无新增文件，`~/.cloudflared/config.yml` md5 前后一致（未触碰）。
- `uninstall.sh --dry-run` 只列 `com.serai.agenda.*` 两项 + serve off，声明不删数据。

### 门禁

- `pnpm test` 307/307（295 + doctor 12）；`pnpm typecheck` 全绿；改动文件 eslint 0 错。

## 待用户真机验收（docs/10 Phase 6）

1. `pnpm agenda doctor` 全 ✓：需先执行 `bash deploy/install.sh`（bootstrap server+tunnel LaunchAgent）后重跑（4 转 ✓；tailscale 项按 ACCESS_MODE=both 时补 serve 命令与 PUBLIC_ORIGINS）。
2. 手机蜂窝网络访问 `https://agenda.serainetwork.com`：登录、编辑、实时看到桌面端修改（SSE 5 分钟可用 `SECONDS=300 PORT=8080 node --env-file=.env server/scripts/ops-sse-keepalive.mts` 预检）。
3. tailnet 内设备访问 `https://caelum.taila9ec07.ts.net`（需 `.env` PUBLIC_ORIGINS 追加该地址 + `tailscale serve --bg --https=443 http://127.0.0.1:8080`，README 有步骤）。
4. 重启 Mac：server/tunnel 自动恢复（RunAtLoad + KeepAlive）。
5. 用备份按 README「备份与恢复」五步恢复，数据完整。
6. （Phase 5 遗留）dsh 会话内安装插件 + 自然语言写入/撤销 + 来源徽章 dsh。
