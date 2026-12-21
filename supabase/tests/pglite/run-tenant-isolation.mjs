// STEP4：別会社（テナント）の分離テスト。会社Bの人から会社Lの行が見えない・書けない・RPCで触れない。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'; import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon;create role authenticated;create role service_role;grant anon to postgres;grant authenticated to postgres;grant service_role to postgres;create schema if not exists auth;create table if not exists auth.users(id uuid primary key,email text);create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;create schema if not exists storage;create table if not exists storage.buckets(id text primary key,name text,public boolean default false);create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q = (s, p = []) => db.query(s, p); const one = async (s, p = []) => (await q(s, p)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub, aal: 'aal1', role: 'authenticated' })])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const tryThrow = async (fn) => { try { await fn(); return false } catch { return true } }

// 会社（テナント）を1つ作る。shiftsState='available'|'hidden'
async function mkTenant(tag, shiftsState) {
  const t = await uid()
  await q(`insert into tenants(id,slug,display_name,status) values ($1,$2,$3,'active')`, [t, 'iso-' + tag, '会社' + tag])
  const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,$2,'own') returning id`, [t, 'C' + tag])).id
  const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [t])).id
  const area = (await one(`insert into areas(tenant_id,name) values ($1,'A') returning id`, [t])).id
  const mk = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [t, code, name, brand, comp, area])).id
  const store = await mk(tag + '01', 'テスト' + tag + '店001'); const store2 = await mk(tag + '02', 'テスト' + tag + '店002')
  await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$3,true),($2,$3,true)`, [store, store2, t])
  const au = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [au, tag + 'mas@x'])
  const mas = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$3,'active',$4,current_date) returning id`, [t, tag + 'MAS', '本部' + tag, au])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [t, mas])
  const part = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,$2,$3,'active',current_date) returning id`, [t, tag + 'P1', 'バイト' + tag])).id
  await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, part, store])
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [t, part, store])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [t, part])
  const D = '2026-12-05'
  const per = (await one(`insert into shift_periods(tenant_id,store_id,start_on,end_on,submit_deadline,status) values ($1,$2,'2026-12-01','2026-12-15','2026-11-20','published') returning id`, [t, store])).id
  await q(`insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work,kind,period_id) values ($1,$2,$3::date,$4,'x','[{"start":600,"end":900}]'::jsonb,'store','part',$5)`, [t, store, D, part, per])
  await q(`insert into shift_requests(tenant_id,period_id,store_id,person_id,business_date,start_min,end_min) values ($1,$2,$3,$4,$5::date,600,900)`, [t, per, store, part, D])
  await q(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales) values ($1,$2,$3,$4::date,100000)`, [t, comp, store, D])
  await q(`insert into daily_reports(tenant_id,person_id,store_id,report_date,status) values ($1,$2,$3,$4::date,'submitted')`, [t, mas, store, D])
  await q(`insert into tasks(tenant_id,kind,title,status,store_id) values ($1,'store','t','todo',$2)`, [t, store])
  await q(`insert into notices(tenant_id,title,body,status) values ($1,'n','b','published')`, [t])
  await q(`insert into assignment_reservations(tenant_id,person_id,from_store_id,to_store_id,effective_on,status) values ($1,$2,$3,$4,'2027-01-16','pending')`, [t, part, store, store2])
  await q(`insert into shift_day_notes(store_id,business_date,tenant_id,note) values ($1,$2::date,$3,'メモ')`, [store, D, t])
  await q(`insert into shift_work_types(tenant_id,key,label) values ($1,'iso_wt','種類')`, [t])
  await q(`insert into shift_member_order(store_id,person_id,tenant_id,sort_order) values ($1,$2,$3,1)`, [store, part, t])
  await q(`update tenant_features set state=$2 where tenant_id=$1 and feature_key='shifts'`, [t, shiftsState])
  return { t, store, store2, mas, au, part, per }
}

await role('postgres')
const L = await mkTenant('L', 'available')
const B = await mkTenant('B', 'hidden')

// ===== 会社B の本部でログイン → 会社L が見えないこと =====
await role('authenticated'); await claims(B.au)
const cntL = async (tbl, col = 'tenant_id', val = L.t) => (await one(`select count(*)::int n from ${tbl} where ${col}=$1`, [val])).n
for (const tbl of ['people', 'stores', 'shifts', 'shift_requests', 'store_daily_sales', 'daily_reports', 'tasks', 'notices', 'assignment_reservations', 'shift_day_notes', 'shift_work_types', 'shift_member_order', 'shift_periods', 'companies', 'brands']) {
  ok(`B社の本部から ${tbl} の L社の行は0件`, (await cntL(tbl)) === 0)
}
// 自社の行はちゃんと見える（分離しすぎてない）
ok('B社は自社の people は見える', (await cntL('people', 'tenant_id', B.t)) >= 2)
ok('B社は自社の shifts は見える', (await cntL('shifts', 'tenant_id', B.t)) === 1)

// ===== 会社B が 会社L へ書けない・RPCで触れない =====
ok('B社の本部は L社の shifts に直接 insert できない', await tryThrow(() => one(
  `insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work,kind) values ($1,$2,'2026-12-06'::date,$3,'x','[]'::jsonb,'store','part')`, [L.t, L.store, L.part])))
ok('B社の本部は L社の shift_day_notes を直接 insert できない', await tryThrow(() => one(
  `insert into shift_day_notes(store_id,business_date,tenant_id,note) values ($1,'2026-12-06'::date,$2,'x')`, [L.store, L.t])))
ok('B社の本部は L店に set_shift_day_note できない', await tryThrow(() => one(`select set_shift_day_note($1,'2026-12-06'::date,'x')`, [L.store])))
ok('B社の本部は L店に shift_save_person_day できない', await tryThrow(() => one(`select shift_save_person_day($1,'2026-12-06'::date,$2,'[]'::jsonb)`, [L.store, L.part])))
ok('B社の本部は L社のバイトを異動予約できない', await tryThrow(() => one(`select part_transfer_reserve($1,$2,'2027-02-16'::date,null)`, [L.part, L.store2])))
ok('B社の本部は L社の人を直接 update できない（RLS）', (await (async () => { const r = await q(`update people set display_name='乗っ取り' where tenant_id=$1`, [L.t]); return r.affectedRows ?? 0 })()) === 0)

// ===== 会社ごとの機能（shifts：L=使える / B=出さない） =====
await role('postgres')
ok('機能：L社は shifts が使える', (await one(`select feature_available($1,'shifts') a`, [L.t])).a === true)
ok('機能：B社は shifts が出ない（hidden）', (await one(`select feature_available($1,'shifts') a`, [B.t])).a !== true)

// ===== 逆向きも1つ：L社の本部から B社は見えない =====
await role('authenticated'); await claims(L.au)
ok('L社の本部から B社の shifts は0件', (await one(`select count(*)::int n from shifts where tenant_id=$1`, [B.t])).n === 0)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
