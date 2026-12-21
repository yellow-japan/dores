#!/usr/bin/env bash
# 作業を始める：最新の origin/main から ../dores-work/<作業名> に worktree とブランチ work/<作業名> を作る。
# 使い方: scripts/work/start.sh <作業名>
source "$(dirname "$0")/_lib.sh"
NAME="${1:-}"; check_name "$NAME"
BRANCH="work/$NAME"; DIR="$WORK_ROOT/$NAME"; CARD="$CARDS_DIR/$NAME.md"

[ -e "$DIR" ] && stop "フォルダがもうあります：$DIR（同じ名前の作業が動いていないか status.sh で確認）"
git -C "$MAIN_DIR" show-ref --verify --quiet "refs/heads/$BRANCH" && stop "ブランチがもうあります：$BRANCH"
[ -e "$CARD" ] && stop "札がもうあります：$CARD"

say "1) 最新を取ってきて worktree を作ります"
fetch_base
mkdir -p "$WORK_ROOT"
git -C "$MAIN_DIR" worktree add -q --no-track -b "$BRANCH" "$DIR" "$BASE" || stop "worktree を作れませんでした"
say "   $DIR  （ブランチ $BRANCH ／ もと $(git -C "$DIR" log --oneline -1 HEAD)）"

say "2) 秘密の設定ファイルをコピーします（中身は表示しません）"
for f in .env.local .env.loadtest.local; do
  if [ -f "$MAIN_DIR/$f" ]; then cp -p "$MAIN_DIR/$f" "$DIR/$f" && say "   $f をコピーしました"; fi
done
git -C "$DIR" check-ignore -q .env.local || stop ".env.local が .gitignore に入っていません。止めます"

say "3) npm install"
(cd "$DIR" && npm install --silent --no-audit --no-fund) || stop "npm install に失敗しました"

say "4) 作業中の札を置きます"
mkdir -p "$CARDS_DIR"
cat > "$CARD" <<CARD
---
title: 作業中：$NAME
type: log
status: draft
owner: 代表
updated: $(date +%F)
related: []
---
# 作業中：$NAME
- 指示書：
- ブランチ：$BRANCH ／ フォルダ：../dores-work/$NAME
- 始めた日時：$(date '+%Y-%m-%d %H:%M')
- さわるファイル・フォルダ：
- 変える表・関数（マイグレーション）：
- dores-dev：使わない
- 状態：作業中
- 本番で Run する SQL：

## 関連
- [[home|イエローの脳（目次）]]
CARD
say "   $CARD"
say "   → 「指示書」「さわるファイル・フォルダ」「変える表・関数」「dores-dev」を埋めてください"

say ""
say "5) 今動いているほかの作業"
"$(dirname "$0")/status.sh" --brief
say ""
say "ここから先は $DIR で作業します（元の dores フォルダでは作業しない）。"
