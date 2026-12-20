#!/usr/bin/env bash
# 作業を終える：build と回帰 → 最新の main を取り込む → もう一度 build と回帰 → Push の手順と本番 SQL を出す
# 使い方: scripts/work/finish.sh <作業名>
source "$(dirname "$0")/_lib.sh"
NAME="${1:-}"; check_name "$NAME"
BRANCH="work/$NAME"; DIR="$WORK_ROOT/$NAME"; CARD="$CARDS_DIR/$NAME.md"
[ -d "$DIR" ] || stop "フォルダがありません：$DIR"
[ "$(git -C "$DIR" branch --show-current)" = "$BRANCH" ] || stop "$DIR が $BRANCH になっていません"
if [ -n "$(git -C "$DIR" status --porcelain --untracked-files=normal)" ]; then
  git -C "$DIR" status --short
  stop "コミットしていない変更があります。自分のファイルを名前で git add してコミットしてから、もう一度"
fi

say "=== 1) いまの状態で build と回帰 ==="
build_and_test "$DIR" "取り込む前"

say ""
say "=== 2) 最新の $BASE を取り込みます ==="
fetch_base
before="$(git -C "$DIR" rev-parse HEAD)"
if ! git -C "$DIR" merge --no-edit -q "$BASE" > /dev/null 2>&1; then
  conflicts="$(git -C "$DIR" diff --name-only --diff-filter=U)"
  git -C "$DIR" merge --abort 2>/dev/null
  say "ぶつかったファイル："
  printf '%s\n' "$conflicts" | sed 's/^/  /'
  set_card_field "$CARD" "状態" "作業中（main とぶつかった：$(printf '%s' "$conflicts" | tr '\n' ' ')）"
  stop "$BASE とぶつかりました。取り込みは取り消しました（自分では直しません）。代表に報告してください"
fi
if [ "$before" = "$(git -C "$DIR" rev-parse HEAD)" ]; then
  say "取り込むものはありませんでした"
else
  say "取り込みました：$(git -C "$DIR" log --oneline -1 HEAD)"
  say ""
  say "=== 3) 取り込んだあとで、もう一度 build と回帰 ==="
  (cd "$DIR" && npm install --silent --no-audit --no-fund) || stop "npm install に失敗しました"
  build_and_test "$DIR" "取り込んだ後"
fi

dups="$(ls "$DIR/supabase/migrations" | grep -oE '^[0-9]{14}' | sort | uniq -d)"
[ -n "$dups" ] && stop "マイグレーションの番号が main のものと重なりました：$dups（scripts/work/new-migration.sh で作り直してください）"

sqls="$(git -C "$DIR" diff --name-only --diff-filter=A "$BASE...HEAD" -- supabase/migrations/ | xargs -n1 basename 2>/dev/null | sort)"
set_card_field "$CARD" "状態" "報告済み（Push 待ち）"
[ -n "$sqls" ] && set_card_field "$CARD" "本番で Run する SQL" "$(printf '%s' "$sqls" | tr '\n' ' ')"

say ""
say "=== 4) 代表への手順 ==="
say "GitHub Desktop で："
say "  1. File → Add Local Repository… で $DIR を選ぶ（初回だけ）"
say "  2. 上の Current Branch が $BRANCH になっているのを確かめて「Publish branch / Push origin」"
say "  3. 「Create Pull Request」→ GitHub で「Create pull request」→「Merge pull request」"
say "  4. main に入ったら Claude Code に「cleanup して」と言う（scripts/work/cleanup.sh $NAME）"
say ""
say "本番で Run する SQL（番号順・main に入ってから SQL Editor で）："
if [ -n "$sqls" ]; then printf '%s\n' "$sqls" | sed "s|^|  supabase/migrations/|"; else say "  （なし）"; fi
