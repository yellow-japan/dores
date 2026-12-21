#!/usr/bin/env bash
# pglite の回帰テストを全部流す。1つでも落ちたら exit 1。
# 使い方: supabase/tests/pglite/run-all.sh   （どの worktree からでもよい。その worktree のマイグレーションを使う）
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
export DORES_MIGRATIONS="${DORES_MIGRATIONS:-$(cd "$DIR/../../migrations" && pwd)}"
if [ ! -d "$DIR/node_modules/@electric-sql/pglite" ]; then
  echo "pglite を入れています…"
  (cd "$DIR" && npm install --silent --no-audit --no-fund) || { echo "❌ pglite を入れられませんでした"; exit 1; }
fi
total_fail=0; summary=()
for f in "$DIR"/run-*.mjs; do
  name="$(basename "$f" .mjs)"; name="${name#run-}"
  out="$(cd "$DIR" && node "$f" 2>&1)"; code=$?
  line="$(printf '%s\n' "$out" | grep -E '^[0-9]+ passed, [0-9]+ failed' | tail -1)"
  if [ $code -ne 0 ]; then
    total_fail=$((total_fail+1))
    summary+=("❌ $name  ${line:-（途中で止まりました）}")
    printf '%s\n' "$out" | grep -E '❌|Error|error' | cut -c1-200 | head -10 | sed 's/^/     /'
  else
    summary+=("✅ $name  $line")
  fi
done
printf '%s\n' "${summary[@]}"
if [ $total_fail -ne 0 ]; then echo "回帰：$total_fail 本が失敗"; exit 1; fi
echo "回帰：全部合格"
