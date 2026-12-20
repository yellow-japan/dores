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

async function person(code, role_, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [Y, p, role_, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store])
  return { u, p }
}
const MAS = await person('本部A', 'MAS', 'all', null, st)
const BAITO = await person('バイトA', 'PART', 'store', st, st) // アルバイト（店所属）
// この店はシフト機能オン（店ごとゲート）
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,use_timecard) values ($1,$2,true,false)`, [st, Y])

const D = '2026-12-18' // 後半（16〜31）。p_now をこの日の18:30 JSTにする
// 期間を作る（MASで）。shift_period_ensure は can_see_sales でOK。
await role('authenticated'); await claims(MAS.u)
const pid = (await one(`select shift_period_ensure($1,$2::date) id`, [st, D])).id
// 締切を「あした」に、status=collecting にして、締切リマインドの対象にする
await role('postgres')
await q(`update shift_periods set submit_deadline=($1::date + 1), status='collecting' where id=$2`, [D, pid])

const NOW = `${D} 18:30:00+09` // JST 18時台＝shift_deadline の既定時刻
const due = async () => (await q(`select * from notifications_due($1::timestamptz)`, [NOW])).rows

let rows = await due()
ok('締切前：アルバイトに shift_deadline', rows.some(r => r.type === 'shift_deadline' && r.person_id === BAITO.p))
ok('shift_deadline の飛び先は /shift', rows.some(r => r.type === 'shift_deadline' && r.url === '/shift'))

// 希望を出すと、その人はリマインドの対象から外れる
//  （shift_request_upsert/shift_submit は実時間で締切判定するため、通知テストでは下書き/提出を直接入れて通知の挙動だけを見る）
await q(`insert into shift_requests (tenant_id, period_id, store_id, person_id, business_date, start_min, end_min) values ($1,$2,$3,$4,$5::date,1080,1380) on conflict (person_id,business_date) do nothing`, [Y, pid, st, BAITO.p, D])
await q(`insert into shift_submissions (period_id, person_id, store_id, tenant_id, status) values ($1,$2,$3,$4,'draft') on conflict (period_id,person_id) do update set status='draft'`, [pid, BAITO.p, st, Y])
rows = await due()
ok('希望を入れただけ(途中)はまだ届く', rows.some(r => r.type === 'shift_deadline' && r.person_id === BAITO.p))
await q(`update shift_submissions set status='submitted', submitted_at=now() where period_id=$1 and person_id=$2`, [pid, BAITO.p])
rows = await due()
ok('提出後：shift_deadline が止まる', !rows.some(r => r.type === 'shift_deadline' && r.person_id === BAITO.p))

// 公開して、店長がその人の日を直すと shift_changed
await q(`update shift_periods set status='published' where id=$1`, [pid])
await role('authenticated'); await claims(MAS.u)
await one(`select shift_save_day($1,$2::date,$3::jsonb)`, [st, '2026-12-20',
  JSON.stringify([{ person_id: BAITO.p, name: 'テストバイト', kind: 'part', work: 'store', segments: [{ start: 1080, end: 1380 }] }])])
ok('変更ログに person_id が残る', Number((await one(`select count(*) c from shift_change_log where person_id=$1 and action='edit'`, [BAITO.p])).c) >= 1)
await role('postgres'); rows = await due()
ok('公開後の変更：アルバイトに shift_changed', rows.some(r => r.type === 'shift_changed' && r.person_id === BAITO.p))

// shift_changed をオフにすると出ない
await q(`update notification_settings set enabled=false where tenant_id=$1 and type='shift_changed'`, [Y])
rows = await due()
ok('本部がオフにすると shift_changed は出ない', !rows.some(r => r.type === 'shift_changed'))
await q(`update notification_settings set enabled=true where tenant_id=$1 and type='shift_changed'`, [Y])

// アルバイトには日報系（daily_missing）は出ない（従来どおり）
rows = await due()
ok('アルバイトに daily_missing は出ない', !rows.some(r => r.type === 'daily_missing' && r.person_id === BAITO.p))

// 出勤のお願い（shift_ask）：本人に届く（アルバイトにも）
await role('authenticated'); await claims(MAS.u)
await one(`select shift_ask_send($1,$2::date,$3,$4,$5,$6::uuid[])`, [st, '2026-12-22', 1080, 1380, 'お願いします', [BAITO.p]])
await role('postgres'); rows = await due()
ok('出勤のお願い：アルバイトに shift_ask', rows.some(r => r.type === 'shift_ask' && r.person_id === BAITO.p))

// 店ごとゲート：use_shifts をオフにすると shift_* は出なくなる
await q(`update shift_store_setting set use_shifts=false where store_id=$1`, [st])
rows = await due()
ok('店の use_shifts オフ：shift_ask が止まる', !rows.some(r => r.type === 'shift_ask'))
ok('店の use_shifts オフ：shift_changed も止まる', !rows.some(r => r.type === 'shift_changed'))
await q(`update shift_store_setting set use_shifts=true where store_id=$1`, [st])

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
