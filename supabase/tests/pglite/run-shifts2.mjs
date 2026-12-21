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
const tryThrow = async (fn) => { try { await fn(); return false } catch { return true } }

await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$2,true)`, [st, Y])
async function person(code, role_) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  if (role_ === 'MAS') await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, p])
  else await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,'store',$4,'2026-01-01')`, [Y, p, role_, st])
  await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, st])
  return { u, p }
}
const MAS = await person('本部A', 'MAS')
const B1 = await person('テストあ', 'PART')
const B2 = await person('テストい', 'PART')
const D = '2026-12-20', DL = '2026-12-31'
await role('authenticated'); await claims(MAS.u)
const pid = (await one(`select shift_period_ensure($1,$2::date) id`, [st, D])).id
await role('postgres'); await q(`update shift_periods set submit_deadline=$1, status='collecting' where id=$2`, [DL, pid])

// A: 提出の区切り
await role('authenticated'); await claims(B1.u)
await one(`select shift_request_upsert($1,$2::date,$3,600,1380,null,false,'{}'::uuid[])`, [st, D, B1.p])
await role('postgres'); ok('希望を入れると途中(draft)', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [pid, B1.p]))?.status === 'draft')
await role('authenticated'); await claims(B1.u); await one(`select shift_submit($1,$2::date)`, [st, D])
await role('postgres'); ok('提出すると submitted', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [pid, B1.p]))?.status === 'submitted')
await role('authenticated'); await claims(B1.u); await one(`select shift_request_upsert($1,$2::date,$3,630,1380,null,false,'{}'::uuid[])`, [st, '2026-12-21', B1.p])
await role('postgres'); ok('直すと途中に戻る', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [pid, B1.p]))?.status === 'draft')
await role('authenticated'); await claims(B2.u); await one(`select shift_submit_none($1,$2::date)`, [st, D])
await role('postgres'); ok('入れる日なしは none・希望は空', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [pid, B2.p]))?.status === 'none' && Number((await one(`select count(*) c from shift_requests where person_id=$1 and period_id=$2`, [B2.p, pid])).c) === 0)
await role('authenticated'); await claims(MAS.u)
const sub = (await q(`select * from shift_submission_status($1,$2)`, [st, pid])).rows
ok('店長の一覧に状態が出る', sub.find(r => r.person_id === B1.p)?.status === 'draft' && sub.find(r => r.person_id === B2.p)?.status === 'none')

// B: 時間ルール（会社ごと・含んでいればOK）
await claims(MAS.u); await one(`select set_shift_company_rule(true,'{600,630}'::int[],1380)`)
await claims(B1.u)
ok('10:00〜23:00 はOK', !(await tryThrow(() => one(`select shift_request_upsert($1,$2::date,$3,600,1380,null,false,'{}'::uuid[])`, [st, '2026-12-22', B1.p]))))
ok('10:30〜23:00 はOK', !(await tryThrow(() => one(`select shift_request_upsert($1,$2::date,$3,630,1380,null,false,'{}'::uuid[])`, [st, '2026-12-23', B1.p]))))
ok('9:30〜23:30（含む）はOK', !(await tryThrow(() => one(`select shift_request_upsert($1,$2::date,$3,570,1410,null,false,'{}'::uuid[])`, [st, '2026-12-24', B1.p]))))
ok('11:00始まりはNG（遅い）', await tryThrow(() => one(`select shift_request_upsert($1,$2::date,$3,660,1380,null,false,'{}'::uuid[])`, [st, '2026-12-25', B1.p])))
ok('22:00終わりはNG（早い）', await tryThrow(() => one(`select shift_request_upsert($1,$2::date,$3,600,1320,null,false,'{}'::uuid[])`, [st, '2026-12-26', B1.p])))
ok('本部以外は会社ルールを変えられない', await (async () => { await claims(B1.u); const t = await tryThrow(() => one(`select set_shift_company_rule(true,'{600}'::int[],1380)`)); await claims(MAS.u); await one(`select set_shift_company_rule(true,'{600,630}'::int[],1380)`); await claims(B1.u); return t; })())

// E: 必要人数の上書き
await claims(MAS.u)
await one(`select set_shift_need($1,'weekday','dinner',3)`, [st])
await one(`select set_shift_need_override($1,$2::date,'dinner',6,'団体予約')`, [st, D])
ok('上書きが優先される', Number((await one(`select shift_need_for($1,$2::date,'dinner') n`, [st, D])).n) === 6)

// F: 募集・応募
const wid = (await one(`select shift_want_create($1,$2::date,1140,1260,1,'19-21だけ') id`, [st, D])).id
await claims(B2.u); await one(`select shift_want_apply($1)`, [wid])
await role('postgres')
ok('応募で applicant が残る', Number((await one(`select count(*) c from shift_want_applicants where want_id=$1 and person_id=$2`, [wid, B2.p])).c) === 1)
ok('応募で希望(時間ルール例外)が入る', Number((await one(`select count(*) c from shift_requests where person_id=$1 and business_date=$2 and start_min=1140`, [B2.p, D])).c) === 1)

// D: 代わり候補・お願いの group と closed
await role('authenticated'); await claims(MAS.u)
const cands = (await q(`select * from shift_cover_candidates($1,$2::date,1080,1380)`, [st, D])).rows
ok('代わり候補が出る（希望者を含む）', cands.some(c => c.person_id === B2.p))
const g = (await one(`select shift_ask_send($1,$2::date,1080,1380,'お願い',$3::uuid[]) g`, [st, D, [B1.p, B2.p]])).g
ok('お願いに group_id がつく', typeof g === 'string')
await role('postgres')
const askB1 = (await one(`select id from shift_asks where group_id=$1 and person_id=$2`, [g, B1.p])).id
await role('authenticated'); await claims(B1.u); await one(`select shift_ask_reply($1,true)`, [askB1])
await claims(MAS.u); await one(`select shift_ask_close_siblings($1)`, [askB1])
await role('postgres')
ok('1人決まると他は closed', (await one(`select status from shift_asks where group_id=$1 and person_id=$2`, [g, B2.p]))?.status === 'closed')

// G: 公開前チェック（18歳未満の夜・お願いの印・社員休み希望の衝突）
const MINOR = await person('テストみ', 'PART')
await role('postgres'); await q(`insert into people_private(person_id,tenant_id,birth_date) values ($1,$2,$3::date)`, [MINOR.p, Y, (new Date(Date.now() - 17 * 365.25 * 864e5)).toISOString().slice(0, 10)])
await role('authenticated'); await claims(MAS.u)
await one(`select shift_save_day($1,$2::date,$3::jsonb)`, [st, D, JSON.stringify([
  { person_id: MINOR.p, name: 'テストみ', kind: 'part', work: 'store', segments: [{ start: 1080, end: 1380 }] }, // 18:00-23:00 → 22時以降
  { person_id: B1.p, name: 'テストあ', kind: 'part', work: 'store', segments: [{ start: 1020, end: 1140 }], by_request: true }, // お願いで短い
])])
const chk = (await q(`select * from shift_publish_check($1)`, [pid])).rows
ok('公開前チェック：18歳未満の夜', chk.some(r => r.kind === 'minor_night'))
ok('公開前チェック：高校生アラート（15〜18歳）', chk.some(r => r.kind === 'highschool'))
ok('公開前チェック：働きすぎは出さない', !chk.some(r => r.kind === 'overwork'))
ok('公開前チェック：お願いで短い', chk.some(r => r.kind === 'by_request'))
ok('公開前チェック：人数たりない(dinner 2<6)', chk.some(r => r.kind === 'understaffed' && /ディナー/.test(r.detail)))
ok('18歳未満の印（名前の横用）', (await q(`select * from shift_minors($1)`, [st])).rows.some(r => r.person_id === MINOR.p))

// 締切を変える（公開前だけ）
await claims(MAS.u)
await one(`select shift_period_set_deadline($1,'2026-12-31'::date)`, [pid])
await role('postgres'); ok('締切を変えられる', (await one(`select to_char(submit_deadline,'YYYY-MM-DD') d from shift_periods where id=$1`, [pid])).d === '2026-12-31')
await claims(MAS.u); await one(`select shift_publish($1)`, [pid])
let dlBlocked = false; try { await one(`select shift_period_set_deadline($1,'2026-12-28'::date)`, [pid]) } catch { dlBlocked = true }
ok('公開後は締切を変えられない', dlBlocked)

// use_shifts が必要人数・時間帯の保存で消えない（null＝今のまま）
await claims(MAS.u)
await one(`select set_shift_store_setting($1,660,840,1080,1380,20,5)`, [st]) // use を送らない
await role('postgres')
ok('時間帯の保存で use_shifts が消えない', (await one(`select use_shifts u from shift_store_setting where store_id=$1`, [st])).u === true)
await claims(MAS.u); await one(`select set_shift_store_setting($1,null,null,null,null,null,null,false,null)`, [st]) // オフにする
await role('postgres')
ok('スイッチを押したときだけ use_shifts が変わる', (await one(`select use_shifts u from shift_store_setting where store_id=$1`, [st])).u === false)
await claims(MAS.u); await one(`select set_shift_store_setting($1,null,null,null,null,null,null,true,null)`, [st])

// 名前の並び順（店ごと保存）
await one(`select set_shift_member_order($1,$2::uuid[])`, [st, [B2.p, B1.p]])
await role('postgres')
const ord = (await q(`select person_id, sort_order from shift_member_order where store_id=$1 order by sort_order`, [st])).rows
ok('並び順を保存できる（B2→B1）', ord.length === 2 && ord[0].person_id === B2.p && ord[1].person_id === B1.p)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
