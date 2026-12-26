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

// 架空の会社・店・人
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const store = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,operation_type) values ($1,'S001','テスト店A',$2,$3,'direct') returning id`, [Y, brand, comp])).id
const P = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,'Y90001','テスト太郎','active',current_date) returning id`, [Y])).id
await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, P, store])
const H = 'hash-test-1', H2 = 'hash-test-2'
await q(`insert into registration_invites(tenant_id,person_id,token_hash,status,expires_at) values ($1,$2,$3,'active',now()+interval '14 days')`, [Y, P, H])
const inv = async (h) => one(`select status, last_step, last_error from registration_invites where token_hash=$1`, [h])

// ログイン前（anon）でも進み具合を書ける
await role('anon')
await q(`select registration_progress($1,'opened')`, [H]); ok('anon：リンクを開いた を記録', (await (async () => { await role('postgres'); const r = await inv(H); await role('anon'); return r })()).last_step === 'opened')
await q(`select registration_progress($1,'code_sent')`, [H])
await q(`select registration_progress($1,'hack')`, [H]) // 決まった段階以外は無視
await role('postgres'); ok('決まった段階以外は無視（code_sent のまま）', (await inv(H)).last_step === 'code_sent')
await role('anon'); await q(`select registration_progress($1,'failed','このメールアドレスは会社内ですでに使われています')`, [H])
await role('postgres'); let r = await inv(H); ok('failed：エラーの種類を残す', r.last_step === 'failed' && r.last_error.includes('使われて'), r.last_error)

// 完了すると done になる
const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'taro@example.test')`, [u])
await role('authenticated'); await claims(u)
const done = await one(`select complete_registration($1,'09000000000','2000-01-01','テスト 太郎','テスト タロウ') r`, [H])
await role('postgres'); r = await inv(H)
ok('完了：used・done・エラーは消える', done.r === 'ok' && r.status === 'used' && r.last_step === 'done' && r.last_error === null, JSON.stringify(r))
// 使い終わったリンクには書けない
await role('anon'); await q(`select registration_progress($1,'opened')`, [H])
await role('postgres'); ok('使用済みのリンクは書きかえない', (await inv(H)).last_step === 'done')

// 同じメールを別の人で使うと、会社内で使われていますのエラー（文で見分けられる）
const P2 = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,'Y90002','テスト花子','active',current_date) returning id`, [Y])).id
await q(`insert into registration_invites(tenant_id,person_id,token_hash,status,expires_at) values ($1,$2,$3,'active',now()+interval '14 days')`, [Y, P2, H2])
await role('authenticated'); await claims(u)
let msg = ''; try { await one(`select complete_registration($1,'','2000-01-01','テスト 花子','テスト ハナコ')`, [H2]) } catch (e) { msg = e.message }
ok('別の人で同じメール → 「会社内ですでに使われています」', msg.includes('会社内ですでに使われています'), msg)
await claims('00000000-0000-0000-0000-000000000000'); msg = ''
try { await one(`select complete_registration($1,'','2000-01-01','a','b')`, [H2]) } catch (e) { msg = e.message }
ok('メールが取れない → 「メールが取得できません」（使われています とは別の文）', msg.includes('メールが取得できません') && !msg.includes('使われて'), msg)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
