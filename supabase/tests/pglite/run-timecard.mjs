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
// store_labor_daily に (store,date) のユニークがあること前提（recompute の on conflict 用）
async function person(code, role_, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [Y, p, role_, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store])
  return { u, p }
}
const MAS = await person('本部A', 'MAS', 'all', null, st)
const LEA = await person('店長A', 'LEA', 'store', st, st)
const BAITO = await person('バイトA', 'PART', 'store', st, st)
const D = '2026-12-20'

// 端末を登録（本部）
await role('authenticated'); await claims(MAS.u)
const token = (await one(`select register_timecard_device($1,'テストiPad') t`, [st])).t
ok('端末の鍵が発行される', typeof token === 'string' && token.length >= 40)
// 仮番号を出す→本人が変える
await one(`select set_temp_timecard_pin($1,'1234')`, [BAITO.p])
await role('postgres'); ok('仮番号は must_change=true', (await one(`select must_change m from timecard_pins where person_id=$1`, [BAITO.p])).m === true)
await role('authenticated'); await claims(BAITO.u)
await one(`select set_my_timecard_pin('4321')`)
await role('postgres'); ok('本人が変えると must_change=false', (await one(`select must_change m from timecard_pins where person_id=$1`, [BAITO.p])).m === false)
await role('authenticated'); await claims(BAITO.u)

// iPad：鍵で今日の人が取れる
await role('anon'); await claims(null)
const roster = (await q(`select * from timecard_roster($1)`, [token])).rows
ok('端末の鍵で名簿が取れる', roster.some(r => r.person_id === BAITO.p))
// 打刻（鍵＋本人＋暗証番号）
const r1 = await one(`select timecard_punch($1,$2,'4321','in') j`, [token, BAITO.p])
ok('正しい暗証番号で打刻できる', r1.j.ok === true && r1.j.name === 'バイトA')
// 暗証番号ちがい
let bad = false; try { const w = await one(`select timecard_punch($1,$2,'0000','out') j`, [token, BAITO.p]); bad = w.j.ok === false } catch { bad = true }
ok('暗証番号ちがいは打刻できない', bad)
// 端末を取り消すと打刻できない
await role('authenticated'); await claims(MAS.u)
const devId = (await one(`select id from timecard_devices where store_id=$1`, [st])).id
await one(`select revoke_timecard_device($1)`, [devId])
await role('anon'); await claims(null)
let revd = false; try { await one(`select timecard_punch($1,$2,'4321','out') j`, [token, BAITO.p]) } catch { revd = true }
ok('取り消した端末では打刻できない', revd)

// 実働・夜間の計算（打刻を時刻つきで入れて recompute）
await role('postgres')
await q(`delete from timecard_punches where person_id=$1`, [BAITO.p])
const punch = (kind, t) => q(`insert into timecard_punches(tenant_id,store_id,person_id,business_date,kind,punched_at,source) values ($1,$2,$3,$4,$5,$6::timestamptz,'device')`, [Y, st, BAITO.p, D, kind, `${D} ${t}:00+09`])
await punch('in', '18:00'); await punch('break_in', '20:00'); await punch('break_out', '20:30'); await punch('out', '23:30')
await one(`select timecard_recompute_day($1,$2::date,$3)`, [BAITO.p, D, st])
const day = await one(`select work_min, night_min, break_min from timecard_days where person_id=$1 and business_date=$2 and store_id=$3`, [BAITO.p, D, st])
ok('実働=300分（5.5h−休憩30分）', Number(day.work_min) === 300, `work_min=${day?.work_min}`)
ok('休憩=30分', Number(day.break_min) === 30, `break_min=${day?.break_min}`)
ok('夜間=90分（22:00〜23:30）', Number(day.night_min) === 90, `night_min=${day?.night_min}`)
const act = await one(`select actual_hours a from store_labor_daily where store_id=$1 and business_date=$2`, [st, D])
ok('store_labor_daily.actual_hours=5.0', Number(act?.a) === 5, `actual=${act?.a}`)

// 店長が直す（記録が残る）
await role('authenticated'); await claims(LEA.u)
await one(`select timecard_fix_day($1,$2::date,$3,$4::timestamptz,$5::timestamptz,$6,'打ち忘れ')`, [BAITO.p, D, st, `${D} 18:00:00+09`, `${D} 22:00:00+09`, 0])
const fixed = await one(`select work_min from timecard_days where person_id=$1 and business_date=$2 and store_id=$3`, [BAITO.p, D, st])
ok('直したら実働=240分（18:00〜22:00・休憩0）', Number(fixed.work_min) === 240, `work_min=${fixed?.work_min}`)
ok('直した記録が残る', Number((await one(`select count(*) c from timecard_fix_log where person_id=$1`, [BAITO.p])).c) >= 1)

// 締め：本部は直せる・店長は直せない
await claims(MAS.u); await one(`select timecard_close_month($1,$2::date,true)`, [st, D])
await claims(LEA.u)
let closedBlock = false; try { await one(`select timecard_fix_day($1,$2::date,$3,$4::timestamptz,$5::timestamptz,$6,'再修正')`, [BAITO.p, D, st, `${D} 18:00:00+09`, `${D} 21:00:00+09`, 0]) } catch { closedBlock = true }
ok('締めた月は店長は直せない', closedBlock)
await claims(MAS.u)
let masOk = true; try { await one(`select timecard_fix_day($1,$2::date,$3,$4::timestamptz,$5::timestamptz,$6,'本部修正')`, [BAITO.p, D, st, `${D} 18:00:00+09`, `${D} 21:00:00+09`, 0]) } catch { masOk = false }
ok('締めた月でも本部は直せる', masOk)

// 書き出し
const exp = (await q(`select * from timecard_export($1,$2::date,$3::date)`, [st, D, D])).rows
ok('書き出しに1行出る（番号・実働つき）', exp.length === 1 && exp[0].employee_code === 'バイトA' && Number(exp[0].work_min) === 180, `rows=${exp.length}`)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
