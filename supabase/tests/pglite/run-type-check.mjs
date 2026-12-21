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
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const stA = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
const stB = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S002','テスト店B',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
// 採用部メンバー（is_recruiter）：recruit_members に入れる想定だが、MASでも採用できるので MAS を使う
const LEAA = await person('店長A', 'LEA', 'store', stA)
const LEAB = await person('店長B', 'LEA', 'store', stB)
await role('authenticated'); await claims(MAS.u)

// 列・表
ok('applications.type_main 列', Number((await one(`select count(*) c from information_schema.columns where table_name='applications' and column_name='type_main'`)).c) === 1)
ok('person_type_check 表', Number((await one(`select count(*) c from information_schema.tables where table_name='person_type_check'`)).c) === 1)
ok('機能 recruit_type_check 登録', Number((await one(`select count(*) c from features where key='recruit_type_check'`)).c) === 1)

// 応募セッションを作って、嘘の result を送っても サーバーの type_main は payload の result から入る（/api/apply が計算し直す前提）
await role('postgres')
const token = 'tok-test-123'
const th = (await one(`select encode(sha256(convert_to($1,'UTF8')),'hex') h`, [token])).h
await one(`insert into interview_sessions(tenant_id,token_hash,label,is_open,expires_at,created_by) values ($1,$2,'テスト',true, now()+interval '7 days', $3)`, [Y, th, MAS.p])
await role('authenticated'); await claims(null) // anon相当（submit は anon可）
const payload = { name: 'テスト花子', store_id: stA, answers: { type_check: { version: 'v1', picks: { Q1: 'sun' }, durationSec: 200, result: { counts: {}, main: ['sun'], sub: 'care', balance: false, speedFlag: false } } } }
await one(`select submit_application($1,$2::jsonb,null,null)`, [token, JSON.stringify(payload)])
await claims(MAS.u)
const app = await one(`select id, type_main, applicant_name from applications where tenant_id=$1 order by created_at desc limit 1`, [Y])
ok('type_main が main先頭(sun)で保存', app.type_main === 'sun', app.type_main)
await role('postgres')
ok('answers に type_check が残る', !!(await one(`select answers->'type_check' tc from application_private where application_id=$1`, [app.id]))?.tc)
await role('authenticated'); await claims(MAS.u)

// balance の場合 type_main='balance'
await role('authenticated'); await claims(null)
const p2 = { name: 'テスト太郎', store_id: stA, answers: { type_check: { result: { main: ['sun', 'care'], balance: true } } } }
await one(`select submit_application($1,$2::jsonb,null,null)`, [token, JSON.stringify(p2)])
await claims(MAS.u)
ok('balance→type_main=balance', (await one(`select type_main from applications where applicant_name='テスト太郎'`)).type_main === 'balance')

// 採用 → person_type_check ができる
const hired = await one(`select hire_applicant($1) pid`, [app.id])
ok('採用で person_type_check ができる', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [hired.pid])).c) === 1)
const ptc = await one(`select main, sub, balance from person_type_check where person_id=$1`, [hired.pid])
ok('引き継いだ main=sun・sub=care', ptc.main.join() === 'sun' && ptc.sub === 'care', JSON.stringify(ptc))

// RLS：その人(店A)の店長は見られる・店Bの店長は見られない・本人は見られない
await claims(LEAA.u)
ok('店Aの店長は見られる', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [hired.pid])).c) === 1)
await claims(LEAB.u)
ok('店Bの店長は見られない', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [hired.pid])).c) === 0)

// purge：不採用1年経過で application_private は消える・applications.type_main は残る
await role('authenticated'); await claims(null)
await one(`select submit_application($1,$2::jsonb,null,null)`, [token, JSON.stringify({ name: 'テスト次郎', store_id: stA, answers: { type_check: { result: { main: ['care'], balance: false } } } })])
await claims(MAS.u)
const app3 = await one(`select id from applications where applicant_name='テスト次郎'`)
await one(`select reject_application($1)`, [app3.id])
await role('postgres'); await one(`update applications set decided_at = now() - interval '2 years' where id=$1`, [app3.id])
await one(`select recruit_purge_expired()`)
await role('authenticated'); await claims(MAS.u)
ok('purge後 application_private は消える', Number((await one(`select count(*) c from application_private where application_id=$1`, [app3.id])).c) === 0)
ok('purge後 applications.type_main は残る', (await one(`select type_main from applications where id=$1`, [app3.id])).type_main === 'care')

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
