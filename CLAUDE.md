# DO'reS — AI向けルール

このリポジトリは**株式会社イエローの新システム DO'reS**（Next.js + Supabase）。
現行のGAS版（`yellow-portal`）から移行していくための新基盤。

## 作業前に必ず読む（会社の方針・設計の正本）

`../yellow-brain` が正本。作業を始める前に次を読む：

- `../yellow-brain/home.md`（目次）
- `../yellow-brain/06_system/roadmap.md`（移行計画）
- `../yellow-brain/06_system/master-data-design.md`（共通マスター設計＝`status: approved` が正）

`yellow-brain` の `status: approved` の情報だけを会社の正式情報として扱う。承認を変えられるのは代表だけ。

## 開発ログ

作業の記録は **`../yellow-brain/06_system/dev-log/`** に書く（yellow-brain のルール＝フロントマター・末尾に `## 関連`・`home.md` へのリンクに従う）。

## 守ること（必須）

1. **秘密情報をGitHubに上げない。** Supabase の URL・anon key・service_role key・DBパスワード・アクセストークンは `.env.local` だけに置き、`.gitignore` に入れる。`.env.example` にはキー名だけ（値は空）。
2. **service_role key は画面側（ブラウザで動くコード）に絶対に入れない。** サーバー専用。
3. **秘密情報を代表にチャットで送らせない。** キー・パスワードの入力が必要なときは、代表が自分でターミナルや `.env.local` に入れる手順を案内する。
4. **表の変更は必ずマイグレーション（`supabase/migrations/*.sql`）で行う。** Supabase管理画面で直接いじらない（変更履歴をGitに残す）。
5. **本物の個人情報・店舗データを入れない。** テストデータは明らかに架空のもの（「テスト店舗A」「テスト太郎」など）。
6. **機能の段階（`features.stage`）は変えない。** 段階は代表が「機能の管理」で選ぶ（計画中／開発中／テスト中／完成）。Claude Code は段階を変更しない（マイグレーションの seed で初めて作るときの既定値は除く）。そのかわり、**機能を作り終えたとき・本番に入れたときは、報告のいちばん最後に「段階を〇〇にしてください」と一言そえる**（例：「完成したので、機能の管理で段階を『完成』にしてください」）。

## 複数の Claude Code で開発するとき

いつでも複数の Claude Code が同時に動いている前提で作業する。**1つの作業 ＝ 1つのフォルダ（git worktree `../dores-work/<作業名>`）＝ 1つのブランチ `work/<作業名>`**。道具は `scripts/work/`。

1. **作業を始める前に必ず**：
   - `scripts/work/status.sh` を流して、ほかの作業と札（`../yellow-brain/06_system/in-progress/*.md`）を全部読む。
   - 作業名（半角小文字・数字・ハイフン）を決めて `scripts/work/start.sh <作業名>`。以後は `../dores-work/<作業名>` で作業する。**元の `dores` フォルダ（main）では作業しない。**
   - 札（`06_system/in-progress/<作業名>.md`）に「指示書」「さわるファイル・フォルダ」「変える表・関数」「dores-dev を使うか」を書く。
2. **ぶつかりそうなら止まる**：ほかの札と、さわるファイル・表・関数が重なったら、作業を始めずに代表に聞く。
   - とくに **シフト・人の所属・権限の関数（`can_*`・`current_*`）・`features`** は重なりやすい。1つの作業だけがさわる。
3. **マイグレーション**：ファイルは `scripts/work/new-migration.sh <説明>` で作る（番号＝main の最大の次の時間帯＋作った分秒。ぶつかりにくく、必ず既存の後ろに並ぶ）。ほかの札にある表・関数は変えない。報告の最後に「本番で Run する SQL（番号順）」を書く。
4. **dores-dev**：大量データを入れる・消す作業は、札に「dores-dev：使う（重い・大量データ）」と書く。そのあいだ、ほかの作業は dores-dev で書き込みのテストをしない（pglite の自動テストはよい）。
5. **テスト**：pglite の回帰は `supabase/tests/pglite/run-all.sh`（その worktree のマイグレーションで全部流す）。新しいテストは `supabase/tests/pglite/run-<名前>.mjs` に置く（`MIG` は `process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname`、最後は `process.exit(fail ? 1 : 0)`）。テストの日付は締切に引っかからないよう**1年以上先**にする（近い日だと、日がたつと締切切れで落ちる）。
6. **yellow-brain**：記録は `06_system/dev-log/<日付>-<作業名>.md`（自分だけのファイル）。**`roadmap.md`・`home.md` は書き換えない**。足したい行は報告に書く（代表と Claude がまとめて直す）。
7. **終わったら**：自分のファイルをコミット → `scripts/work/finish.sh <作業名>`（build・回帰 → 最新の main を取り込む → もう一度 build・回帰。ぶつかったら止まってファイルを出すので、自分では直さず代表に報告）→ 代表に報告（main に入れるのは代表が GitHub Desktop で：Current Worktree を dores → Pull origin → Branch「Merge into Current Branch…」で作業ブランチ → Push origin。Pull Request は使わない）。main に入ったら `scripts/work/cleanup.sh <作業名>`。
8. **コミットは自分のファイルだけ**：`git add -A` や `git add .` を使わず、ファイルを名前で足す。
9. **本番で Run した SQL** は、代表が Run したと言ったら、Claude Code が**本番で入っているか確かめてから**（読み取りだけ：`npx supabase db query --remote --read-only` で関数・表・列があるか）`../yellow-brain/06_system/in-progress/prod-sql-run.md` に1行足す（例：「（日付 代表 Run・Claude が本番で確認）」）。確かめられなかったら書かずに代表に伝える。`status.sh` はここに無いものを「まだ Run していない」と出す。
10. 今までの決まり（秘密のキー・本番の SQL・`features.stage`・架空データ）はそのまま。道具は本番の URL・キーにさわらない。`.env*` は git に入れない。

## この環境のメモ

- Supabase CLI は **`npx supabase <...>`**（グローバル導入なし・Docker不要）。テストはローカルの `supabase start` ではなく **`dores-dev` で直接**行う（表を作る前に `supabase link` する）。
- コミット・Push は **GitHub Desktop** で代表が行う（git CLIの認証は未設定）。`login` / `link` のトークン・パスワード入力も代表自身が行う。

## 関連

- 会社の脳：`../yellow-brain/home.md`
- 現行システム：`../yellow-brain/06_system/current-system.md`
