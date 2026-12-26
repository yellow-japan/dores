// 日報の「働いた場所」（所属以外の店・オフィス・1日に複数の店）の回帰テスト。人・店は架空。日付は1年以上先（「今日」を 2028-01-20 にする）。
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
await q(`insert into tenants(id,slug,display_name,status) values ($1,'dwp-x','会社X','active')`, [X])
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const areaA = (await one(`insert into areas(tenant_id,name) values ($1,'テストエリアA') returning id`, [Y])).id
const areaB = (await one(`insert into areas(tenant_id,name) values ($1,'テストエリアB') returning id`, [Y])).id
const mkStore = async (t, code, name, area, b = brand, c = comp) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [t, code, name, b, c, area])).id
const stA = await mkStore(Y, 'WP1', 'テスト店A', areaA), stB = await mkStore(Y, 'WP2', 'テスト店B', areaB), stC = await mkStore(Y, 'WP3', 'テスト店C', areaB)
const xc = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'XC','own') returning id`, [X])).id
const xb = (await one(`insert into brands(tenant_id,name) values ($1,'XB') returning id`, [X])).id
const stX = await mkStore(X, 'WPX', 'ほかの会社の店', null, xb, xc)
async function person(t, code, roleName, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,'2026-01-01') returning id`, [t, code, u])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, p, roleName === 'PART' ? 'part_time' : 'employee'])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const M = await person(Y, 'テスト社員', 'MEM', 'store', stA, stA)
const LB = await person(Y, 'テスト店長B', 'LEA', 'store', stB, stB)
const LC = await person(Y, 'テスト店長C', 'LEA', 'store', stC, stC)
const MAS = await person(Y, 'テスト本部', 'MAS', 'all', null, null)
const save = (d, extra) => one(`select save_daily_report($1, 4, '{}'::jsonb, true, null, $2::uuid[], $3) id`, [d, extra.ids, extra.office ?? null])
const rep = async (d) => { await pg(); const r = await one(`select store_id, worked_store_ids::text ids, worked_office from daily_reports where person_id=$1 and report_date=$2`, [M.p, d]); return r }

await as(M)
await save('2028-01-20', { ids: `{${stB},${stA},${stB}}`, office: true })
let r = await rep('2028-01-20')
ok('1日に複数の店（所属以外も）とオフィスを残せる', r.ids === `{${stB},${stA}}` && r.worked_office === true, JSON.stringify(r))
ok('同じ店は1回だけ・store_id は最初に選んだ店', r.store_id === stB)
await as(M)
await save('2028-01-19', { ids: '{}', office: true })
r = await rep('2028-01-19')
ok('オフィスだけの日は店なし', r.store_id === null && r.ids === '{}' && r.worked_office === true, JSON.stringify(r))
await as(M)
await save('2028-01-18', { ids: '{}', office: false })
r = await rep('2028-01-18')
ok('何も選ばなければ所属店', r.store_id === stA && r.ids === `{${stA}}` && r.worked_office === false, JSON.stringify(r))
await as(M)
await save('2028-01-17', { ids: `{${stX},${stC}}` })
r = await rep('2028-01-17')
ok('ほかの会社の店は入らない', r.ids === `{${stC}}`, JSON.stringify(r))
await as(M)
await one(`select save_daily_report('2028-01-16', 4, '{}'::jsonb, true, $1)`, [stC])
r = await rep('2028-01-16')
ok('前の呼び方（1店だけ）もそのまま使える', r.store_id === stC && r.ids === `{${stC}}`)

// 読める人
const reads = async (who, d) => { await as(who); const n = (await q(`select id from daily_reports where person_id=$1 and report_date=$2`, [M.p, d])).rows.length; await pg(); return n === 1 }
ok('2つめに選んだ店でも、その店の店長は読める', await reads(LB, '2028-01-20'))
ok('選んでいない店の店長は読めない', !(await reads(LC, '2028-01-20')))
ok('働いた店の店長は読める（1店のとき）', await reads(LC, '2028-01-17'))
ok('本部は読める', await reads(MAS, '2028-01-19'))

// 提出率は所属で数える（変わらない）
await as(MAS)
const rt = await one(`select * from daily_report_rates($1,'2028-01-16','2028-01-20')`, [M.p])
ok('提出率は所属で数える（働いた場所で変わらない）', rt.should_days === 5 && rt.result_days === 5, JSON.stringify(rt))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
