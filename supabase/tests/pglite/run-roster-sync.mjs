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
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const EMP = await person('一般', null, null, null)
await role('authenticated'); await claims(MAS.u)

ok('roster_sync_config 表あり', Number((await one(`select count(*) c from information_schema.tables where table_name='roster_sync_config'`)).c) === 1)
ok('roster_sync_runs 表あり', Number((await one(`select count(*) c from information_schema.tables where table_name='roster_sync_runs'`)).c) === 1)
ok('機能 roster_sync 登録', Number((await one(`select count(*) c from features where key='roster_sync'`)).c) === 1)

// 本部は設定できる
await one(`select set_roster_sync_config('abc123','店舗','社員','アルバイト',true)`)
const cfg = await one(`select spreadsheet_id,enabled from roster_sync_config where tenant_id=$1`, [Y])
ok('本部が設定を保存（id・enabled）', cfg.spreadsheet_id === 'abc123' && cfg.enabled === true)

// 記録を1件（service_role 相当＝postgresで）入れて RLS を見る
await role('postgres')
await one(`insert into roster_sync_runs(tenant_id,source,dry,added,resigned,transferred,roles,review) values ($1,'manual',true,3,1,1,0,2)`, [Y])
await role('authenticated'); await claims(MAS.u)
ok('本部は記録を読める', Number((await one(`select count(*) c from roster_sync_runs`)).c) === 1)
ok('本部は設定を読める', Number((await one(`select count(*) c from roster_sync_config`)).c) === 1)

// 一般社員は設定・記録を変えられない/読めない
await claims(EMP.u)
let denied = false; try { await one(`select set_roster_sync_config('x','店舗','社員','アルバイト',true)`) } catch { denied = true }
ok('一般社員は設定を変えられない', denied)
ok('一般社員は設定を読めない（RLS）', Number((await one(`select count(*) c from roster_sync_config`)).c) === 0)
ok('一般社員は記録を読めない（RLS）', Number((await one(`select count(*) c from roster_sync_runs`)).c) === 0)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
