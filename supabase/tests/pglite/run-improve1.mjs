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
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$2,true)`, [st, Y])
async function person(code, mas) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  if (mas) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, p])
  else await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, p, st])
  await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, st])
  return { u, p }
}
const MAS = await person('本部A', true)
const B1 = await person('テストあ', false)
const D = '2026-12-20'
await role('authenticated'); await claims(MAS.u)
const pid = (await one(`select shift_period_ensure($1,$2::date) id`, [st, D])).id
await one(`select shift_save_day($1,$2::date,$3::jsonb)`, [st, D, JSON.stringify([{ person_id: B1.p, name: 'テストあ', kind: 'part', work: 'store', segments: [{ start: 600, end: 1380 }] }])])

// #1 公開通知
await one(`select shift_publish($1)`, [pid])
await role('postgres')
ok('公開で published_at が入る', !!(await one(`select published_at from shift_periods where id=$1`, [pid]))?.published_at)
const NOW = `(to_char(current_date,'YYYY-MM-DD')||' 20:30:00+09')::timestamptz` // 公開は「いま」なので今日で見る
const due = (await q(`select * from notifications_due(${NOW})`)).rows
ok('公開でアルバイトに shift_published', due.some(r => r.type === 'shift_published' && r.person_id === B1.p))
// 店 use_shifts オフなら出ない
await q(`update shift_store_setting set use_shifts=false where store_id=$1`, [st])
ok('店オフなら shift_published は出ない', !(await q(`select * from notifications_due(${NOW})`)).rows.some(r => r.type === 'shift_published'))
await q(`update shift_store_setting set use_shifts=true where store_id=$1`, [st])

// #7 出勤回数
await role('authenticated'); await claims(MAS.u)
const ac = (await q(`select * from shift_attendance_counts($1,'2026-12-01'::date)`, [st])).rows
ok('出勤回数：本人 planned=1', ac.find(r => r.person_id === B1.p)?.planned === 1, `planned=${ac.find(r => r.person_id === B1.p)?.planned}`)
ok('出勤回数：打刻なしで actual=0', ac.find(r => r.person_id === B1.p)?.actual === 0)
const bs = (await q(`select * from shift_attendance_by_store('2026-12-01'::date)`)).rows
ok('店ごとの平均：テスト店A が出る', bs.some(r => r.store_id === st && Number(r.avg_planned) === 1 && r.ppl === 1), `rows=${JSON.stringify(bs.map(r => [r.name, r.avg_planned, r.ppl]))}`)
// アルバイトは出勤回数を見られない
await claims(B1.u)
let denied = false; try { await one(`select * from shift_attendance_counts($1,'2026-12-01'::date)`, [st]) } catch { denied = true }
ok('アルバイトは出勤回数を見られない', denied)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
