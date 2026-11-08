#!/usr/bin/env bash
# deploy/uninstall.sh — 卸载 SerAI Agenda 的 LaunchAgent（docs/09 §2）。
#
# 幂等。只处理 com.serai.agenda.*；不删除数据目录与日志；不动
# ~/.cloudflared/config.yml 和其它 tunnel；tailscale 只关本项目的 serve 443。
#
# 用法：
#   bash deploy/uninstall.sh --dry-run
#   bash deploy/uninstall.sh
set -euo pipefail

DRY=0
if [[ "${1:-}" == "--dry-run" ]]; then DRY=1; shift; fi
if [[ $# -gt 0 ]]; then echo "用法: uninstall.sh [--dry-run]" >&2; exit 2; fi

LAUNCH_AGENTS_DIR="${LAUNCH_AGENTS_DIR:-${HOME}/Library/LaunchAgents}"
UID_NUM="$(id -u)"
say() { printf '%s\n' "$*"; }
run() {
  if [[ "${DRY}" -eq 1 ]]; then say "DRY-RUN: $*"; else "$@"; fi
}

for label in com.serai.agenda.server com.serai.agenda.tunnel; do
  if [[ "${DRY}" -eq 1 ]]; then
    say "DRY-RUN: launchctl bootout gui/${UID_NUM}/${label} 2>/dev/null || true"
    say "DRY-RUN: rm -f ${LAUNCH_AGENTS_DIR}/${label}.plist"
    continue
  fi
  launchctl bootout "gui/${UID_NUM}/${label}" 2>/dev/null || true
  rm -f "${LAUNCH_AGENTS_DIR}/${label}.plist"
  say "✓ ${label} 已 bootout 并删除 plist"
done

# 本项目的 tailscale serve 映射（未装 tailscale / 未配置时静默跳过）
if command -v tailscale >/dev/null 2>&1; then
  if [[ "${DRY}" -eq 1 ]]; then
    say "DRY-RUN: tailscale serve --https=443 off"
  else
    tailscale serve --https=443 off || true
    say "✓ tailscale serve --https=443 off 已执行（若此前未配置则无效果）"
  fi
fi

say ""
say "完成。数据目录与备份【未删除】：~/Library/Application Support/SerAI Agenda/"
say "日志【未删除】：~/Library/Logs/SerAI Agenda/"
say "如需彻底清理请自行确认后手动删除。"
