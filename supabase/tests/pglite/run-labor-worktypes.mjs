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
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'A','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEA = await person('店長A', 'LEA', 'store', st); await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, LEA.p, st])
await role('authenticated'); await claims(MAS.u)
const compute = async (store, date, lines) => (await one(`select labor_compute($1,$2,$3) r`, [store, date, JSON.stringify(lines)])).r
await one(`select set_labor_wage($1,'2000-01-01',1000,1000)`, [st]) // 平日も土日も時給1000で分かりやすく
const D = '2026-12-18'

// --- 列と既定 ---
ok('rk_work_words 列あり', Number((await one(`select count(*) c from information_schema.columns where table_name='labor_store_setting' and column_name='rk_work_words'`)).c) === 1)
await one(`select set_labor_store_setting($1,1000,1000,1.25,null,null,1.0,1.0,6,60,600,1380,26)`, [st]) // 行を作る（既定の種類語/外す語が入る）
const setr = await one(`select rk_work_words, rk_exclude_words from labor_store_setting where store_id=$1`, [st])
ok('種類語の既定に MTG/面接/会議', setr.rk_work_words.meeting.includes('MTG') && setr.rk_work_words.recruit.includes('面接') && setr.rk_work_words.conference.includes('会議'), JSON.stringify(setr.rk_work_words))
ok('外す語の既定は 本部/研修（MTG・面接は無い）', setr.rk_exclude_words.join(',') === '本部,研修', setr.rk_exclude_words.join(','))

// --- 計算：店舗勤務だけ人時売上の時間 ---
const A = [{ gid: 'p', name: 'テストA', kind: 'part', start: 600, end: 900, work: 'store' }, { gid: 'p', name: 'テストA', kind: 'part', start: 900, end: 960, work: 'meeting' }]
const ca = await compute(st, D, A)
ok('A：全6h・店舗5h・MTG1h', Number(ca.total_hours) === 6 && Number(ca.store_hours) === 5 && Number(ca.other_hours.meeting) === 1, JSON.stringify({ t: ca.total_hours, s: ca.store_hours, o: ca.other_hours }))
ok('A：人件費は6h分=¥6000', Number(ca.labor_cost) === 6000 && Number(ca.part_cost) === 6000, JSON.stringify({ c: ca.labor_cost }))
const B = [{ gid: 'q', name: 'テストB', kind: 'part', start: 600, end: 1140, work: 'store' }, { gid: 'q', name: 'テストB', kind: 'part', start: 1140, end: 1200, work: 'recruit' }]
const cb = await compute(st, D, B)
ok('B：全9h・店舗8h(休憩は店舗から)・採用1h', Number(cb.total_hours) === 9 && Number(cb.store_hours) === 8 && Number(cb.other_hours.recruit) === 1, JSON.stringify({ t: cb.total_hours, s: cb.store_hours, o: cb.other_hours }))
ok('B：人件費9h=¥9000', Number(cb.labor_cost) === 9000, JSON.stringify({ c: cb.labor_cost }))
// 旧データ（work なし）＝全部店舗勤務
const old = [{ gid: 'o', name: 'テストO', kind: 'part', start: 600, end: 900 }]
const co = await compute(st, D, old)
ok('旧データ(workなし)は store=total=5h', Number(co.store_hours) === 5 && Number(co.total_hours) === 5, JSON.stringify({ s: co.store_hours, t: co.total_hours }))

// --- 保存：人時売上の時間(store_hours)が labor_plan.total_hours と store_labor_daily.labor_hours に入る ---
await one(`select save_labor_plan($1,$2,$3,'manual','[]','target',null)`, [st, D, JSON.stringify(A)])
ok('labor_plan.total_hours=店舗5h', Number((await one(`select total_hours from labor_plan where store_id=$1 and business_date=$2`, [st, D])).total_hours) === 5)
ok('store_labor_daily.labor_hours=店舗5h', Number((await one(`select labor_hours from store_labor_daily where store_id=$1 and business_date=$2`, [st, D])).labor_hours) === 5)

// --- 権限：種類語は本部だけ ---
await one(`select set_labor_work_words($1,$2::jsonb)`, [st, JSON.stringify({ meeting: ['MTG', '朝礼'], recruit: ['面接'], conference: ['会議'] })])
ok('本部は種類語を設定できる', (await one(`select rk_work_words from labor_store_setting where store_id=$1`, [st])).rk_work_words.meeting.includes('朝礼'))
await claims(LEA.u)
let denied = false; try { await one(`select set_labor_work_words($1,$2::jsonb)`, [st, JSON.stringify({ meeting: ['x'] })]) } catch { denied = true }
ok('店長は種類語を変えられない', denied)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
