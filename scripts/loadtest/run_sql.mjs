// dev の Postgres に .sql ファイルを流す（DDL可・サイズ制限なし）。使い方： node scripts/loadtest/run_sql.mjs <file.sql>
//  安全：接続先に LOADTEST_DEV_PROJECT_REF が含まれるときだけ動く。本番の接続文字列では止まる。
import { readFileSync } from "node:fs";
import pg from "pg";

function env() {
  let text; try { text = readFileSync(".env.loadtest.local", "utf8"); } catch { bail(".env.loadtest.local が見つかりません。"); }
  const e = {}; for (const l of text.split("\n")) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m) e[m[1]] = m[2].replace(/^["']|["']$/g, ""); }
  return e;
}
function bail(m) { console.error("🛑 " + m); process.exit(1); }

const file = process.argv[2];
if (!file) bail("流す .sql ファイルを指定してください。");
const e = env();
const url = e.LOADTEST_DB_URL, ref = e.LOADTEST_DEV_PROJECT_REF;
if (!url) bail(".env.loadtest.local に LOADTEST_DB_URL（dev の接続文字列）がありません。");
if (!ref) bail(".env.loadtest.local に LOADTEST_DEV_PROJECT_REF がありません。");
if (!url.includes(ref)) bail(`安全のため中止：接続文字列に dev の ref(${ref}) が含まれていません。本番には流しません。`);

// 接続文字列を手で分解（パスワードの特殊文字で URL パーサが壊れるのを避ける。最後の @ をホスト区切りにする）。
const m = url.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^/@]+)\/([^?]+)(?:\?.*)?$/);
if (!m) bail("LOADTEST_DB_URL の形が読めません（postgresql://user:pass@host:port/db の形で入れてください）。");
const [, dbUser, dbPass, hostport, dbName] = m;
const [dbHost, dbPort] = hostport.split(":");
// パスワードは LOADTEST_DB_PASSWORD を優先（URLに入れると特殊文字で壊れやすいため）。
const pass = e.LOADTEST_DB_PASSWORD || dbPass;
if (!pass) bail("DBパスワードが空です。.env.loadtest.local に LOADTEST_DB_PASSWORD=<devのDBパスワード> を足してください。");
const sql = readFileSync(file, "utf8");
const client = new pg.Client({ host: dbHost, port: dbPort ? Number(dbPort) : 5432, user: dbUser, password: pass, database: dbName, ssl: { rejectUnauthorized: false } });
console.log(`dev(${ref}) に ${file} を流します…（${(sql.length / 1024).toFixed(0)}KB）`);
await client.connect();
try { await client.query(sql); console.log("✅ 完了"); }
catch (err) { console.error("🛑 SQL エラー：" + err.message); process.exitCode = 1; }
finally { await client.end(); }
