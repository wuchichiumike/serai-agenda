#!/usr/bin/env bash
# deploy/install.sh — SerAI Agenda 安装（docs/09 §2）。
#
# 幂等：可重复执行，重复只会 bootout+bootstrap 自己的 LaunchAgent。
# 红线：
#   - 只操作 com.serai.agenda.* 这两个 LaunchAgent；
#   - 绝不修改 ~/.cloudflared/config.yml，不碰其它 tunnel（如 SerAI）；
#   - tailscale 只配置本项目的 `tailscale serve`，不开 Funnel；
#   - 不删除数据目录。
#
# 用法：
#   bash deploy/install.sh --dry-run   # 干跑：打印将执行的系统动作，不写任何真实位置
#   bash deploy/install.sh             # 正式安装（用户亲自执行）
#
# 环境变量覆盖（主要供测试）：
#   LAUNCH_AGENTS_DIR  默认 ~/Library/LaunchAgents
#   DRY_OUT            --dry-run 时 plist 渲染输出目录（默认 mktemp -d）
set -euo pipefail

DRY=0
if [[ "${1:-}" == "--dry-run" ]]; then DRY=1; shift; fi
if [[ $# -gt 0 ]]; then echo "用法: install.sh [--dry-run]" >&2; exit 2; fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "${SCRIPT_DIR}/.." && pwd)"
LAUNCH_AGENTS_DIR="${LAUNCH_AGENTS_DIR:-${HOME}/Library/LaunchAgents}"
UID_NUM="$(id -u)"

say() { printf '%s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
run() {
  if [[ "${DRY}" -eq 1 ]]; then say "DRY-RUN: $*"; else "$@"; fi
}

# 从 .env 读裸值（KEY=VALUE，去引号），只回显被要求的键，不打印其它内容
env_get() {
  local key="$1" def="${2:-}" line val
  line="$(grep -E "^[[:space:]]*${key}=" "${REPO}/.env" 2>/dev/null | tail -n 1 || true)"
  val="${line#*=}"
  val="${val%$'\r'}"
  val="$(printf '%s' "${val}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  val="${val#\"}"; val="${val%\"}"
  val="${val#\'}"; val="${val%\'}"
  if [[ -z "${val}" ]]; then val="${def}"; fi
  printf '%s' "${val}"
}

expand_home() {
  case "$1" in
    "~") printf '%s' "${HOME}" ;;
    "~/"*) printf '%s/%s' "${HOME}" "${1#\~/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# ---------- 0. .env（docs/09 §2.2：不存在就停，绝不从 example 自动生成） ----------
[[ -f "${REPO}/.env" ]] || die "${REPO}/.env 不存在。请复制 .env.example 为 .env 并填写凭据后重试（本脚本不会自动生成）。"

ACCESS_MODE="$(env_get ACCESS_MODE cloudflare)"
PORT="$(env_get PORT 8080)"
DATA_DIR="$(expand_home "$(env_get DATA_DIR "${HOME}/Library/Application Support/SerAI Agenda")")"
LOG_DIR="$(expand_home "$(env_get LOG_DIR "${HOME}/Library/Logs/SerAI Agenda")")"

case "${ACCESS_MODE}" in
  cloudflare | tailscale | both) ;;
  *) die "ACCESS_MODE 非法：${ACCESS_MODE}（应为 cloudflare | tailscale | both）" ;;
esac

# ---------- 1. 依赖检查（docs/09 §2.1） ----------
NODE="$(command -v node || true)"
[[ -n "${NODE}" ]] || die "缺少 node：需 >= 22.13（node:sqlite 免 flag），建议 /opt/homebrew/bin/node"
NODE_OK="$(node -p 'const[a,b]=process.versions.node.split(".").map(Number);(a>22||(a===22&&b>=13))?"1":"0"')"
[[ "${NODE_OK}" == "1" ]] || die "node 版本 $(node -p 'process.versions.node') 过旧，需 >= 22.13"
command -v pnpm >/dev/null 2>&1 || die "缺少 pnpm"

CLOUDFLARED=""
if [[ "${ACCESS_MODE}" == "cloudflare" || "${ACCESS_MODE}" == "both" ]]; then
  CLOUDFLARED="$(command -v cloudflared || true)"
  [[ -n "${CLOUDFLARED}" ]] || die "ACCESS_MODE=${ACCESS_MODE} 需要 cloudflared（brew install cloudflared）"
  [[ -f "${REPO}/deploy/cloudflared.yml" ]] || die "缺 deploy/cloudflared.yml：cp ~/.cloudflared/config.yml deploy/cloudflared.yml 并把 credentials-file 改成绝对路径（见 deploy/cloudflared.yml.example）。本脚本不会修改 ~/.cloudflared/config.yml。"
fi
if [[ "${ACCESS_MODE}" == "tailscale" || "${ACCESS_MODE}" == "both" ]]; then
  command -v tailscale >/dev/null 2>&1 || die "ACCESS_MODE=${ACCESS_MODE} 需要 tailscale（brew install tailscale）"
fi

# ---------- 2. 目录与 .env 权限（docs/09 §1 表） ----------
run mkdir -p "${DATA_DIR}"
run chmod 700 "${DATA_DIR}"
run mkdir -p "${DATA_DIR}/backups"
run chmod 700 "${DATA_DIR}/backups"
run mkdir -p "${LOG_DIR}"
run chmod 700 "${LOG_DIR}"
run chmod 600 "${REPO}/.env"
say "✓ 目录与 .env 权限就绪（DATA_DIR、LOG_DIR 700，.env 600）"
run pnpm agenda check-env

# ---------- 3. 构建（docs/09 §2.3） ----------
run pnpm install --frozen-lockfile
run pnpm build

# ---------- 4. LaunchAgent（docs/09 §2.4：只动 com.serai.agenda.*） ----------
render_plist() { # $1=tmpl $2=out
  sed -e "s|{{NODE}}|${NODE}|g" \
      -e "s|{{REPO}}|${REPO}|g" \
      -e "s|{{DATA_DIR}}|${DATA_DIR}|g" \
      -e "s|{{LOG_DIR}}|${LOG_DIR}|g" \
      -e "s|{{CLOUDFLARED}}|${CLOUDFLARED}|g" \
      "$1" > "$2"
}

install_label() { # $1=label
  local label="$1" tmpl="${REPO}/deploy/launchd/$1.plist.tmpl" out
  [[ -f "${tmpl}" ]] || die "缺模板 ${tmpl}"
  if [[ "${DRY}" -eq 1 ]]; then
    local dry_dir="${DRY_OUT:-$(mktemp -d)}"
    mkdir -p "${dry_dir}"
    out="${dry_dir}/${label}.plist"
    render_plist "${tmpl}" "${out}"
    say "DRY-RUN: 渲染 ${label}.plist → ${out}（正式安装写入 ${LAUNCH_AGENTS_DIR}/${label}.plist）"
    say "DRY-RUN: launchctl bootout gui/${UID_NUM}/${label} 2>/dev/null; launchctl bootstrap gui/${UID_NUM} ${LAUNCH_AGENTS_DIR}/${label}.plist"
    return 0
  fi
  mkdir -p "${LAUNCH_AGENTS_DIR}"
  out="${LAUNCH_AGENTS_DIR}/${label}.plist"
  render_plist "${tmpl}" "${out}"
  launchctl bootout "gui/${UID_NUM}/${label}" 2>/dev/null || true
  launchctl bootstrap "gui/${UID_NUM}" "${out}"
  say "✓ ${label} 已 bootstrap"
}

install_label com.serai.agenda.server
if [[ "${ACCESS_MODE}" == "cloudflare" || "${ACCESS_MODE}" == "both" ]]; then
  install_label com.serai.agenda.tunnel
fi

# ---------- 5. 入口配置（docs/09 §3、§4；按 ACCESS_MODE 分支） ----------
if [[ "${ACCESS_MODE}" == "tailscale" || "${ACCESS_MODE}" == "both" ]]; then
  say ""
  say "Tailscale 入口（不代做，请确认后执行；绝不启用 Funnel，否则服务暴露公网）："
  say "  tailscale serve --bg --https=443 http://127.0.0.1:${PORT}"
  say "  tailscale serve status   # 应显示 https://<machine>.<tailnet>.ts.net → http://127.0.0.1:${PORT}"
  say "并把该 ts.net 地址追加进 .env 的 PUBLIC_ORIGINS，例如："
  say "  PUBLIC_ORIGINS=https://agenda.serainetwork.com,https://caelum.taila9ec07.ts.net"
  say "改完 .env 后重启服务：launchctl kickstart -k gui/${UID_NUM}/com.serai.agenda.server"
  say "（直连 http://100.x.y.z:${PORT} 需 HOST=0.0.0.0 + ALLOW_PUBLIC_BIND=1 + COOKIE_SECURE=0，无 TLS，不推荐）"
fi
if [[ "${ACCESS_MODE}" == "cloudflare" || "${ACCESS_MODE}" == "both" ]]; then
  say ""
  say "Cloudflare 入口：tunnel 由 com.serai.agenda.tunnel 运行（config=deploy/cloudflared.yml，仅 agenda-mac）。"
  say "验收：cloudflared tunnel info agenda-mac 有活跃连接；curl -sI https://agenda.serainetwork.com/api/health 返回 200。"
fi

# ---------- 6. 日志轮转（docs/09 §7：需要 sudo，设为可选，提示用户自行执行） ----------
say ""
say "可选（日志轮转，需要 sudo，本脚本不代执行）："
say "  1) 把 ${REPO}/deploy/newsyslog/serai-agenda.conf 里全部 <user> 替换为 ${USER}"
say "  2) macOS newsyslog 只读 /etc/newsyslog.conf（不自动读 /etc/newsyslog.d），追加安装、勿重复追加："
say "     sudo sh -c 'cat ${REPO}/deploy/newsyslog/serai-agenda.conf >> /etc/newsyslog.conf'"

# ---------- 7. doctor（docs/09 §2.6） ----------
say ""
if [[ "${DRY}" -eq 1 ]]; then
  say "DRY-RUN: 跳过 pnpm agenda doctor"
else
  pnpm agenda doctor
fi

say ""
say "install.sh 完成（幂等，可重复执行）。"
