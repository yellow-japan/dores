#!/usr/bin/env bash
# main に入った作業を片付ける：worktree とブランチを消し、札を done/ に移す（札は消さない）
# 使い方: scripts/work/cleanup.sh <作業名>   （main に入っていなくても消す時だけ --force）
source "$(dirname "$0")/_lib.sh"
NAME="${1:-}"; check_name "$NAME"; FORCE="${2:-}"
BRANCH="work/$NAME"; DIR="$WORK_ROOT/$NAME"; CARD="$CARDS_DIR/$NAME.md"
cd "$MAIN_DIR"

if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  fetch_base
  merged=0
  if git merge-base --is-ancestor "$BRANCH" "$BASE"; then merged=1
  else
    # Squash などで入ったときは、このブランチで変えたファイルが main と同じ中身かで見る
    files="$(git diff --name-only "$(git merge-base "$BRANCH" "$BASE")" "$BRANCH")"
    if [ -n "$files" ] && git diff --quiet "$BASE" "$BRANCH" -- $files; then merged=1; fi
  fi
  if [ $merged = 0 ] && [ "$FORCE" != "--force" ]; then
    stop "$BRANCH はまだ $BASE に入っていません。片付けません（入れずに捨てるときだけ：cleanup.sh $NAME --force）"
  fi
  [ $merged = 0 ] && say "⚠️ main に入っていませんが --force なので片付けます"
fi

if [ -d "$DIR" ]; then
  if [ -n "$(git -C "$DIR" status --porcelain --untracked-files=normal)" ] && [ "$FORCE" != "--force" ]; then
    git -C "$DIR" status --short
    stop "$DIR にコミットしていない変更があります。片付けません"
  fi
  git worktree remove --force "$DIR" || stop "worktree を消せませんでした：$DIR"
  say "worktree を消しました：$DIR"
fi
git worktree prune
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then git branch -q -D "$BRANCH" || stop "ブランチを消せませんでした：$BRANCH"; say "ブランチを消しました：$BRANCH"; fi

if [ -f "$CARD" ]; then
  [ "$FORCE" = "--force" ] && [ "${merged:-1}" = 0 ] && st="main に入れずに片付けた" || st="main に入った"
  set_card_field "$CARD" "状態" "$st"
  mkdir -p "$CARDS_DIR/done"
  mv "$CARD" "$CARDS_DIR/done/$NAME.md" && say "札を移しました：06_system/in-progress/done/$NAME.md"
fi
say "片付けました：$NAME"
