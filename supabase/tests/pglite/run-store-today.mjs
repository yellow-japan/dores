// 店舗ページ「今日」（store_today_summary）の回帰。人・店はすべて架空。日付は1年以上先。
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
const q = (s, a = []) => db.query(s, a); const one = async (s, a = []) => (await q(s, a)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub, aal: 'aal1', role: 'authenticated' })])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (fn) => { try { await fn(); return false } catch { return true } }
const as = async (who) => { await role('authenticated'); await claims(who.u) }
const pg = async () => { await role('postgres'); await claims(null) }

const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'st-x','会社X','active')`, [X])
async function org(t, tag) {
  const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,$2,'own') returning id`, [t, 'C' + tag])).id
  const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [t])).id
  const area = (await one(`insert into areas(tenant_id,name) values ($1,'A') returning id`, [t])).id
  const mk = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [t, code, name, brand, comp, area])).id
  return { comp, a: await mk(tag + '01', 'テスト店A'), b: await mk(tag + '02', 'テスト店B') }
}
const OY = await org(Y, 'Y'), OX = await org(X, 'X')
async function person(t, code, roleName, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [t, code, u])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  // 日報を書く人＝雇用区分が社員（提出率と同じ数え方。daily-rate-95）
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, p, roleName === 'PART' ? 'part_time' : 'employee'])
  return { u, p }
}
const LEA = await person(Y, 'テスト店長', 'LEA', 'store', OY.a, OY.a)
const MEM = await person(Y, 'テスト社員', 'MEM', 'store', OY.a, OY.a)
const PART = await person(Y, 'テスト太郎', 'PART', 'store', OY.a, OY.a)
const HELPB = await person(Y, 'テストたろう', 'PART', 'store', OY.b, OY.b)
const XMAS = await person(X, 'ほかの本部', 'MAS', 'all', null, null)

const D = '2028-05-10'   // 水曜（平日）
// 日報の「昨日まだの人」は今日までしか数えないので、テストの「今日」を D にする（daily-rate-95）
await db.exec(`create or replace function dr_jst_today() returns date language sql stable as $$ select '2028-05-10'::date $$;`)
const Dy = '2028-05-09'
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,use_timecard,lunch_start,lunch_end,dinner_start,dinner_end) values ($1,$2,true,false,660,840,1080,1380)`, [OY.a, Y])
await q(`insert into shift_need(store_id,tenant_id,dow_kind,slot,need_count) values ($1,$2,'weekday','lunch',1),($1,$2,'weekday','dinner',3),($1,$2,'holiday','lunch',1),($1,$2,'holiday','dinner',3)`, [OY.a, Y])
await q(`insert into store_budget_daily(tenant_id,store_id,business_date,amount) values ($1,$2,$3,320000),($1,$2,$4,300000)`, [Y, OY.a, D, Dy])
await q(`insert into store_target_daily(tenant_id,store_id,business_date,amount) values ($1,$2,$3,350000),($1,$2,$4,330000)`, [Y, OY.a, D, Dy])
await q(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales) values ($1,$2,$3,$4,279000)`, [Y, OY.comp, OY.a, Dy])
const per = (await one(`insert into shift_periods(tenant_id,store_id,start_on,end_on,submit_deadline,status) values ($1,$2,'2028-05-01','2028-05-15','2028-04-20','building') returning id`, [Y, OY.a])).id
const shift = (p, name, segs) => q(`insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work,kind,period_id) values ($1,$2,$3,$4,$5,$6::jsonb,'store','part',$7)`, [Y, OY.a, D, p, name, JSON.stringify(segs), per])
await shift(PART.p, 'テスト太郎', [{ start: 11 * 60, end: 23 * 60 }])
await shift(MEM.p, 'テスト社員', [{ start: 18 * 60, end: 20 * 60 }])          // 20時からはいない
await shift(HELPB.p, 'テストたろう', [{ start: 18 * 60, end: 23 * 60 }])      // 店Bの人がヘルプ
await q(`insert into tasks(tenant_id,kind,title,status,store_id,due_on) values ($1,'store','テストの発注の確認','todo',$2,$3),($1,'store','テストのシフト公開','todo',$2,$4)`, [Y, OY.a, Dy, D])

const sum = async (who, date = D) => { await as(who); const r = (await one(`select store_today_summary($1,$2::date) j`, [OY.a, date])).j; await pg(); return r }

// ---------- 見られる人 ----------
let s = await sum(PART)
ok('アルバイトに売上は返らない', !s.sales && s.can_sales === false)
ok('アルバイトに、まだ公開していないシフトは返らない', !s.shift)
ok('アルバイトに店長向けのやることは返らない', s.todo.length === 0)
await q(`update shift_periods set status='published' where id=$1`, [per])
s = await sum(PART)
ok('公開ずみなら、アルバイトにも自店のシフトが返る', s.shift && s.shift.people.length === 3)
s = await sum(MEM)
ok('社員には売上が返る（今日の予算・目標・昨日の実績）', s.sales.today_budget === 320000 && s.sales.today_target === 350000 && s.sales.y_sales === 279000 && s.sales.y_budget === 300000)
ok('社員にはタスクが返る（期限切れ→今日まで の順）', s.todo.length === 2 && s.todo[0].kind === 'overdue' && s.todo[1].kind === 'today')
ok('社員には店長向けの行（日報・打刻・ライブラリー）は返らない', !s.todo.some(t => ['report', 'check', 'library'].includes(t.kind)))
await as(XMAS)
ok('ほかの会社の店は見られない', await throws(() => one(`select store_today_summary($1,$2::date)`, [OY.a, D])))
await pg()

// ---------- 足りない時間 ----------
s = await sum(LEA)
const h = Object.fromEntries(s.shift.hours.map(x => [x.h, x]))
ok('18時台は3人（必要3）で足りている', h[18].have === 3 && h[18].need === 3, JSON.stringify(h[18]))
ok('20時台は2人（必要3）で1人たりない', h[20].have === 2 && h[20].need === 3, JSON.stringify(h[20]))
ok('ランチは必要1・1人', h[12].need === 1 && h[12].have === 1)
ok('時間帯の外（15時台）は必要人数なし', h[15].need === null)
ok('範囲は営業時間（11時〜23時）', s.shift.hours[0].h === 11 && s.shift.hours[s.shift.hours.length - 1].h === 22, `${s.shift.hours[0].h}〜${s.shift.hours[s.shift.hours.length - 1].h}`)
const helper = s.shift.people.find(p => p.name === 'テストたろう')
ok('ヘルプの人は印と元の店の名前', helper.help === true && helper.home === 'テスト店B')
ok('シフトの人は時間つき', s.shift.people.every(p => p.start != null && p.end != null))
ok('タイムカードを使っていない店は、時刻から状態を出す（先の日＝これから）', s.shift.people.every(p => p.status === 'yet'))

// タイムカードを使う店は打刻から
await q(`update shift_store_setting set use_timecard=true where store_id=$1`, [OY.a])
await q(`insert into timecard_punches(tenant_id,store_id,person_id,business_date,kind,punched_at,source) values ($1,$2,$3,$4,'in','2028-05-10 10:58:00+09','device')`, [Y, OY.a, PART.p, D])
s = await sum(LEA)
ok('タイムカードを使う店は打刻から状態（出勤＝勤務中）', s.shift.people.find(p => p.name === 'テスト太郎').status === 'work')
ok('打刻のない人は「これから」', s.shift.people.find(p => p.name === 'テスト社員').status === 'yet')

// ---------- 店長のやること ----------
await q(`insert into timecard_punches(tenant_id,store_id,person_id,business_date,kind,punched_at,source) values ($1,$2,$3,$4,'in','2028-05-09 18:00:00+09','device')`, [Y, OY.a, MEM.p, Dy])
s = await sum(LEA)
ok('店長には打刻の確かめること（昨日の押し忘れ）', s.todo.some(t => t.kind === 'check' && t.count === 1))
ok('店長には昨日の日報がまだの人（社員2人）', s.todo.some(t => t.kind === 'report' && t.count === 2), JSON.stringify(s.todo.map(t => t.title)))
ok('やることは5件まで', s.todo.length <= 5)

// ---------- 定休日 ----------
await q(`insert into store_closed_dates(tenant_id,store_id,business_date,kind) values ($1,$2,'2028-05-17','closed')`, [Y, OY.a])
s = await sum(MEM, '2028-05-17')
ok('定休日は closed=true', s.closed === true)
s = await sum(MEM)
ok('ふつうの日は closed=false', s.closed === false)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
