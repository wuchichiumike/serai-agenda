# SerAI Agenda

单用户电子手账 + 日程网站（规格见 [docs/00-README.md](docs/00-README.md)）。服务只监听 `127.0.0.1:8080`，经 Cloudflare Tunnel 和/或 Tailscale Serve 对外。

- 项目根（本机）：`/Users/mikewu/Desktop/serai-agenda`
- 凭据与配置：项目根 `.env`（权限 600，已 gitignore，参考 `.env.example`）
- 数据：`~/Library/Application Support/SerAI Agenda/`（`agenda.db` + `backups/`，目录 700）
- 日志：`~/Library/Logs/SerAI Agenda/`（pino JSON）

## 安装（macOS LaunchAgent）

先填好 `.env`（脚本不会从 example 自动生成），然后：

```bash
bash deploy/install.sh --dry-run   # 先看将执行什么（不写系统、不启服务）
bash deploy/install.sh             # 正式安装（幂等，可重复执行）
```

install.sh 会：检查 node ≥ 22.13 / pnpm /（按 `ACCESS_MODE`）cloudflared、tailscale；建目录并设权限；`pnpm install --frozen-lockfile && pnpm build`；渲染 `deploy/launchd/*.plist.tmpl` 到 `~/Library/LaunchAgents/` 并 `launchctl bootstrap`（只动 `com.serai.agenda.*`）；按 `ACCESS_MODE` 提示入口配置；最后跑 `pnpm agenda doctor`。

卸载：`bash deploy/uninstall.sh`（bootout 并删除这两个 plist，关本项目的 `tailscale serve 443`；**不删数据目录**）。

### Cloudflare 模式（默认，`ACCESS_MODE=cloudflare|both`）

1. `cp ~/.cloudflared/config.yml deploy/cloudflared.yml`，把 `credentials-file` 改成**绝对路径**（模板与说明见 [deploy/cloudflared.yml.example](deploy/cloudflared.yml.example)）。
2. `deploy/cloudflared.yml` 含本机路径，已在 `.gitignore`；仓库只提交 example。
3. 安装脚本只以 `--config deploy/cloudflared.yml run agenda-mac` 起本项目的 tunnel；**绝不修改 `~/.cloudflared/config.yml`，不碰其它 tunnel（如 SerAI）**。
4. 验收：`cloudflared tunnel info agenda-mac` 有活跃连接；`curl -sI https://agenda.serainetwork.com/api/health` 返回 200。

### Tailscale 模式（`ACCESS_MODE=tailscale|both`）

安装脚本只打印指引，由你确认后执行：

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8080
tailscale serve status   # 应显示 https://<machine>.<tailnet>.ts.net → http://127.0.0.1:8080
```

把该地址追加进 `.env`：`PUBLIC_ORIGINS=https://agenda.serainetwork.com,https://caelum.taila9ec07.ts.net`，然后
`launchctl kickstart -k gui/$UID/com.serai.agenda.server`。
只有 tailnet 内设备可访问；**不要开 Funnel**（`tailscale funnel` 会把服务暴露公网）。
直连 `http://100.x.y.z:8080` 需 `HOST=0.0.0.0` + `ALLOW_PUBLIC_BIND=1` + `COOKIE_SECURE=0`，没有 TLS，**不推荐**（doctor 会警告）。

## 日常命令

```bash
pnpm agenda check-env          # 校验 .env（只输出 <set>/<missing>/<default>，不打印值）
pnpm agenda doctor             # 九项自检（09 §5）：✓/✗ + 修复提示
pnpm agenda backup             # 手动备份，打印文件路径
pnpm agenda sessions [--revoke <id>|--revoke-all]
pnpm agenda export out.json    # 导出全部业务数据
```

日志轮转（可选，需 sudo，脚本不代做）：把 [deploy/newsyslog/serai-agenda.conf](deploy/newsyslog/serai-agenda.conf) 里的 `<user>` 换成你的用户名后
`sudo cp` 到 `/etc/newsyslog.d/`。

## 升级

```bash
git pull && pnpm install && pnpm build
launchctl kickstart -k gui/$UID/com.serai.agenda.server
```

服务启动时自动迁移，迁移前自动备份。

## 备份与恢复（docs/09 §6）

自动备份：每天一次 + 每次迁移前一次，保留 14 天（`BACKUP_KEEP_DAYS`）。手动：`pnpm agenda backup`。

**恢复步骤**（没有自动恢复命令，按序手动执行；`~` 为本机用户家目录）：

1. 停服务：`launchctl bootout gui/$UID/com.serai.agenda.server`
2. 把当前数据移走备份（不要直接删）：
   ```bash
   D="$HOME/Library/Application Support/SerAI Agenda"
   mkdir -p /tmp/agenda-recover-$(date +%s)
   mv "$D/agenda.db" "$D/agenda.db-wal" "$D/agenda.db-shm" /tmp/agenda-recover-*/ 2>/dev/null
   ```
3. 把要恢复的备份复制为数据库：`cp "$D/backups/agenda-<时间戳>-<tag>.db" "$D/agenda.db"`
4. 重新启动：`launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.serai.agenda.server.plist`
5. 跑 `pnpm agenda doctor` 确认全 ✓，页面上核对数据。

导出兜底：页面上的 `GET /api/export`，或 `pnpm agenda export file.json`。

## 开发

```bash
pnpm install && pnpm build && pnpm test
pnpm dev                        # server + web 并行 dev
```

dsh 插件（`dsh-plugin/`）安装与用法见 [docs/08-dsh-plugin.md](docs/08-dsh-plugin.md)。

## 多语言（i18n）

前端全部界面文案集中在 `web/src/i18n/`：

- `zh.ts` — 源语言目录（唯一真源），扁平点号 key（`nav/day/month/project/yearly/cards/review/calendar/activity/chat/login/settings/common/toast/picker…`），值支持 `{n}` 插值。
- `en.ts` — 英文目录，`Catalog<typeof zh>` 类型强制 key 与 zh 完全对齐（漏译编译不过，parity 测试兜底）。
- `index.ts` — 运行时：`t(key, params?)`、`getLang()/setLang()`（localStorage `sa.lang`，默认 `zh`）、`onLangChange()`、`LANGS` 注册表、日期本地化辅助（`WEEKDAYS`/`MONTHS`/`fmtDateLabel`）。

语言入口在 **设置页**（`#/settings`，桌面左导航底部 / 移动「更多」sheet）；切换后当前视图、外壳导航、聊天面板立即重渲染并持久化。

不翻译的数据边界：用户输入的一切内容（格子、清单、项目文本、change summary）、agent 回复正文、服务端 preview 标签。

### 加第三种语言（三步）

1. 复制 `en.ts` → `fr.ts`（结构 = `zh.ts`），把值翻译成目标语言；在 `index.ts` 的 `Lang` 联合类型与 `CATALOGS` 注册。
2. 在 `index.ts` 的 `LANGS` 加 `{ code: 'fr', label: 'Français' }`（label 用语言自称，不翻译）。
3. 补 `WEEKDAYS.fr`（周日起始 7 项）与 `MONTHS.fr`（12 项）数组；`fmtDateLabel` 里非 `zh/en` 的格式分支按需扩展。

跑 `pnpm test`——`i18n.parity` 会校验 key 集合与 zh 完全一致。
