// 架空データ（テスト会社 test-l / test-b）だけを dores-dev から消す。使い方： node scripts/loadtest/clean.mjs
//  安全：dev ref 一致時のみ（_env.mjs の安全装置＋接続文字列にも ref が含まれるか確認）。本番には流さない。
//  方式：tenant_id を持つ public テーブルを自動で全部見つけて消す（表が増えても直さなくてよい）。
//        FK の順を気にせず消すため session_replication_role=replica を使い、最後に VACUUM FULL でディスクを戻す。
import { readFileSync } from "node:fs";
import pg from "pg";
import { loadEnv, fail } from "./_env.mjs";

// 1) 安全装置：URL のプロジェクトID が dev の ref と一致するか（_env.mjs）。sb は使わないが、ここでガードを通す。
const { ref } = loadEnv();

// 2) DB 直結の接続情報（接続文字列は .env.loadtest.local の LOADTEST_DB_URL／パスワードは LOADTEST_DB_PASSWORD）。
const env = {};
for (const l of readFileSync(".env.loadtest.local", "utf8").split("\n")) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const dbUrl = env.LOADTEST_DB_URL;
if (!dbUrl) fail(".env.loadtest.local に LOADTEST_DB_URL（dev の接続文字列）が必要です。");
if (!dbUrl.includes(ref)) fail(`安全のため中止：接続文字列に dev の ref(${ref}) が含まれていません。本番には流しません。`);
const m = dbUrl.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^/@]+)\/([^?]+)/);
if (!m) fail("LOADTEST_DB_URL の形が読めません（postgresql://user:pass@host:port/db）。");
const [, user, urlPw, hostport, database] = m; const [host, port] = hostport.split(":");
const password = env.LOADTEST_DB_PASSWORD || (urlPw ? decodeURIComponent(urlPw) : "");
if (!password) fail(".env.loadtest.local に LOADTEST_DB_PASSWORD（dev DB のパスワード）が必要です。");

const c = new pg.Client({ host, port: +port || 5432, user, password, database, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = (s, p = []) => c.query(s, p);

try {
  const ts = (await q(`select id, slug from tenants where slug in ('test-l','test-b')`)).rows;
  if (ts.length === 0) { console.log("消すテスト会社はありません（test-l / test-b なし）。"); await c.end(); process.exit(0); }
  const ids = ts.map((t) => t.id);
  console.log(`dev(${ref}) から ${ids.length} 社ぶんの架空データを消します（${ts.map((t) => t.slug).join(", ")}）…`);

  // tenant_id 列を持つ public テーブルを全部見つける（新しい表が増えても自動で対象になる）
  const tables = (await q(
    `select table_name from information_schema.columns where table_schema='public' and column_name='tenant_id' order by table_name`
  )).rows.map((r) => r.table_name);

  await q("begin");
  let replica = true;
  try { await q("set local session_replication_role = replica"); } catch { replica = false; }
  let total = 0;
  for (const t of tables) {
    try {
      const r = await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [ids]);
      if (r.rowCount) { total += r.rowCount; process.stdout.write(`  ${t}(${r.rowCount})`); }
    } catch (e) { console.warn(`\n  ⚠ ${t}: ${(e.message || "").slice(0, 60)}`); }
  }
  try { await q(`delete from tenant_hostnames where tenant_id = any($1::uuid[])`, [ids]); } catch { /* 無い会社もある */ }
  const tr = await q(`delete from tenants where id = any($1::uuid[])`, [ids]);
  await q("commit");
  console.log(`\n子行 ${total} 件・会社 ${tr.rowCount} 社を削除（FK順無視=${replica ? "有効" : "使えず"}）。`);

  // dev は無人なので VACUUM FULL で実際にディスクを戻す（無料枠の容量を守る）
  process.stdout.write("ディスクを戻しています（VACUUM FULL）… ");
  await q("vacuum full");
  const sz = (await q(`select pg_size_pretty(pg_database_size(current_database())) s`)).rows[0].s;
  console.log(`完了。DBサイズ：${sz}`);
} catch (e) {
  try { await q("rollback"); } catch { /* noop */ }
  fail("消している途中で失敗：" + (e.message || e));
} finally {
  await c.end();
}
