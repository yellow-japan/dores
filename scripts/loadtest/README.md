# loadtest — 大人数・別会社のテスト用の架空データ（dores-dev 専用）

本番（dores-prod）には絶対に入れません。`.env.loadtest.local` の dev プロジェクトIDと URL が一致するときだけ動きます。
架空データだけ（会社「テスト会社L/B」・店「テストL店001」・人「テストL太郎0001」）。本物の名前・金額は使いません。

## 1. 代表がやること：環境ファイルを作る
リポジトリ直下に **`.env.loadtest.local`**（`.gitignore` 済み・コミットされません）を作り、次の3つを入れてください：

```
LOADTEST_SUPABASE_URL=https://<dev-project-ref>.supabase.co
LOADTEST_SERVICE_ROLE_KEY=<dev の service_role キー>
LOADTEST_DEV_PROJECT_REF=<dev-project-ref>   # URL の <...> と同じ文字列
```

- `LOADTEST_SUPABASE_URL` と `LOADTEST_DEV_PROJECT_REF` が食い違うと、安全装置で止まります（本番URLを入れても動きません）。
- 値はチャットに書かないでください。

## 2. DBの大きさを測る（入れる前）
dev の SQL エディタで `scripts/loadtest/db_size.sql` を実行し、`db_size` を控える。

## 3. 入れる（まず3か月）
```
node scripts/loadtest/seed.mjs --months 3
```
終わると、入れた行数と「1年ぶんの行数の見込み」を表示します。

## 4. DBの大きさを測る（入れた後）→ 判断
もう一度 `db_size.sql` を実行。**（後 − 前）が3か月ぶんの増加**。
- 1年ぶんの見込み（＝増加×約4 ＋ 固定ぶん）が **400MB 以下**なら、いったん消して1年分を入れ直す：
  ```
  node scripts/loadtest/clean.mjs
  node scripts/loadtest/seed.mjs --months 12
  ```
- 400MB を超えそうなら、**3か月分のまま**で測定（STEP2）に進む。

## 5. 消す
```
node scripts/loadtest/clean.mjs      # test-l / test-b の2社だけ消す
```

## 6. 終わったら：dev の service_role キーを作り直す
1. Supabase ダッシュボード → 対象プロジェクト（dev）→ Settings → **API Keys**（または Project API keys）。
2. `service_role` の **Reset / Regenerate** を実行（古いキーは無効化される）。
3. `.env.loadtest.local` を削除するか、新しいキーに置き換える。
4. 新しいキーはどこにもコミットしない（このファイルは `.gitignore` 済み）。

※ seed はログに URL やキーの値を出しません。
