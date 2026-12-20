#!/usr/bin/env bash
# 今の作業の一覧：worktree・ブランチ・札・main に入っていないコミット数・まだ Run していない本番 SQL
# 使い方: scripts/work/status.sh   （--brief で SQL の一覧を省く）
source "$(dirname "$0")/_lib.sh"
BRIEF="${1:-}"
fetch_base

say "■ worktree（フォルダ）"
git -C "$MAIN_DIR" worktree list | sed "s|$PARENT_DIR/|  ../|"

say ""
say "■ 作業ブランチ（$BASE に入っていないコミット数）"
found=0
while read -r br; do
  [ -n "$br" ] || continue; found=1
  n="$(git -C "$MAIN_DIR" rev-list --count "$BASE..$br")"
  dirty=""; d="$WORK_ROOT/${br#work/}"
  [ -d "$d" ] && [ -n "$(git -C "$d" status --porcelain --untracked-files=normal)" ] && dirty="（コミットしていない変更あり）"
  say "  $br  ${n}件$dirty"
done < <(git -C "$MAIN_DIR" for-each-ref --format='%(refname:short)' 'refs/heads/work/')
[ $found = 1 ] || say "  （なし）"
main_dirty="$(git -C "$MAIN_DIR" status --porcelain --untracked-files=normal | wc -l | tr -d ' ')"
[ "$main_dirty" != 0 ] && say "  ⚠️ 元の dores フォルダにコミットしていない変更が ${main_dirty} 件（だれかが main で作業中）"

say ""
say "■ 作業中の札（$CARDS_DIR）"
found=0
for c in "$CARDS_DIR"/*.md; do
  [ -f "$c" ] || continue
  case "$(basename "$c")" in prod-sql-run.md|README.md) continue;; esac
  found=1
  say "  ◆ $(basename "$c" .md)"
  grep -E '^- (指示書|さわるファイル・フォルダ|変える表・関数（マイグレーション）|dores-dev|状態|本番で Run する SQL)：' "$c" | sed 's/^/    /'
done
[ $found = 1 ] || say "  （なし）"

[ "$BRIEF" = "--brief" ] && exit 0
say ""
say "■ まだ Run していない本番 SQL（$BASE にあるが、$(basename "$SQL_LEDGER") に Run 済みと書かれていないもの）"
if [ ! -f "$SQL_LEDGER" ]; then say "  （台帳がありません：$SQL_LEDGER）"; exit 0; fi
since="$(sed -nE 's/^- 基準：([0-9]{14}).*/\1/p' "$SQL_LEDGER" | head -1)"
found=0
while read -r f; do
  [ -n "$f" ] || continue
  num="${f%%_*}"
  [ -n "$since" ] && [ "$num" -le "$since" ] && continue
  grep -qF "$f" "$SQL_LEDGER" && continue
  found=1; say "  $f"
done < <(git -C "$MAIN_DIR" ls-tree --name-only "$BASE" supabase/migrations/ | xargs -n1 basename | sort)
[ $found = 1 ] || say "  （なし）"
