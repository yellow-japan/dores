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
const AL = await person('バイト', null, null, null)
await role('authenticated'); await claims(MAS.u)

// --- add_store（本部）---
const newId = (await one(`select add_store('テスト新店','千葉','direct','preparing') id`)).id
ok('本部は店舗を追加できる', !!newId)
const ns = await one(`select store_code, name, operation_type, status, area_id from stores where id=$1`, [newId])
ok('店舗コードが採番される(S始まり)', /^S\d{3}$/.test(ns.store_code), ns.store_code)
ok('状態=準備中(preparing)・直営', ns.status === 'preparing' && ns.operation_type === 'direct')
ok('エリアが作られて紐づく', !!ns.area_id)
const fcId = (await one(`select add_store('テストFC店','栃木','fc','open') id`)).id
const fc = await one(`select operation_type, company_id from stores where id=$1`, [fcId])
const fcComp = await one(`select company_type from companies where id=$1`, [fc.company_id])
ok('FC店はFC法人になる', fc.operation_type === 'fc' && fcComp.company_type === 'fc_partner')
// 店長は追加できない
await claims(LEA.u)
let denied = false; try { await one(`select add_store('ダメ店','東京','direct','open')`) } catch { denied = true }
ok('店長は店舗を追加できない', denied)

// --- store_sph_month ---
await claims(MAS.u)
await one(`select set_labor_wage($1,'2000-01-01',1000,1000)`, [st])
// 売上・目標の直接INSERTはRLS対象なので所有者ロールでシード
await role('postgres')
for (const [d, v] of [['2026-12-11', 100000], ['2026-12-04', 120000], ['2026-11-27', 80000], ['2026-11-20', 100000]])
  await one(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales) values ($1,$2,$3,$4,$5)`, [Y, comp, st, d, v])
await one(`insert into store_target_daily(tenant_id,store_id,business_date,amount) values ($1,$2,'2026-12-18',200000)`, [Y, st])
await one(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales) values ($1,$2,$3,'2026-12-18',180000)`, [Y, comp, st])
await role('authenticated'); await claims(MAS.u)
await one(`select save_labor_plan($1,'2026-12-18',$2,'manual','[]','target',null)`, [st, JSON.stringify([{ gid: 'a', name: 'A', kind: 'part', start: 600, end: 1260, work: 'store' }])]) // 11h - 休憩1h = 10h
const r = await one(`select store_sph_month($1,'2026-12-01','2026-12-31','2026-12-18') j`, [st])
const j = r.j
ok('plan_hours=10h', Number(j.plan_hours) === 10, JSON.stringify({ h: j.plan_hours }))
ok('予測(目標)=20万/10h=20000', Number(j.sph_target) === 20000, JSON.stringify({ t: j.sph_target }))
ok('予測(直近平均)=平均10万/10h=10000', Number(j.sph_recent) === 10000, JSON.stringify({ c: j.sph_recent, recent: j.recent_sales }))
ok('実績=18万/10h=18000', Number(j.sph_actual) === 18000, JSON.stringify({ a: j.sph_actual }))
// アルバイトは見られない
await claims(AL.u)
const r2 = await one(`select store_sph_month($1,'2026-12-01','2026-12-31','2026-12-18') j`, [st])
ok('数字が見えない人はvisible:false', r2.j.visible === false)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
