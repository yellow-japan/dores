#!/usr/bin/env bash
# dores-dev（開発用）にタイムカードの見本データを入れる／消す。本番には入れない（.env.loadtest.local の dev だけ）。
#   scripts/dev/timecard-devdata.sh up                 見本データを入れる（テスト会社TC・テスト店A/B・2週間ぶん）
#   scripts/dev/timecard-devdata.sh down               見本データとテスト用ログイン4つを全部消す
#   scripts/dev/timecard-devdata.sh status             入っている数を見る
#   scripts/dev/timecard-devdata.sh password hq        パスワードを決める（hq / lea / parta / partb）。画面に出ない入力
#   scripts/dev/timecard-devdata.sh pin parta          アルバイトに仮の暗証番号を出す（parta / partb）。画面に出ない入力
#   scripts/dev/timecard-devdata.sh kiosk              iPad 画面の端末の鍵を1つ出す（このターミナルにだけ出る）
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cmd="${1:-}"; who="${2:-}"
case "$cmd" in
  password)
    read -r -s -p "パスワード（8文字以上・画面には出ません）：" s1; echo
    read -r -s -p "もう一度：" s2; echo
    [ "$s1" = "$s2" ] || { echo "🛑 2回の入力がちがいます"; exit 1; }
    TC_SECRET="$s1" node scripts/dev/timecard-devdata.mjs password "$who" ;;
  pin)
    read -r -s -p "仮の暗証番号（数字4けた・画面には出ません）：" s1; echo
    TC_SECRET="$s1" node scripts/dev/timecard-devdata.mjs pin "$who" ;;
  *) node scripts/dev/timecard-devdata.mjs "$cmd" "$who" ;;
esac
