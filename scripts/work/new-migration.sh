#!/usr/bin/env bash
# 新しいマイグレーションの空ファイルを、ぶつからない番号で作る（いまの worktree の supabase/migrations/ に）。
# 番号 = main の最大番号の「次の1時間」＋作った分秒。並行作業どうしでも重なりにくく、既存より必ず後ろに並ぶ。
# 使い方: scripts/work/new-migration.sh <英小文字の説明>   例：budget_daily_edit
source "$(dirname "$0")/_lib.sh"
DESC="${1:-}"
[[ "$DESC" =~ ^[a-z0-9_]+$ ]] || stop "説明は 半角の小文字・数字・_ だけにしてください（例：budget_daily_edit）"
HERE="$(git rev-parse --show-toplevel)"
[ "$HERE" = "$MAIN_DIR" ] && stop "元の dores フォルダでは作りません。start.sh で作った worktree の中で実行してください"
fetch_base
max="$( { git -C "$MAIN_DIR" ls-tree --name-only "$BASE" supabase/migrations/; ls "$HERE/supabase/migrations"; } \
        | xargs -n1 basename | grep -oE '^[0-9]{14}' | sort | tail -1)"
now="$(date +%Y%m%d%H%M%S)"
if [ "$now" \> "$max" ]; then num="$now"
else num="$(printf '%010d' $(( 10#${max:0:10} + 1 )))$(date +%M%S)"; fi
FILE="$HERE/supabase/migrations/${num}_${DESC}.sql"
[ -e "$FILE" ] && stop "もうあります：$FILE"
: > "$FILE"
say "作りました：supabase/migrations/${num}_${DESC}.sql"
