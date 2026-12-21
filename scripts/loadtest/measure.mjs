// STEP2 測定：重い関数・クエリを dev（投入ずみ）で EXPLAIN ANALYZE。書き込み系は BEGIN/ROLLBACK で測り、devは変えない。
//  使い方： node scripts/loadtest/measure.mjs
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";

const e = {}; for (const l of readFileSync(".env.loadtest.local", "utf8").split("\n")) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) e[m[1]] = m[2]; }
const u = e.LOADTEST_DB_URL.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^/@]+)\/([^?]+)/);
const [, us, , hp, db] = u; const [h, pt] = hp.split(":");
if (!e.LOADTEST_DB_URL.includes(e.LOADTEST_DEV_PROJECT_REF)) { console.error("🛑 dev ref 不一致"); process.exit(1); }
const c = new pg.Client({ host: h, port: +pt || 5432, user: us, password: e.LOADTEST_DB_PASSWORD, database: db, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s, p = []) => (await c.query(s, p)).rows;

// 代表的なテスト人物（会社L）を選ぶ
const L = (await q(`select id from tenants where slug='test-l'`))[0].id;
const mas = (await q(`select person_id from role_grants where tenant_id=$1 and role='MAS' and end_on is null limit 1`, [L]))[0].person_id;
const leaRow = (await q(`select person_id, scope_id store from role_grants where tenant_id=$1 and role='LEA' and scope='store' and end_on is null limit 1`, [L]))[0];
const lea = leaRow.person_id, store = leaRow.store;
const part = (await q(`select person_id from role_grants where tenant_id=$1 and role='PART' and scope_id=$2 and end_on is null limit 1`, [L, store]))[0].person_id;
const store2 = (await q(`select scope_id from role_grants where tenant_id=$1 and role='LEA' and scope='store' and scope_id<>$2 and end_on is null limit 1`, [L, store]))[0].scope_id;
// 認証できるよう auth_user_id を付ける（テストデータ・devのみ）。auth.users への FK は dev では外す（測定用）。
await q(`alter table people drop constraint if exists people_auth_user_id_fkey`);
const uid = {}; for (const [k, pid] of [["mas", mas], ["lea", lea], ["part", part]]) { uid[k] = randomUUID(); await q(`update people set auth_user_id=$1 where id=$2`, [uid[k], pid]); }
// 測る半月（データのある期間）
const per = (await q(`select start_on::text start_on, end_on::text end_on from shift_periods where store_id=$1 order by start_on desc offset 1 limit 1`, [store]))[0];
const pstart = per.start_on, pend = per.end_on;
const month = pstart.slice(0, 8) + "01";
const periodId = (await q(`select id from shift_periods where store_id=$1 and start_on=$2`, [store, pstart]))[0].id;

const claims = (who) => JSON.stringify({ sub: uid[who], role: "authenticated", aal: "aal1" });
async function measure(label, who, sql, { write = false } = {}) {
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query(`select set_config('request.jwt.claims',$1,true)`, [claims(who)]);
    // 1回ウォーム
    await c.query(`explain (analyze, costs off) ${sql}`);
    const rows = (await c.query(`explain (analyze, costs off) ${sql}`)).rows.map(r => r["QUERY PLAN"]);
    const t = rows.find(r => r.startsWith("Execution Time:"));
    const ms = t ? parseFloat(t.replace("Execution Time:", "")) : NaN;
    const idxMiss = rows.some(r => /Seq Scan on (shift_requests|shift_change_log|store_budget|store_target)\b/.test(r));
    await c.query("rollback");
    const flag = ms > 500 ? " ⚠0.5s超" : ms > 200 ? " ・やや重い" : "";
    console.log(`${ms.toFixed(0).padStart(6)} ms  ${label}${flag}${idxMiss ? "  [Seq Scan=索引なし]" : ""}`);
    return ms;
  } catch (err) { await c.query("rollback").catch(() => { }); console.log(`   ERR  ${label}: ${err.message.slice(0, 80)}`); return null; }
}

console.log(`会社L：店=${store} 半月=${pstart}〜${pend}\n--- 単位: 実行時間(ms) / 目安 DB関数 500ms 以内 ---`);
// ③半月の表まわり
await measure("③ shift_day_coverage（15分ごとの同時最少・店×16日）", "lea", `select * from shift_day_coverage('${store}','${pstart}','${pend}')`);
await measure("（旧）shift_day_counts（希望を重なりで数える）", "lea", `select * from shift_day_counts('${store}','${pstart}','${pend}')`);
await measure("③ 提出状況 shift_submission_status", "lea", `select * from shift_submission_status('${store}','${periodId}')`);
await measure("③ 公開後変更ログ select（store+action+日付）", "lea", `select 1 from shift_change_log where store_id='${store}' and action='edit' and business_date between '${pstart}' and '${pend}'`);
await measure("③ 希望 select（store+日付＝索引確認）", "lea", `select * from shift_requests where store_id='${store}' and business_date between '${pstart}' and '${pend}'`);
// 提出画面
await measure("提出 shift_submit_plan（本人・16日）", "part", `select * from shift_submit_plan('${part}','${pstart}','${pend}')`);
// 本部の重い画面
await measure("人材一覧 people（在籍・全社・本部）", "mas", `select id, display_name, employment_status from people where employment_status<>'resigned'`);
await measure("売上一覧 sales_overview（全店・本部）", "mas", `select * from sales_overview('${pend}')`);
await measure("店舗ページ 着地予想 store_sales_forecast", "lea", `select * from store_sales_forecast('${store}','${month}')`);
await measure("出勤回数 shift_attendance_counts（店×月）", "lea", `select * from shift_attendance_counts('${store}','${month}')`);
await measure("退職率 store_turnover_series（店×12か月）", "lea", `select * from store_turnover_series('${store}',12)`);
// 通知cron（全社・全員）※serviceがわりに本部で
await measure("通知 notifications_due（全社・毎時cron）", "mas", `select count(*) from notifications_due(now())`);
// 書き込み系（ROLLBACK）
const cells = (await q(`select json_agg(json_build_object('person',person_id,'date',business_date)) j from (select distinct person_id, business_date from shift_requests where store_id=$1 and business_date between $2 and $3 limit 500) t`, [store, pstart, pend]))[0].j;
await measure("まとめて登録 shift_save_bulk（500マス・set）", "lea", `select shift_save_bulk('${store}', '${JSON.stringify(cells).replace(/'/g, "''")}'::jsonb, '[{"start":600,"end":900,"store_id":"${store}","work":"store"}]'::jsonb, 'set')`, { write: true });

// 所属変更 100人を一度に反映（txn内で予約を作って apply→rollback）
try {
  await c.query("begin"); await c.query("set local role service_role");
  await q(`insert into assignment_reservations (tenant_id, person_id, from_store_id, to_store_id, effective_on, status)
           select $1, person_id, $2, $3, current_date, 'pending' from role_grants
           where tenant_id=$1 and role='PART' and scope_id=$2 and end_on is null limit 100`, [L, store, store2]);
  const t0 = Date.now(); await c.query(`select apply_part_transfers()`); const dt = Date.now() - t0;
  await c.query("rollback");
  console.log(`${String(dt).padStart(6)} ms  所属変更 apply_part_transfers（100人を一度に）${dt > 500 ? " ⚠0.5s超" : ""}`);
} catch (err) { await c.query("rollback").catch(() => { }); console.log("   ERR  apply_part_transfers: " + err.message.slice(0, 80)); }

await c.end();
