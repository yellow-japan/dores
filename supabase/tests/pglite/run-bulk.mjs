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
const q = (s, p = []) => db.query(s, p); const one = async (s, p = []) => (await q(s, p)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub, aal: 'aal1', role: 'authenticated' })])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id

await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [Y, code, name, brand, comp, area1])).id
const A = await mkStore('S001', 'テスト店A'); const B = await mkStore('S002', 'テスト店B')
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$3,true),($2,$3,true)`, [A, B, Y])
const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [u])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, u])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])
const mkPart = async (code, name, store) => { const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,$2,$3,'active',current_date) returning id`, [Y, code, name])).id; await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store]); await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, p, store]); await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [Y, p]); return p }
const P1 = await mkPart('YA1', 'テスト一', A), P2 = await mkPart('YA2', 'テスト二', A)
const D1 = '2028-01-20', D2 = '2028-01-21'
await role('authenticated'); await claims(u)
const blocks = [{ start: 1020, end: 1320, store_id: A, work: 'store' }]
const cells = [{ person: P1, date: D1 }, { person: P1, date: D2 }, { person: P2, date: D1 }, { person: P2, date: D2 }]

// set
let r = (await one(`select shift_save_bulk($1,$2::jsonb,$3::jsonb,'set') j`, [A, JSON.stringify(cells), JSON.stringify(blocks)])).j
await role('postgres')
ok('set：4マスに入る', r.done === 4 && (await one(`select count(*)::int n from shifts where store_id=$1 and work='store'`, [A])).n === 4, JSON.stringify(r))

// clear
await role('authenticated'); await claims(u)
r = (await one(`select shift_save_bulk($1,$2::jsonb,'[]'::jsonb,'clear') j`, [A, JSON.stringify(cells)])).j
await role('postgres')
ok('clear：ぜんぶ消える', r.done === 4 && (await one(`select count(*)::int n from shifts where store_id=$1`, [A])).n === 0)

// request：希望のある日だけ
await role('authenticated'); await claims(u)
await one(`select shift_request_upsert($1,$2::date,$3,1080,1380,null,false,'{}')`, [A, D1, P1]) // P1だけD1に希望
r = (await one(`select shift_save_bulk($1,$2::jsonb,'[]'::jsonb,'request') j`, [A, JSON.stringify(cells)])).j
await role('postgres')
ok('request：希望のある1マスだけ入る・残りskip', r.done === 1 && r.skipped === 3, JSON.stringify(r))
const sh = await one(`select segments, by_request from shifts where store_id=$1 and person_id=$2 and business_date=$3`, [A, P1, D1])
ok('request：希望どおりの時間＋お願い印', sh?.segments?.[0]?.start === 1080 && sh?.by_request === true)

// 移る人のガード：P2 を 1/21 からBへ予約 → set で 1/21 は飛ばす
await role('authenticated'); await claims(u)
await one(`select part_transfer_reserve($1,$2,$3::date,'予約')`, [P2, B, D2])
await one(`select shift_save_bulk($1,$2::jsonb,'[]'::jsonb,'clear') j`, [A, JSON.stringify(cells)]) // 片付け
r = (await one(`select shift_save_bulk($1,$2::jsonb,$3::jsonb,'set') j`, [A, JSON.stringify(cells), JSON.stringify(blocks)])).j
await role('postgres')
ok('ガード：移る日(P2・1/21)は飛ばす', r.blocked === 1 && r.done === 3, JSON.stringify(r))
ok('ガード：飛ばした日は入っていない', !(await one(`select 1 from shifts where store_id=$1 and person_id=$2 and business_date=$3`, [A, P2, D2])))

// 公開後の印：published にして set → change_log に edit
await role('postgres')
await q(`update shift_periods set status='published' where store_id=$1 and start_on='2028-01-16'`, [A])
await role('authenticated'); await claims(u)
await one(`select shift_save_bulk($1,$2::jsonb,$3::jsonb,'set') j`, [A, JSON.stringify([{ person: P1, date: D1 }]), JSON.stringify(blocks)])
await role('postgres')
ok('公開後：変更ログ(edit)が残る', (await one(`select count(*)::int n from shift_change_log where store_id=$1 and action='edit' and person_id=$2 and business_date=$3`, [A, P1, D1])).n >= 1)

// 500超はエラー
await role('authenticated'); await claims(u)
const many = Array.from({ length: 501 }, () => ({ person: P1, date: D1 }))
let e = false; try { await one(`select shift_save_bulk($1,$2::jsonb,$3::jsonb,'set')`, [A, JSON.stringify(many), JSON.stringify(blocks)]) } catch { e = true }
ok('500マス超はエラー', e)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
