// 日報の提出率95%（daily-rate-95）の回帰テスト。人・店はすべて架空。日付は1年以上先（「今日」を 2028-01-20 にして確かめる）。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon; create role authenticated; create role service_role;
 grant anon to postgres; grant authenticated to postgres; grant service_role to postgres;
 create schema if not exists auth; create table if not exists auth.users(id uuid primary key,email text);
 create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;
 create schema if not exists storage; create table if not exists storage.buckets(id text primary key,name text,public boolean default false);
 create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text); alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
// 「今日」を 2028-01-20 にする（テストのためだけ）
await db.exec(`create or replace function dr_jst_today() returns date language sql stable as $$ select '2028-01-20'::date $$;`)
const Y = '0000ffff-0000-0000-0000-000000000001'
const q = (s, p) => db.query(s, p)
const one = async (s, p) => (await db.query(s, p)).rows[0]
const claims = async (u) => q(`select set_config('request.jwt.claims',$1,false)`, [u ? JSON.stringify({ sub: u }) : ''])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (fn) => { try { await fn(); return false } catch { return true } }
const as = async (who) => { await role('authenticated'); await claims(who.u) }
const pg = async () => { await role('postgres'); await claims(null) }

const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'dr95-x','会社X','active')`, [X])
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const area = (await one(`insert into areas(tenant_id,name) values ($1,'テストエリア') returning id`, [Y])).id
const mkStore = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [Y, code, name, brand, comp, area])).id
const stA = await mkStore('DR1', 'テスト店A'), stB = await mkStore('DR2', 'テスト店B')
async function person(t, code, roleName, scope, sid, store, opt = {}) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on,daily_report_exempt) values ($1,$2,$2,'active',$3,'2026-01-01',$4) returning id`, [t, code, u, !!opt.exempt])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, p, roleName === 'PART' ? 'part_time' : 'employee'])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const MAS = await person(Y, 'テスト本部', 'MAS', 'all', null, null)
const LEA = await person(Y, 'テスト店長', 'LEA', 'store', stA, stA)
const M1 = await person(Y, 'テスト社員1', 'MEM', 'store', stA, stA)
const M2 = await person(Y, 'テスト社員2', 'MEM', 'store', stA, stA)
const M3 = await person(Y, 'テスト社員3', 'MEM', 'store', stB, stB)
const PART = await person(Y, 'テスト太郎', 'PART', 'store', stA, stA)
const EX = await person(Y, 'テスト会長', 'MEM', 'store', stA, stA, { exempt: true })
const XMAS = await person(X, 'ほかの本部', 'MAS', 'all', null, null)
const F = '2028-01-11', T = '2028-01-20'
// 日報（直接入れる）：社員1は 11〜20日のうち12日以外を出す（13日は遅れて出した＝結果だけ）
for (let d = 11; d <= 20; d++) {
  if (d === 12) continue
  await q(`insert into daily_reports(tenant_id,person_id,store_id,report_date,status,on_time,first_submitted_at) values ($1,$2,$3,$4,'submitted',$5,now())`,
    [Y, M1.p, stA, `2028-01-${d}`, d !== 13])
}
const rate = async (who, p) => { await as(who); const r = await one(`select * from daily_report_rates($1,$2,$3)`, [p, F, T]); await pg(); return r }

// ---------- 分母 ----------
let r = await rate(MAS, M2.p)
ok('何も登録しなければ、所属している日は全部出すべき日', r.should_days === 10 && r.result_days === 0, JSON.stringify(r))
r = await rate(MAS, M1.p)
ok('純提出と結果の提出を分けて数える', r.should_days === 10 && r.result_days === 9 && r.pure_days === 8, JSON.stringify(r))

// 本人の休み（さかのぼって7日前まで）
await as(M2)
await one(`select register_day_off('2028-01-14', true)`)
ok('本人は8日前より前の休みは登録できない', await throws(() => one(`select register_day_off('2028-01-12', true)`)))
r = await rate(MAS, M2.p)
ok('本人の休みは分母から外れる', r.should_days === 9, JSON.stringify(r))

// くり返しの休み（毎週土曜：2028-01-15 が土曜）
await pg()
await q(`insert into daily_report_weekly_off(tenant_id,person_id,weekday,starts_on) values ($1,$2,6,'2028-01-01')`, [Y, M2.p])
r = await rate(MAS, M2.p)
ok('くり返しの休み（毎週土曜）は分母から外れる', r.should_days === 8, JSON.stringify(r))
await q(`insert into daily_report_weekly_off(tenant_id,person_id,weekday,starts_on) values ($1,$2,6,'2028-01-01')`, [Y, M1.p])
r = await rate(MAS, M1.p)
ok('くり返しの休みの日でも、出した日は「出した日」として数える', r.should_days === 10 && r.result_days === 9, JSON.stringify(r))
await as(M2)
ok('本人はくり返しの休みを登録できる（今日から）', (await one(`select set_weekly_day_off(null, 4, true) v`)).v === true)
ok('同じ曜日は二重にならない', (await one(`select set_weekly_day_off(null, 4, true) v`)).v === false)
r = await rate(MAS, M2.p)
ok('今日（木曜）から効く', r.should_days === 7, JSON.stringify(r))
await as(M2)
await one(`select set_weekly_day_off(null, 4, false)`)
r = await rate(MAS, M2.p)
ok('今日始めたくり返しの休みをやめると元にもどる', r.should_days === 8, JSON.stringify(r))

// 集計に入れない日
await as(LEA)
ok('店長は集計に入れない日を決められない', await throws(() => one(`select set_daily_report_excluded_day('2028-01-11', null, 'テスト', true)`)))
await as(MAS)
await one(`select set_daily_report_excluded_day('2028-01-11', null, 'テストの休み', true)`)
await one(`select set_daily_report_excluded_day('2028-01-16', $1, 'テスト店Bの休業日', true)`, [stB])
r = await rate(MAS, M2.p)
ok('会社の「集計に入れない日」は全員の分母から外れる', r.should_days === 7, JSON.stringify(r))
const r3 = await rate(MAS, M3.p)
ok('店の「集計に入れない日」はその店の人だけ外れる', r3.should_days === 8, JSON.stringify(r3))
await as(XMAS)
ok('ほかの会社の本部は、こちらの店の日を決められない', await throws(() => one(`select set_daily_report_excluded_day('2028-01-12', $1, null, true)`, [stA])))

// 書かない人・アルバイト
await as(MAS)
let scope = (await q(`select * from daily_report_rates_scope($1,$2,null)`, [F, T])).rows
ok('書かない人とアルバイトは一覧に出ない', !scope.some(x => x.person_id === EX.p || x.person_id === PART.p) && scope.length === 4, String(scope.length))

// ---------- 本人のかわりの休み ----------
await as(LEA)
ok('店長は自分の店の人の休みを登録できる', (await one(`select set_day_off_for($1,'2028-01-19',true) v`, [M2.p])).v === true)
await pg()
ok('だれが代わりに登録したかが残る', (await one(`select created_by, by_proxy from daily_report_days_off where person_id=$1 and off_date='2028-01-19'`, [M2.p])).created_by === LEA.p)
await as(LEA)
ok('店長はほかの店の人の休みは登録できない', await throws(() => one(`select set_day_off_for($1,'2028-01-19',true)`, [M3.p])))
await as(PART)
ok('アルバイトは代わりに登録できない', await throws(() => one(`select set_day_off_for($1,'2028-01-19',true)`, [M2.p])))
await as(M1)
ok('社員は代わりに登録できない', await throws(() => one(`select set_day_off_for($1,'2028-01-19',true)`, [M2.p])))
await as(XMAS)
ok('ほかの会社の本部は代わりに登録できない', await throws(() => one(`select set_day_off_for($1,'2028-01-19',true)`, [M2.p])))
await as(MAS)
ok('本部はほかの店の人の休みも登録できる', (await one(`select set_day_off_for($1,'2028-01-18',true) v`, [M3.p])).v === true)
ok('出した日は代わりに休みにできない', await throws(() => one(`select set_day_off_for($1,'2028-01-17',true)`, [M1.p])))
ok('本部は代わりに取り消せる', (await one(`select set_day_off_for($1,'2028-01-18',false) v`, [M3.p])).v === true)
r = await rate(MAS, M2.p)
ok('代わりに登録した休みも分母から外れる', r.should_days === 6, JSON.stringify(r))

// ---------- 休みの日に出したら ----------
await as(M2)
await one(`select register_day_off('2028-01-17', true)`)
await one(`select save_daily_report('2028-01-17', 4, '{}'::jsonb, true, null)`)
await pg()
ok('休みの日に出したら、休みの登録は取り消される', !(await one(`select 1 x from daily_report_days_off where person_id=$1 and off_date='2028-01-17'`, [M2.p])))
r = await rate(MAS, M2.p)
ok('休みの日に出したら、出した日として数える', r.should_days === 6 && r.result_days === 1, JSON.stringify(r))

// ---------- 合計が合う ----------
await as(MAS)
scope = (await q(`select * from daily_report_rates_scope($1,$2,null)`, [F, T])).rows
const sum = (k) => scope.reduce((a, x) => a + x[k], 0)
const summ = (await one(`select daily_report_rate_summary($1,$2) j`, [F, T])).j
ok('全社の率＝人ごとの合計', summ.should_days === sum('should_days') && summ.result_days === sum('result_days') && summ.pure_days === sum('pure_days'), JSON.stringify(summ))
const sm = (await q(`select * from daily_report_store_month_rates($1,$2)`, [F, T])).rows
ok('店ごとの率＝人ごとの合計', sm.reduce((a, x) => a + x.should_days, 0) === sum('should_days') && sm.reduce((a, x) => a + x.result_days, 0) === sum('result_days'))
const smA = sm.find(x => x.store_id === stA), aRows = scope.filter(x => x.store_name === 'テスト店A')
ok('店Aの率＝店Aの人の合計', smA.should_days === aRows.reduce((a, x) => a + x.should_days, 0) && smA.people === aRows.length)
ok('店ごとの率は低い順', sm.length === 2 && Number(sm[0].result_rate) <= Number(sm[1].result_rate))
ok('目標の既定は95%・結果の提出', Number(summ.target_rate) === 95 && summ.target_basis === 'result')
const pt = (await q(`select month::text m from daily_report_store_month_rates('2027-12-25','2028-01-31')`)).rows
ok('月ごとに分かれる（ジャービス用）', pt.every(x => x.m === '2027-12-01' || x.m === '2028-01-01') && pt.some(x => x.m === '2027-12-01'), JSON.stringify(pt))
await as(LEA)
const sl = (await one(`select daily_report_rate_summary($1,$2) j`, [F, T])).j
ok('店長の合計は自分の店の人だけ', sl.people === 3, String(sl.people))
await as(XMAS)
ok('ほかの会社からは見えない', (await one(`select daily_report_rate_summary($1,$2) j`, [F, T])).j.people === 0 && (await q(`select * from daily_report_store_month_rates($1,$2)`, [F, T])).rows.length === 0)
await as(M1)
ok('社員は自分の分だけ', (await q(`select * from daily_report_rates_scope($1,$2,null)`, [F, T])).rows.length <= 1)

// ---------- 目標の設定 ----------
await as(LEA)
ok('店長は目標を変えられない', await throws(() => one(`select set_daily_report_target(90,'pure',null)`)))
await as(MAS)
ok('目標は1〜100%', await throws(() => one(`select set_daily_report_target(120,'result',null)`)))
await one(`select set_daily_report_target(90,'pure',11)`)
const ts = (await one(`select daily_report_target_settings() j`)).j
ok('本部は目標・判定に使う率・店長への通知の時刻を変えられる', Number(ts.target_rate) === 90 && ts.target_basis === 'pure' && ts.lead_hour === 11, JSON.stringify(ts))
ok('集計に入れない日が設定に出る', ts.excluded.length === 2)
await one(`select set_daily_report_target(95,'result',10)`)

// ---------- まだの人と声かけ ----------
await as(LEA)
let miss = (await q(`select * from daily_report_missing_follow('2028-01-20', null)`)).rows
ok('店長の「まだの人」は自分の店の人だけ', miss.length >= 1 && miss.every(x => x.store_name === 'テスト店A') && miss.some(x => x.person_id === M2.p), JSON.stringify(miss.map(x => x.display_name)))
await one(`select daily_report_mark_followed($1,'2028-01-20')`, [M2.p])
miss = (await q(`select * from daily_report_missing_follow('2028-01-20', null)`)).rows
const m2 = miss.find(x => x.person_id === M2.p)
ok('「声をかけた」がだれ・いつで残る', m2.follow_count === 1 && m2.followed_by_name === 'テスト店長' && !!m2.followed_at)
ok('店長はほかの店の人に声かけを記録できない', await throws(() => one(`select daily_report_mark_followed($1,'2028-01-20')`, [M3.p])))
await as(M1)
ok('社員は声かけを記録できない', await throws(() => one(`select daily_report_mark_followed($1,'2028-01-20')`, [M2.p])))
ok('社員にはフォローの一覧が出ない', (await q(`select * from daily_report_missing_follow('2028-01-20', null)`)).rows.length === 0)
ok('社員は声かけの記録を読めない', (await q(`select id from daily_report_followups`)).rows.length === 0)
await as(XMAS)
ok('ほかの会社は声かけの記録を読めない', (await q(`select id from daily_report_followups`)).rows.length === 0)
await as(MAS)
ok('「まだの人」の一覧は率の計算と合う', (await q(`select * from daily_report_not_submitted('2028-01-20', null)`)).rows.length === scope.length - scope.filter(x => x.person_id === M1.p).length)

// ---------- 通知 ----------
await pg()
const due = async (ts) => (await q(`select * from notifications_due($1::timestamptz)`, [ts])).rows
let n = await due('2028-01-20 10:30:00+09')
const lead = n.filter(x => x.type === 'daily_missing_lead')
ok('店長に、昨日（19日）のまだの人のまとめが1通', lead.length === 1 && lead[0].person_id === LEA.p, JSON.stringify(lead))
ok('休みの人はまとめに入らない（社員2は19日が休み）', lead.length === 1 && !lead[0].body.includes('テスト社員2') && lead[0].body.startsWith('1人'), lead[0]?.body)
ok('ほかの時刻には送らない', (await due('2028-01-20 12:30:00+09')).filter(x => x.type === 'daily_missing_lead').length === 0)
n = await due('2028-01-17 09:30:00+09')
const wk = n.filter(x => x.type === 'daily_rate_weekly')
ok('月曜9時に、本部に先週の提出率', wk.length === 1 && wk[0].person_id === MAS.p && wk[0].body.includes('目標 95'), JSON.stringify(wk))
ok('月曜以外は送らない', (await due('2028-01-18 09:30:00+09')).filter(x => x.type === 'daily_rate_weekly').length === 0)
await q(`update notification_settings set hour=23 where tenant_id=$1 and type='daily_missing'`, [Y])
n = (await due('2028-01-20 23:10:00+09')).filter(x => x.type === 'daily_missing')
ok('書き忘れの通知：休みの人・書かない人には送らない', !n.some(x => x.person_id === EX.p) && n.some(x => x.person_id === M3.p))
await q(`insert into daily_report_excluded_days(tenant_id,off_date) values ($1,'2028-01-20')`, [Y])
n = (await due('2028-01-20 23:10:00+09')).filter(x => x.type === 'daily_missing')
ok('書き忘れの通知：集計に入れない日には送らない', n.length === 0)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
