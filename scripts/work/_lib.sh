#!/usr/bin/env bash
# scripts/work/*.sh の共通部品。直接は実行しない（source して使う）。
# 本番の URL・キーにはさわらない。.env* の中身は表示しない。
set -u

# 元の dores フォルダ（main）。どの worktree から呼んでも同じ場所になる。
# --path-format=absolute：相対で返ると、呼んだ場所によって見失う（元の dores フォルダから呼んだとき）
MAIN_DIR="$(cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --path-format=absolute --git-common-dir)/.." 2>/dev/null && pwd)"
[ -n "$MAIN_DIR" ] && [ -d "$MAIN_DIR/.git" ] || { printf '⛔ dores のフォルダが見つかりません（scripts/work は dores の中から動かしてください）\n' >&2; exit 1; }
PARENT_DIR="$(dirname "$MAIN_DIR")"
WORK_ROOT="$PARENT_DIR/dores-work"
BRAIN_DIR="$PARENT_DIR/yellow-brain"
CARDS_DIR="$BRAIN_DIR/06_system/in-progress"
SQL_LEDGER="$CARDS_DIR/prod-sql-run.md"
# 取り込む先。ふだんは origin/main。（DORES_BASE はこの道具の試験用。ふだん使わない）
BASE="${DORES_BASE:-origin/main}"

say()  { printf '%s\n' "$*"; }
stop() { printf '⛔ %s\n' "$*" >&2; exit 1; }

check_name() {
  [ -n "${1:-}" ] || stop "作業名を入れてください（例：budget-daily）"
  [[ "$1" =~ ^[a-z0-9][a-z0-9-]*$ ]] || stop "作業名は 半角の小文字・数字・ハイフン だけにしてください：$1"
}

fetch_base() {
  case "$BASE" in origin/*) git -C "$MAIN_DIR" fetch -q origin || stop "git fetch に失敗しました（ネットを確認）";; esac
}

# 札の「- 項目：値」の行を書き換える
set_card_field() { # file field value
  [ -f "$1" ] || return 0
  /usr/bin/sed -i '' -E "s|^- $2：.*|- $2：$3|" "$1"
  /usr/bin/sed -i '' -E "s|^updated: .*|updated: $(date +%F)|" "$1"
}

# build と pglite 回帰。落ちたら止まる。
build_and_test() { # dir label
  say "── $2：npm run build ──"
  local log; log="$(mktemp -t dores-build)"
  (cd "$1" && npm run build > "$log" 2>&1) || { tail -30 "$log"; stop "$2：build が落ちました（全文：$log）"; }
  say "✅ build OK"
  say "── $2：pglite 回帰 ──"
  DORES_MIGRATIONS="$1/supabase/migrations" "$1/supabase/tests/pglite/run-all.sh" || stop "$2：回帰が落ちました"
}
