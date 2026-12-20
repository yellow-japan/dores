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
const d10 = (x) => new Date(x).toISOString().slice(0, 10)
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const stA = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
const stB = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S002','テスト店B',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid, kind = 'part_time', store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,current_date)`, [Y, p, kind])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, p, store])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEAA = await person('店長A', 'LEA', 'store', stA, 'employee', stA)
const BITE = await person('バイト花子', null, null, null, 'part_time', stA) // 店A所属アルバイト
const BITEB = await person('バイトB', null, null, null, 'part_time', stB) // 店B所属（ヘルプ候補）
const LEAB = await person('店長B', 'LEA', 'store', stB, 'employee', stB)
await role('authenticated'); await claims(MAS.u)
// 店Aの設定・必要人数
await one(`select set_shift_store_setting($1,660,840,1080,1380,20,5,true,false)`, [stA])
await one(`select set_shift_need($1,'weekday','lunch',3)`, [stA])
await one(`select set_shift_need($1,'weekday','dinner',3)`, [stA])

// --- 期間・締切（1/5→1〜15・締切前年12/20）---
await claims(BITE.u)
const pid = (await one(`select shift_period_ensure($1,'2026-01-05') id`, [stA])).id
const per = await one(`select start_on, end_on, submit_deadline from shift_periods where id=$1`, [pid])
ok('半月1〜15・締切2025-12-20', d10(per.start_on)==='2026-01-01' && d10(per.end_on)==='2026-01-15' && d10(per.submit_deadline)==='2025-12-20', JSON.stringify(per))

// --- 希望：本人が入れる日だけ。締切前はOK（締切は過去だが…1/5のperiod締切は2025-12-20で過去→締切後扱い）---
// 締切を未来にずらして本人提出テスト
await role('postgres'); await one(`update shift_periods set submit_deadline='2100-01-01' where id=$1`, [pid]); await role('authenticated'); await claims(BITE.u)
await one(`select shift_request_upsert($1,'2026-01-05',$2,1020,1320,'夕方入れます',false,'{}') `, [stA, BITE.p]) // 17-22
ok('本人が希望を入れられる（締切前）', Number((await one(`select count(*) c from shift_requests where person_id=$1`, [BITE.p])).c) === 1)
// 締切後は本人不可
await role('postgres'); await one(`update shift_periods set submit_deadline='2000-01-01' where id=$1`, [pid]); await role('authenticated'); await claims(BITE.u)
let afterDenied = false; try { await one(`select shift_request_upsert($1,'2026-01-06',$2,600,840,'',false,'{}')`, [stA, BITE.p]) } catch { afterDenied = true }
ok('締切後は本人が出せない', afterDenied)
// 店長は締切後でも直せる
await claims(LEAA.u)
let mgrOk = false; try { await one(`select shift_request_upsert($1,'2026-01-06',$2,600,840,'',false,'{}')`, [stA, BITE.p]); mgrOk = true } catch (e) { console.log(e.message) }
ok('店長は締切後でも希望を直せる', mgrOk)

// --- 社員の休み希望：半月1日まで（入れかわる）---
await role('postgres'); await one(`update shift_periods set submit_deadline='2100-01-01' where id=$1`, [pid]); await role('authenticated'); await claims(LEAA.u)
await one(`select shift_day_off_set($1,'2026-01-10')`, [stA])
await one(`select shift_day_off_set($1,'2026-01-12')`, [stA]) // 入れかわる
ok('休み希望は半月1日（最後の1件）', Number((await one(`select count(*) c from shift_day_off where person_id=$1 and period_id=$2`, [LEAA.p, pid])).c) === 1 && d10((await one(`select business_date from shift_day_off where person_id=$1`,[LEAA.p])).business_date)==='2026-01-12')

// --- ヘルプ可能：店Bを選んだ希望が、店Bの候補に出る ---
await claims(BITE.u)
await one(`select shift_request_upsert($1,'2026-01-07',$2,1020,1320,'',true,$3)`, [stA, BITE.p, `{${stB}}`]) // help_ok, help_stores=[B]
await claims(LEAB.u)
const cands = (await q(`select * from shift_help_candidates($1,'2026-01-07')`, [stB])).rows
ok('店Bの店長に、店Aの花子がヘルプ候補で出る', cands.some(c => c.person_id === BITE.p && c.from_store === stA), JSON.stringify(cands))

// --- 出勤のお願い → 返事 ---
await claims(LEAA.u)
await one(`select shift_ask_send($1,'2026-01-08',1020,1320,'入れますか？',$2)`, [stA, `{${BITE.p}}`])
const askId = (await one(`select id from shift_asks where person_id=$1`, [BITE.p])).id
await claims(BITE.u)
await one(`select shift_ask_reply($1,true)`, [askId])
ok('出勤のお願いに「出られる」で返事', (await one(`select status from shift_asks where id=$1`, [askId])).status === 'yes')

// --- シフト保存→公開→labor_plan 生成 ---
await claims(LEAA.u)
const rows = JSON.stringify([{ person_id: BITE.p, name: 'バイト花子', kind: 'part', work: 'store', segments: [{ start: 1020, end: 1320 }] }])
await one(`select shift_save_day($1,'2026-01-07',$2::jsonb)`, [stA, rows])
ok('shifts ができる', Number((await one(`select count(*) c from shifts where store_id=$1 and business_date='2026-01-07'`, [stA])).c) === 1)
ok('labor_plan 予定が生成（lines あり）', Number(jsonLen((await one(`select lines from labor_plan where store_id=$1 and business_date='2026-01-07'`, [stA])).lines)) === 1)
await one(`select shift_publish($1)`, [pid])
ok('公開済みになる', (await one(`select status from shift_periods where id=$1`, [pid])).status === 'published')
// アルバイトは公開済みの shifts を見られる
await claims(BITE.u)
ok('アルバイトは公開シフトを見られる', Number((await one(`select count(*) c from shifts where store_id=$1 and business_date='2026-01-07'`, [stA])).c) === 1)
// 店Bの店長は店Aの shifts を見られない（公開でも別店・非管理）
await claims(LEAB.u)
ok('他店の店長は店Aのシフトを見られない(RLS)', Number((await one(`select count(*) c from shifts where store_id=$1`, [stA])).c) === 0)

// shift_day_counts：1/7 に花子のディナー希望(17-22)が1件→dinner>=1・need_dinner=3
await claims(BITE.u)
const dc = (await q(`select * from shift_day_counts($1,'2026-01-01','2026-01-15')`, [stA])).rows.find(r => d10(r.business_date) === '2026-01-07')
ok('shift_day_counts：1/7 dinner>=1・need=3', dc && Number(dc.dinner) >= 1 && Number(dc.need_dinner) === 3, JSON.stringify(dc))

function jsonLen(j) { try { return Array.isArray(j) ? j.length : JSON.parse(j).length } catch { return -1 } }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
