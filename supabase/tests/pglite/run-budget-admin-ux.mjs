// 予算管理（本部）を使いやすく：店ごとの can_edit_budget を1回にまとめた関数／日割りを直すと、どの画面の関数でも同じ数字になるか。架空の店・金額だけ。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon;create role authenticated;create role service_role;grant anon to postgres;grant authenticated to postgres;grant service_role to postgres;create schema if not exists auth;create table if not exists auth.users(id uuid primary key,email text);create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;create schema if not exists storage;create table if not exists storage.buckets(id text primary key,name text,public boolean default false);create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q = (s, a = []) => db.query(s, a); const one = async (s, a = []) => (await q(s, a)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const a1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const a2 = (await one(`insert into areas(tenant_id,name) values ($1,'A2') returning id`, [Y])).id
const mk = async (code, area) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$2,$3,$4,$5,'direct') returning id`, [Y, code, brand, comp, area])).id
const stA = await mk('テスト店A', a1), stB = await mk('テスト店B', a1), stC = await mk('テスト店C', a2)
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEA = await person('店長A', 'LEA', 'store', stA); await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, LEA.p, stA])
const SV = await person('SV1', 'AREA', 'area', a1)
await role('authenticated')

// ---- C：予算を入れられる店を1回で ----
const ids = async () => (await q(`select id from stores_i_can_edit_budget()`)).rows.map((r) => r.id).sort()
await claims(MAS.u)
ok('本部：全店', JSON.stringify(await ids()) === JSON.stringify([stA, stB, stC].sort()))
await claims(LEA.u)
ok('店長：0店（予算は本部）', (await ids()).length === 0)
await claims(SV.u)
ok('SV：本部スイッチOFFなら0店', (await ids()).length === 0)
await claims(MAS.u); await one(`select set_store_page_config(true)`)
await claims(SV.u)
ok('SV：スイッチONなら担当エリアの店だけ', JSON.stringify(await ids()) === JSON.stringify([stA, stB].sort()))
let allSame = true
for (const s of [stA, stB, stC]) if ((await one(`select can_edit_budget($1) c`, [s])).c !== (await ids()).includes(s)) allSame = false
ok('1店ずつの can_edit_budget と同じ判定', allSame)

// ---- B-3：12/24 を 20万に直すと、どの関数でも同じ ----
await claims(MAS.u)
const M = '2027-12-01', D = '2027-12-24'
await one(`select save_budget_admin($1,$2,3100000,null,null,null,null,null,'by_aov',false)`, [stA, M])
const before = Number((await one(`select amount from store_budget_daily where store_id=$1 and business_date=$2`, [stA, D])).amount)
ok('31日・310万 → 12/24 は自動で10万', before === 100000)
await one(`select set_budget_day($1,$2,200000,false)`, [stA, D])
const daily = Number((await one(`select amount from store_budget_daily where store_id=$1 and business_date=$2`, [stA, D])).amount)
ok('カレンダー（store_budget_daily）：12/24＝20万', daily === 200000)
const so = await one(`select day_budget, mtd_budget, month_budget from sales_overview($1) where store_id=$2`, [D, stA])
ok('売上管理・全店一覧（sales_overview）の 12/24 の予算＝20万', Number(so.day_budget) === 200000, JSON.stringify(so))
const mtd = Number((await one(`select sum(amount) s from store_budget_daily where store_id=$1 and business_date between $2 and $3`, [stA, M, D])).s)
ok('sales_overview の月初〜12/24 の予算＝日割りの合計', Number(so.mtd_budget) === mtd, `${so.mtd_budget} = ${mtd}`)
ok('sales_overview の月の予算＝310万（日割りの合計と同じ）', Number(so.month_budget) === 3100000 && Number((await one(`select sum(amount) s from store_budget_daily where store_id=$1 and business_date between $2 and '2027-12-31'`, [stA, M])).s) === 3100000)
const lds = (await one(`select labor_day_sales($1,$2) j`, [stA, D])).j
ok('人時売上シミュレーター（labor_day_sales）の 12/24 の予算＝20万', Number(lds.budget) === 200000, JSON.stringify(lds))
// 着地予想：実績がある日までの日割り予算（店舗ページ・ホーム・レポート・Yリーグの予算達成）。今日より先の月なので、実績を入れた日までで確かめる。
await role('postgres')
for (let d = 1; d <= 24; d++) await q(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales) values ($1,$2,$3,$4,90000)`, [Y, comp, stA, `2027-12-${String(d).padStart(2, '0')}`])
await role('authenticated'); await claims(MAS.u)
// 全社予実（lib/budget-admin.ts）と同じ数え方：実績がある最後の日までの日割り合計
const toDate = Number((await one(`select sum(amount) s from store_budget_daily where store_id=$1 and business_date <= (select max(business_date) from store_daily_sales where store_id=$1 and business_date between $2 and '2027-12-31')`, [stA, M])).s)
ok('全社予実の「日割り予算（実績日まで）」に 12/24 の20万が入る', toDate === mtd, `${toDate}`)
// 店長の目標も同じ：目標の日を直すと labor_day_sales も同じ
await claims(LEA.u)
await one(`select set_store_target($1,$2,3410000)`, [stA, M])
await one(`select set_target_day($1,$2,250000,false)`, [stA, D])
const lt = (await one(`select labor_day_sales($1,$2) j`, [stA, D])).j
ok('目標：12/24 を25万に直す → labor_day_sales の目標も25万', Number(lt.target) === 250000)
const tsum = Number((await one(`select sum(amount) s from store_target_daily where store_id=$1 and business_date between $2 and '2027-12-31'`, [stA, M])).s)
ok('目標：日の合計＝月の目標', tsum === 3410000)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
