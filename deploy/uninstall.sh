#!/usr/bin/env bash
# deploy/uninstall.sh — 卸载 SerAI Agenda 的 LaunchAgent（docs/09 §2）。
#
# 幂等。只处理 com.serai.agenda.*；不删除数据目录与日志；不动
# ~/.cloudflared/config.yml 和其它 tunnel；tailscale serve 443 关闭前需确认
# （该命令作用于本机整个 443 serve 映射，见下）。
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

# 关闭 tailscale serve 443（未装 tailscale 时静默跳过）。
# 注意：`tailscale serve --https=443 off` 关闭的是本机 443 端口的【整个】
# serve 映射——若这台机器上还有其它服务的 443 serve 配置，会一并被关闭。
# 交互式运行需确认；非交互（管道/CI）跳过该命令并打印警告，由用户手动处理。
if command -v tailscale >/dev/null 2>&1; then
  if [[ "${DRY}" -eq 1 ]]; then
    say "DRY-RUN: tailscale serve --https=443 off（会关闭本机 443 端口的整个 serve 映射，含其它服务的 443 serve）"
  elif [[ -t 0 ]]; then
    printf 'tailscale serve --https=443 off 将关闭本机 443 端口的整个 serve 映射（若机器上还有其它 443 serve 会连带关闭）。确认执行？[y/N] '
    read -r ans
    case "${ans}" in
      y | Y)
        tailscale serve --https=443 off || true
        say "✓ tailscale serve --https=443 off 已执行（若此前未配置则无效果）"
        ;;
      *) say "已跳过 tailscale serve 关闭（保留现有 443 映射）" ;;
    esac
  else
    say "⚠ 非交互模式：跳过 tailscale serve --https=443 off（该命令会关闭本机 443 端口的整个 serve 映射，含其它服务）；需要请手动执行"
  fi
fi

say ""
say "完成。数据目录与备份【未删除】：~/Library/Application Support/SerAI Agenda/"
say "日志【未删除】：~/Library/Logs/SerAI Agenda/"
say "如需彻底清理请自行确认后手动删除。"
