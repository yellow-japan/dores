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
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [Y, p, role_, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store])
  return { u, p }
}
const MAS = await person('本部A', 'MAS', 'all', null, st) // 代表想定（本部・店所属）
const LEA = await person('店長', 'LEA', 'store', st, st)
await role('postgres')
await one(`insert into daily_report_settings(tenant_id, started_on) values ($1,'2026-01-01') on conflict (tenant_id) do update set started_on='2026-01-01'`, [Y])
await role('authenticated'); await claims(MAS.u)
const D = '2026-12-10'

// 書かない設定の前：MASは not_submitted に出る・notifications_due の daily_missing 対象
await role('postgres')
await one(`insert into notification_settings(tenant_id,type,enabled,hour) values ($1,'daily_missing',true,20) on conflict (tenant_id,type) do update set enabled=true, hour=20`, [Y])
const nd = async () => (await q(`select * from notifications_due(($1||' 20:30:00+09')::timestamptz)`, [D])).rows.filter(r => r.type === 'daily_missing')
let miss = await nd()
ok('設定前：本部Aに書き忘れ通知', miss.some(r => r.person_id === MAS.p))
await role('authenticated'); await claims(MAS.u)
ok('設定前：まだの一覧に本部A', (await q(`select * from daily_report_not_submitted($1)`, [D])).rows.some(r => r.person_id === MAS.p))

// 「日報を書かない」ON（本部だけ）
await one(`select set_daily_report_exempt($1,true)`, [MAS.p])
ok('people.daily_report_exempt=true', (await one(`select daily_report_exempt e from people where id=$1`, [MAS.p])).e === true)
ok('変更が people_admin_log に残る', Number((await one(`select count(*) c from people_admin_log where person_id=$1 and field='daily_report_exempt'`, [MAS.p])).c) === 1)

// ON後：通知に出ない・まだの一覧に出ない・提出率の分母0
await role('postgres'); miss = await nd(); await role('authenticated'); await claims(MAS.u)
ok('ON後：書き忘れ通知に出ない', !miss.some(r => r.person_id === MAS.p))
ok('ON後：まだの一覧に出ない', !(await q(`select * from daily_report_not_submitted($1)`, [D])).rows.some(r => r.person_id === MAS.p))
ok('ON後：提出率(本人)の分母0', Number((await one(`select should_days from daily_report_rates($1,'2026-12-01','2026-12-15')`, [MAS.p])).should_days) === 0)
ok('ON後：提出率(範囲)一覧に本部Aが出ない', !(await q(`select * from daily_report_rates_scope('2026-12-01','2026-12-15')`)).rows.some(r => r.person_id === MAS.p))
// 店長は出る（分母に入る）
ok('店長は提出率一覧に出る', (await q(`select * from daily_report_rates_scope('2026-12-01','2026-12-15')`)).rows.some(r => r.person_id === LEA.p))
// 書ける（is_report_writer は true のまま）
ok('exemptでも書き手（is_report_writer=true）', (await one(`select is_report_writer($1) w`, [MAS.p])).w === true)

// 店長はスイッチを変えられない
await claims(LEA.u)
let denied = false; try { await one(`select set_daily_report_exempt($1,true)`, [LEA.p]) } catch { denied = true }
ok('本部以外は設定を変えられない', denied)
// オフに戻すとまた対象
await claims(MAS.u); await one(`select set_daily_report_exempt($1,false)`, [MAS.p])
ok('オフに戻すとまた分母に入る', Number((await one(`select should_days from daily_report_rates($1,'2026-12-01','2026-12-15')`, [MAS.p])).should_days) > 0)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
