// ページの「往復待ち」を測る（dev・架空データ）。各問い合わせの実時間(wall-clock=往復＋DB)を測り、
//  ページごとに「直列で足した合計（＝いまのクリティカルパス）」を出す。DB実行時間だけの measure.mjs とは別。
//  使い方: node scripts/loadtest/measure_pages.mjs
//  ※ dev(Mumbai)への往復は本番(東京→近傍DB)より遠いぶん大きく出る前提。構造（往復の本数）を見るための道具。
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";

const e = {}; for (const l of readFileSync(".env.loadtest.local", "utf8").split("\n")) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) e[m[1]] = m[2]; }
if (!e.LOADTEST_DB_URL?.includes(e.LOADTEST_DEV_PROJECT_REF)) { console.error("🛑 dev ref 不一致"); process.exit(1); }
const u = e.LOADTEST_DB_URL.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^/@]+)\/([^?]+)/);
const [, us, , hp, db] = u; const [h, pt] = hp.split(":");
const c = new pg.Client({ host: h, port: +pt || 5432, user: us, password: e.LOADTEST_DB_PASSWORD, database: db, ssl: { rejectUnauthorized: false } });
await c.connect();
const raw = async (s, p = []) => (await c.query(s, p)).rows;

// --- テスト人物（会社L）---
const L = (await raw(`select id from tenants where slug='test-l'`))[0].id;
const mas = (await raw(`select person_id from role_grants where tenant_id=$1 and role='MAS' and end_on is null limit 1`, [L]))[0].person_id;
const leaRow = (await raw(`select person_id, scope_id store from role_grants where tenant_id=$1 and role='LEA' and scope='store' and end_on is null limit 1`, [L]))[0];
const lea = leaRow.person_id, store = leaRow.store;
await raw(`alter table people drop constraint if exists people_auth_user_id_fkey`);
const uid = {}; for (const [k, pid] of [["mas", mas], ["lea", lea]]) { uid[k] = randomUUID(); await raw(`update people set auth_user_id=$1 where id=$2`, [uid[k], pid]); }

const ppl = (await raw(`select count(*) n from people where tenant_id=$1`, [L]))[0].n;
const stores = (await raw(`select count(*) n from stores where tenant_id=$1 and status<>'closed'`, [L]))[0].n;
// データのある半月・月
const per = (await raw(`select start_on::text s, end_on::text e from shift_periods where store_id=$1 order by start_on desc offset 1 limit 1`, [store]))[0];
const pstart = per?.s, pend = per?.e, month = pstart ? pstart.slice(0, 8) + "01" : "2026-11-01";
const periodId = pstart ? (await raw(`select id from shift_periods where store_id=$1 and start_on=$2`, [store, pstart]))[0]?.id : null;

// 置き換え候補：見られる店を1回で返す集合関数（measure用に先に作っておく。本番/devへは migration で）
await raw(`create or replace function _pp_stores_see_sales() returns setof stores language sql stable security definer set search_path=public,pg_temp as $$
  select s.* from stores s where s.tenant_id=current_acting_tenant_id() and s.status<>'closed' and can_see_sales(s.id) order by s.store_code $$`);
await raw(`grant execute on function _pp_stores_see_sales() to authenticated`);

const claims = (who) => JSON.stringify({ sub: uid[who], role: "authenticated", aal: "aal1" });
let curWho = null;
async function open(who) { await c.query("begin"); await c.query("set local role authenticated"); await c.query(`select set_config('request.jwt.claims',$1,true)`, [claims(who)]); curWho = who; }
async function done() { await c.query("rollback").catch(() => {}); curWho = null; }

// 1問い合わせの往復を測る（2回流して2回目＝温まった値）。返り: ms
async function t(label, sql, params = [], bucket = null) {
  try {
    await c.query(sql, params);
    const t0 = process.hrtime.bigint();
    await c.query(sql, params);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(`   ${ms.toFixed(0).padStart(5)} ms  ${label}`);
    if (bucket) bucket.push(ms);
    return ms;
  } catch (err) { console.log(`     ERR  ${label}: ${err.message.slice(0, 70)}`); return 0; }
}
const sum = (a) => a.reduce((x, y) => x + y, 0);

// RTT の目安（素の往復）
await open("lea");
const rtt = []; for (let i = 0; i < 5; i++) { const t0 = process.hrtime.bigint(); await c.query("select 1"); rtt.push(Number(process.hrtime.bigint() - t0) / 1e6); }
await done();
const rttMed = rtt.sort((a, b) => a - b)[2];
console.log(`\n会社L：人=${ppl}・店=${stores}（営業中）。半月=${pstart}〜${pend}`);
console.log(`素の往復(RTT)の目安 ≈ ${rttMed.toFixed(0)} ms（dev=Mumbai。本番=東京で近いぶん小さい前提）\n`);

const SEL_PEOPLE = `
 select p.id, p.display_name, p.employee_code, p.auth_user_id, p.employment_status, p.joined_on, p.left_on, p.is_top_dreamer,
  (select json_agg(json_build_object('store_id',a.store_id,'position',a.position,'end_on',a.end_on,'assignment_type',a.assignment_type,
      'stores',(select json_build_object('name',s.name,'area_id',s.area_id) from stores s where s.id=a.store_id)))
    from assignments a where a.person_id=p.id) as assignments,
  (select json_agg(json_build_object('rank_id',rh.rank_id,'achieved_on',rh.achieved_on,'ranks',(select json_build_object('name',r.name) from ranks r where r.id=rh.rank_id)))
    from rank_history rh where rh.person_id=p.id) as rank_history,
  (select json_agg(json_build_object('role',g.role,'end_on',g.end_on)) from role_grants g where g.person_id=p.id) as role_grants
 from people p where p.employment_status `;

// ===== getViewableStores の N+1（店ごとに can_see_sales を直列） =====
console.log("■ 共通：getViewableStores（見られる店）");
await open("mas");
const b0 = [];
await t(`stores 一覧 select（1回）`, `select id,name,store_code,status,area_id from stores where tenant_id=$1 order by store_code`, [L], b0);
const sids = (await raw(`select id from stores where tenant_id=$1 and status<>'closed' order by store_code`, [L])).map(r => r.id);
// 直列ループ（いまの作り）
let nplus = 0; for (const sid of sids) { const t0 = process.hrtime.bigint(); await c.query(`select can_see_sales($1)`, [sid]); nplus += Number(process.hrtime.bigint() - t0) / 1e6; }
console.log(`   ${nplus.toFixed(0).padStart(5)} ms  can_see_sales を店ごとに直列 ×${sids.length}（いまの作り）`);
const after1 = await t(`置き換え：1回で見られる店を返す（提案）`, `select id,name,area_id,store_code,status from _pp_stores_see_sales()`, [], null);
console.log(`   → いまの合計 ≈ ${(b0[0] + nplus).toFixed(0)} ms（往復 ${1 + sids.length} 本）／ 置き換え後 ≈ ${after1.toFixed(0)} ms（往復 1 本）`);
await done();

// ===== featureStates（2往復・cacheなしで複数回） =====
console.log("\n■ 共通：featureStates（会社の機能の状態）");
await open("mas");
const bf = [];
await t(`current_acting_tenant_id()`, `select current_acting_tenant_id()`, [], bf);
const tid = (await raw(`select current_acting_tenant_id()`))[0].current_acting_tenant_id;
await t(`tenant_features select`, `select feature_key,state from tenant_features where tenant_id=$1`, [tid ?? L], bf);
console.log(`   → featureStates 1回で ${sum(bf).toFixed(0)} ms（往復2本）。ページ内で複数回呼ぶと ×回数`);
await done();

// ===== /people（本部・全社） =====
console.log("\n■ /people（本部＝全社 " + ppl + "人）");
await open("mas");
const pA = [], pB = [];
// 前さばき（直列）
await t(`getMe my_person()`, `select * from my_person()`, [], pA);
await t(`featureStates ①acting`, `select current_acting_tenant_id()`, [], pA);
await t(`featureStates ②tenant_features`, `select feature_key,state from tenant_features where tenant_id=$1`, [tid ?? L], pA);
await t(`canUsePeopleTool role_grants`, `select id from role_grants where person_id=$1 and role in ('MAS','AREA','MGR','LEA') and end_on is null and start_on<=current_date limit 1`, [mas], pA);
// 本体（Promise.all 済み。中で最も重いもの＝クリティカル）
await t(`listVisiblePeople（在籍・埋め込み3つ）`, SEL_PEOPLE + `<> 'resigned'`, [], pB);
await t(`listResignedPeople（退職）`, SEL_PEOPLE + `= 'resigned'`, [], pB);
await t(`activeInviteSet`, `select person_id from registration_invites where status='active'`, [], pB);
await t(`listRanks`, `select id,name from ranks order by sort_order`, [], pB);
await t(`getIsMas is_mas()`, `select is_mas()`, [], pB);
await t(`areaRes role_grants(AREA)`, `select id from role_grants where person_id=$1 and role='AREA' and end_on is null limit 1`, [mas], pB);
await t(`loadPositionOptions（ranks/stores/areas 3並列）`, `select id,name,kind from ranks order by sort_order`, [], pB); // 3つ並列の最長を近似
console.log(`   いまのクリティカルパス ≈ 前さばき直列 ${sum(pA).toFixed(0)} ms ＋ 本体の最長 ${Math.max(...pB).toFixed(0)} ms ＝ ${(sum(pA) + Math.max(...pB)).toFixed(0)} ms`);
console.log(`   （featureStates は本体でもう一度呼ばれる＝重複。cache で消える）`);
await done();

// ===== /shift/build（店長・1店） =====
console.log("\n■ /shift/build（店長・1店・半月）");
await open("lea");
const sA = [], sParallel = [];
await t(`featureStates ①acting`, `select current_acting_tenant_id()`, [], sA);
await t(`featureStates ②tenant_features`, `select feature_key,state from tenant_features where tenant_id=$1`, [tid ?? L], sA);
await t(`getViewableStores（N+1 ×${stores}）`, `select 1`, [], null); // 実測は上の共通参照
sA.push(b0[0] + nplus);
await t(`can_manage_store_staff`, `select can_manage_store_staff($1)`, [store], sA);
// 本体 Promise.all（7本）＋ いまは別ウェーブで直列に続くもの
await t(`shift_periods`, `select id,status from shift_periods where store_id=$1 and start_on=$2`, [store, pstart], sParallel);
await t(`assignments+people`, `select a.person_id, p.display_name from assignments a join people p on p.id=a.person_id where a.store_id=$1 and a.end_on is null`, [store], sParallel);
await t(`shifts`, `select person_id,business_date,segments from shifts where store_id=$1 and business_date between $2 and $3`, [store, pstart, pend], sParallel);
await t(`shift_requests`, `select person_id,business_date,start_min,end_min from shift_requests where store_id=$1 and business_date between $2 and $3`, [store, pstart, pend], sParallel);
await t(`shift_day_off`, `select person_id,business_date from shift_day_off where store_id=$1 and business_date between $2 and $3`, [store, pstart, pend], sParallel);
await t(`shift_day_coverage`, `select * from shift_day_coverage($1,$2,$3)`, [store, pstart, pend], sParallel);
await t(`labor_help`, `select person_id,business_date,segments from labor_help where business_date between $2 and $3 and (from_store=$1 or to_store=$1)`, [store, pstart, pend], sParallel);
// いまは↓が本体のあとに直列で続く（本来は上と同じウェーブに入れられる）
const sTail = [];
await t(`shift_minors`, `select * from shift_minors($1)`, [store], sTail);
if (periodId) await t(`shift_submission_status`, `select * from shift_submission_status($1,$2)`, [store, periodId], sTail);
await t(`my_shift_work_types`, `select * from my_shift_work_types()`, [], sTail);
await t(`my_shift_company_rule`, `select * from my_shift_company_rule()`, [], sTail);
await t(`assignment_reservations(out)`, `select person_id,effective_on from assignment_reservations where from_store_id=$1 and status='pending' and effective_on<=$2`, [store, pend], sTail);
await t(`incoming_transfers`, `select * from incoming_transfers($1)`, [store], sTail);
await t(`shift_member_order`, `select person_id,sort_order from shift_member_order where store_id=$1`, [store], sTail);
await t(`shift_day_notes`, `select business_date,note from shift_day_notes where store_id=$1 and business_date between $2 and $3`, [store, pstart, pend], sTail);
console.log(`   いまのクリティカルパス ≈ 前さばき ${sum(sA).toFixed(0)} ＋ 本体最長 ${Math.max(...sParallel).toFixed(0)} ＋ 直列の尾 ${sum(sTail).toFixed(0)} ＝ ${(sum(sA) + Math.max(...sParallel) + sum(sTail)).toFixed(0)} ms`);
console.log(`   直し後の見込み ≈ 前さばき(N+1解消後) ＋ 1ウェーブ ＝ 往復が ${2 + 1 + 1}〜数本に`);
await done();

// ===== /store（店長・1店・今日タブ） =====
console.log("\n■ /store（店長・1店・数字あり）");
await open("lea");
const stTop = [], stPar = [];
await t(`getMe my_person()`, `select * from my_person()`, [], stTop);
await t(`featureStates ①acting`, `select current_acting_tenant_id()`, [], stTop);
await t(`featureStates ②tenant_features`, `select feature_key,state from tenant_features where tenant_id=$1`, [tid ?? L], stTop);
await t(`featureCatalog features`, `select key,parent_key,requires_key from features`, [], stTop);
await t(`getIsMas is_mas()`, `select is_mas()`, [], stTop);
stTop.push(b0[0] + nplus); console.log(`   ${(b0[0] + nplus).toFixed(0).padStart(5)} ms  getViewableStores（N+1 ×${stores}・上と同じ）`);
await t(`my_access_level`, `select my_access_level()`, [], stTop);
await t(`getPrimaryStoreId`, `select store_id from assignments where person_id=$1 and end_on is null and assignment_type='primary' and store_id is not null limit 1`, [lea], stTop);
await t(`can_see_sales(store)`, `select can_see_sales($1)`, [store], stTop);
await t(`can_edit_budget/target/manage（3並列）`, `select can_edit_budget($1)`, [store], stTop);
// 本体 Promise.all（部品ごと）— 代表的な重いもの
await t(`loadForecast store_sales_forecast`, `select * from store_sales_forecast($1,$2)`, [store, month], stPar);
await t(`loadToday（4並列 maybeSingle）`, `select net_sales,guests from store_daily_sales where store_id=$1 and business_date=$2`, [store, pend], stPar);
await t(`loadWeek（3並列）`, `select business_date,net_sales from store_daily_sales where store_id=$1 and business_date between $2 and $3`, [store, pstart, pend], stPar);
await t(`loadStaffList→loadRosterRaw(assignments)`, `select person_id,position,start_on,end_on from assignments where store_id=$1`, [store], stPar);
await t(`store_turnover_series`, `select * from store_turnover_series($1,12)`, [store], stPar);
console.log(`   いまのクリティカルパス ≈ 前さばき直列 ${sum(stTop).toFixed(0)} ms ＋ 本体の最長 ${Math.max(...stPar).toFixed(0)} ms ＝ ${(sum(stTop) + Math.max(...stPar)).toFixed(0)} ms`);
console.log(`   前さばきが長い（独立なのに直列）。Promise.all 化＋N+1解消で大きく減る見込み。`);
await done();

// ===== ホーム =====
console.log("\n■ ホーム（社員）");
await open("lea");
const hTop = [];
await t(`getMe my_person()`, `select * from my_person()`, [], hTop);
await t(`notices+acks+featureStates（3並列の最長）`, `select feature_key,state from tenant_features where tenant_id=$1`, [tid ?? L], hTop);
await t(`my_access_level`, `select my_access_level()`, [], hTop);
await t(`getIsPlatformAdmin`, `select is_platform_admin()`, [], hTop).catch(() => {});
await t(`my_home_layout`, `select * from my_home_layout()`, [], hTop);
await t(`am_i_part`, `select am_i_part()`, [], hTop);
console.log(`   独立した単発が直列 ≈ ${sum(hTop).toFixed(0)} ms（＋条件つきの小窓ブロックが順番に続く）`);
await done();

await c.query(`drop function if exists _pp_stores_see_sales()`).catch(() => {});
await c.end();
console.log("\n（注）dev=Mumbai への往復は本番=東京より遠いぶん大きく出ます。見るべきは『往復の本数』と『直列か並列か』。");
