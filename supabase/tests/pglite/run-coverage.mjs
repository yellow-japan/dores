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
// A：ランチ11:00-14:00（660-840）・ディナー18:00-23:00
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,lunch_start,lunch_end,dinner_start,dinner_end) values ($1,$3,true,660,840,1080,1380),($2,$3,true,660,840,1080,1380)`, [A, B, Y])
await q(`insert into shift_need(store_id,tenant_id,dow_kind,slot,need_count) values ($1,$2,'weekday','lunch',2),($1,$2,'holiday','lunch',2),($1,$2,'weekday','dinner',2),($1,$2,'holiday','dinner',2)`, [A, Y])

const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [u])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, u])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])
// 人を4人（Aに3人・Bに1人）
const mkPart = async (code, name, store) => { const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,$2,$3,'active',current_date) returning id`, [Y, code, name])).id; await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store]); await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, p, store]); await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [Y, p]); return p }
const P1 = await mkPart('YA1', 'テスト一', A), P2 = await mkPart('YA2', 'テスト二', A), P3 = await mkPart('YA3', 'テスト三', A), PB = await mkPart('YB1', 'テストB子', B)
const D = '2028-01-20'
await role('authenticated'); await claims(u)
const save = async (store, person, blocks) => one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [store, D, person, JSON.stringify(blocks)])
const cov = async (store) => { const r = (await q(`select * from shift_day_coverage($1,$2::date,$2::date)`, [store, D])).rows[0]; return r }

// ケース1：A 11:00-12:30、B 12:30-14:00 → 最少1（たりない）
await save(A, P1, [{ start: 660, end: 750, store_id: A, work: 'store' }])
await save(A, P2, [{ start: 750, end: 840, store_id: A, work: 'store' }])
await role('postgres'); let c = await cov(A); await role('authenticated'); await claims(u)
ok('前半後半だけの2人は 最少1（隣り合うので同時は1）', c.built_lunch_min === 1 && c.built_lunch_max === 1, `min${c.built_lunch_min}/max${c.built_lunch_max}`)

// ケース2：A 11:00-14:00、B 11:00-14:00 → 最少2
await save(A, P1, [{ start: 660, end: 840, store_id: A, work: 'store' }])
await save(A, P2, [{ start: 660, end: 840, store_id: A, work: 'store' }])
await save(A, P3, [])
await role('postgres'); c = await cov(A); await role('authenticated'); await claims(u)
ok('通しの2人は 最少2（ちょうど）', c.built_lunch_min === 2, `min${c.built_lunch_min}`)

// ケース3：A 11:00-14:00、B 12:00-14:00 → 11時台は最少1
await save(A, P2, [{ start: 720, end: 840, store_id: A, work: 'store' }])
await role('postgres'); c = await cov(A); await role('authenticated'); await claims(u)
ok('12時開始が混じると 最少1', c.built_lunch_min === 1, `min${c.built_lunch_min}`)

// ケース：よそへヘルプに出る人は元店に数えない・来た店に数える
// P3（A所属）が B へヘルプ 11:00-14:00
await save(A, P3, [{ start: 660, end: 840, store_id: B, work: 'store' }])
await role('postgres'); const ca = await cov(A); const cb = await cov(B); await role('authenticated'); await claims(u)
ok('ヘルプで出た人はA（元店）に数えない', ca.built_lunch_min === 1, `A min${ca.built_lunch_min}`)
ok('ヘルプで来た人はB（来た店）に数える', cb.built_lunch_min >= 1 && cb.built_lunch_max >= 1, `B min${cb.built_lunch_min}`)

// 希望の最少も別に出る
await save(A, P1, [])
await save(A, P2, [])
await one(`select shift_request_upsert($1,$2::date,$3,660,750,null,false,'{}')`, [A, D, P1])
await one(`select shift_request_upsert($1,$2::date,$3,750,840,null,false,'{}')`, [A, D, P2])
await role('postgres'); c = await cov(A); await role('authenticated'); await claims(u)
ok('希望も同時最少（隣り合う2人は 最少1）', c.wish_lunch_min === 1 && c.wish_lunch_max === 1, `wish min${c.wish_lunch_min}/max${c.wish_lunch_max}`)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
