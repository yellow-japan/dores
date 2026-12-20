import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`
 create role anon; create role authenticated; create role service_role;
 grant anon to postgres; grant authenticated to postgres; grant service_role to postgres;
 create schema if not exists auth; create table if not exists auth.users(id uuid primary key,email text);
 create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;
 create schema if not exists storage; create table if not exists storage.buckets(id text primary key,name text,public boolean default false);
 create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);
 alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role; grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q = (s, p = []) => db.query(s, p); const one = async (s, p = []) => (await q(s, p)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (s, p = []) => { try { await q(s, p); return null } catch (e) { return e.message } }
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'東京') returning id`, [Y])).id
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEA = await person('店長A', 'LEA', 'store', st); await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, LEA.p, st])
await role('authenticated')

const sumB = async (m) => Number((await one(`select coalesce(sum(amount),0) s from store_budget_daily where store_id=$1 and date_trunc('month',business_date)=$2::date`, [st, m])).s)
const sumT = async (m) => Number((await one(`select coalesce(sum(amount),0) s from store_target_daily where store_id=$1 and date_trunc('month',business_date)=$2::date`, [st, m])).s)
const dayB = async (d) => one(`select amount::numeric a, is_edited, is_closed from store_budget_daily where store_id=$1 and business_date=$2`, [st, d])
const dayT = async (d) => one(`select amount::numeric a, is_edited, is_closed, closed_by_budget from store_target_daily where store_id=$1 and business_date=$2`, [st, d])
const setBudget = (m, v) => one(`select save_budget_admin($1,$2,$3,null,null,null,null,null,'by_aov',false)`, [st, m, v])

// 架空：2026-11（30日）。祝日 11/3・11/23 も重み1（初期）
await claims(MAS.u)
const N = '2026-11-01'
await setBudget(N, 3000000)
let all = (await q(`select amount::numeric a from store_budget_daily where store_id=$1 and date_trunc('month',business_date)=$2::date`, [st, N])).rows
ok('月300万・重み1・30日 → 1日10万', all.length === 30 && all.every(r => Number(r.a) === 100000))
ok('合計ぴったり 300万', await sumB(N) === 3000000)

await one(`select set_budget_day($1,'2026-11-24',200000,false)`, [st])
let d24 = await dayB('2026-11-24')
ok('11/24 を 20万に（手直し印）', Number(d24.a) === 200000 && d24.is_edited)
ok('ほか29日で280万を割る・合計300万', await sumB(N) === 3000000 && Math.abs(Number((await dayB('2026-11-01')).a) - 2800000 / 29) <= 1, String((await dayB('2026-11-01')).a))

await one(`select set_budget_day($1,'2026-11-30',null,true)`, [st])
const d30 = await dayB('2026-11-30')
ok('11/30 休み=0円', Number(d30.a) === 0 && d30.is_closed && !d30.is_edited)
ok('休み後も合計ぴったり', await sumB(N) === 3000000)
ok('11/24 は手直しのまま', Number((await dayB('2026-11-24')).a) === 200000)

let e = await throws(`select set_budget_day($1,'2026-11-02',2900000,false)`, [st])
ok('直した日の合計が月の予算をこえる → エラー', e && e.includes('こえています'), e)
ok('エラー時は何も変わらない', (await dayB('2026-11-02')).is_edited === false && await sumB(N) === 3000000)

await setBudget(N, 3300000)
ok('月330万に変更 → 11/24 は20万のまま', Number((await dayB('2026-11-24')).a) === 200000 && (await dayB('2026-11-24')).is_edited)
ok('休みもそのまま', (await dayB('2026-11-30')).is_closed)
ok('合計 330万ぴったり', await sumB(N) === 3300000)
e = await throws(`select save_budget_admin($1,$2,100000,null,null,null,null,null,'by_aov',false)`, [st, N])
ok('月の予算を直した日の合計より下げる → エラー', e && e.includes('こえています'), e)

await one(`select reset_budget_day($1,'2026-11-24')`, [st])
d24 = await dayB('2026-11-24')
const d23 = await dayB('2026-11-23')
ok('「自動にもどす」→ 自動の金額に', !d24.is_edited && Math.abs(Number(d24.a) - Number(d23.a)) <= 1, `${d24.a} vs ${d23.a}`)
ok('自動にもどした後も合計ぴったり', await sumB(N) === 3300000)

// 目標：店長
await claims(LEA.u)
await one(`select set_store_target($1,$2,3600000)`, [st, N])
const t30 = await dayT('2026-11-30')
ok('予算で休みの日は目標でも休み', t30 && t30.is_closed && t30.closed_by_budget && Number(t30.a) === 0)
ok('目標の合計ぴったり 360万', await sumT(N) === 3600000)
e = await throws(`select reset_target_day($1,'2026-11-30')`, [st])
ok('店長は予算の休みを外せない（reset）', e && e.includes('本部'), e)
e = await throws(`select set_target_day($1,'2026-11-30',100000,false)`, [st])
ok('店長は予算の休みを外せない（金額）', e && e.includes('本部'), e)
e = await throws(`select set_budget_day($1,'2026-11-10',150000,false)`, [st])
ok('店長は予算の日を直せない', e && e.includes('権限'), e)
await one(`select set_target_day($1,'2026-11-10',300000,false)`, [st])
ok('店長は目標の日を直せる・合計ぴったり', Number((await dayT('2026-11-10')).a) === 300000 && await sumT(N) === 3600000)
await one(`select set_target_day($1,'2026-11-11',null,true)`, [st])
ok('店長は目標だけの休みを作れる', (await dayT('2026-11-11')).is_closed && !(await dayT('2026-11-11')).closed_by_budget && await sumT(N) === 3600000)
await one(`select reset_target_day($1,'2026-11-11')`, [st])
ok('目標だけの休みは店長が外せる', !(await dayT('2026-11-11')).is_closed)

// 本部が予算の休みを外す → 目標も自動にもどる
await claims(MAS.u)
await one(`select reset_budget_day($1,'2026-11-30')`, [st])
const t30b = await dayT('2026-11-30')
ok('予算の休みを外す → 目標も自動に', !t30b.is_closed && !t30b.closed_by_budget && Number(t30b.a) > 0)
ok('目標合計ぴったり', await sumT(N) === 3600000)
ok('目標の手直し(11/10)は残る', Number((await dayT('2026-11-10')).a) === 300000)
// 予算で新たに休み → 目標の手直しも休みへ
await one(`select set_budget_day($1,'2026-11-10',null,true)`, [st])
const t10 = await dayT('2026-11-10')
ok('目標で直した日でも予算で休み→目標も休み', t10.is_closed && t10.closed_by_budget && Number(t10.a) === 0 && await sumT(N) === 3600000)

// 全部自動にもどす
await one(`select set_budget_day($1,'2026-11-05',250000,false)`, [st])
await one(`select reset_budget_month($1,$2)`, [st, N])
const ec = Number((await one(`select count(*) c from store_budget_daily where store_id=$1 and (is_edited or is_closed) and date_trunc('month',business_date)=$2::date`, [st, N])).c)
ok('「全部自動にもどす」で手直し・休み 0', ec === 0 && await sumB(N) === 3300000)
ok('目標の予算休みも外れる', !(await dayT('2026-11-10')).is_closed)

// 全部作り直す(save_budget_admin p_full_rebuild)
await one(`select set_budget_day($1,'2026-11-05',250000,false)`, [st])
await one(`select save_budget_admin($1,$2,3300000,null,null,null,null,null,'by_aov',true)`, [st, N])
ok('「日割りを全部作り直す」で手直しも消える', !(await dayB('2026-11-05')).is_edited)

// 端数：31日・100万1円
const D = '2026-12-01'
await setBudget(D, 1000001)
ok('端数（月1,000,001円・31日）合計ぴったり', await sumB(D) === 1000001, String(await sumB(D)))
// 重みを変えても端数ぴったり・マイナスの日なし
await one(`select set_budget_weekday($1,6::smallint,1.7)`, [st])
await one(`select set_budget_weekday($1,0::smallint,1.3)`, [st])
await setBudget(D, 16)
const neg = Number((await one(`select count(*) c from store_budget_daily where store_id=$1 and amount<0`, [st])).c)
ok('小さい金額(16円)でもマイナスの日なし・合計ぴったり', neg === 0 && await sumB(D) === 16)
await setBudget(D, 1000001)
await one(`select set_budget_day($1,'2026-12-24',333333,false)`, [st])
await one(`select set_budget_day($1,'2026-12-31',null,true)`, [st])
ok('重みあり＋手直し＋休みで合計ぴったり', await sumB(D) === 1000001)
const sat = Number((await dayB('2026-12-26')).a), mon = Number((await dayB('2026-12-28')).a)
ok('土曜は月曜より重い（重み1.7）', sat > mon, `${sat} > ${mon}`)

// 月の予算なしで日を直す → エラー
e = await throws(`select set_budget_day($1,'2027-02-10',100000,false)`, [st])
ok('月の予算が無い月は日を直せない', e && e.includes('先に月の予算'), e)
// 全日手直しで合計が合わない → エラー
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
