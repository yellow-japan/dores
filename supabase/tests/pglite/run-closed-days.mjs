// 定休日（店ごと）と予算・目標の日割り。架空の店・金額だけ。日付は1年以上先（2028年）＋「過去の月は変えない」の確かめに 2026-11。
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
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (s, a = []) => { try { await q(s, a); return null } catch (e) { return e.message } }
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const a1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mk = async (code) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$2,$3,$4,$5,'direct') returning id`, [Y, code, brand, comp, a1])).id
const stA = await mk('テスト店A'), stB = await mk('テスト店B')
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEA = await person('店長A', 'LEA', 'store', stA); await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, LEA.p, stA])
await role('authenticated'); await claims(MAS.u)

const J = '2028-01-01'
const day = async (d) => one(`select amount::numeric a, is_edited, is_closed, closed_by_rule from store_budget_daily where store_id=$1 and business_date=$2`, [stA, d])
const sumM = async (m, st = stA) => Number((await one(`select coalesce(sum(amount),0) s from store_budget_daily where store_id=$1 and date_trunc('month',business_date)=$2::date`, [st, m])).s)
const tuesdays = ['2028-01-04', '2028-01-11', '2028-01-18', '2028-01-25']

// 過去の月（変わらないことの確かめ用）
await one(`select save_budget_admin($1,'2026-11-01',300000,null,null,null,null,null,'by_aov',false)`, [stA])
await one(`select save_budget_admin($1,$2,3000000,null,null,null,null,null,'by_aov',false)`, [stA, J])
await one(`select set_budget_day($1,'2028-01-20',200000,false)`, [stA])   // 1/20 は木曜。先に手で20万
// 毎週火曜を定休日
const n1 = (await one(`select add_store_closed_rule($1,'weekly',2) n`, [stA])).n
ok('毎週火曜を足す → 今月以降の月を作り直す（1月）', Number(n1) >= 1, `months=${n1}`)
const t = await Promise.all(tuesdays.map(day))
ok('1月の火曜が0円・定休日', t.every((r) => Number(r.a) === 0 && r.is_closed && r.closed_by_rule))
ok('残りの日で300万・合計ぴったり', await sumM(J) === 3000000)
ok('1/20（手で20万）はそのまま', Number((await day('2028-01-20')).a) === 200000 && (await day('2028-01-20')).is_edited)
const past = Number((await one(`select count(*) c from store_budget_daily where store_id=$1 and date_trunc('month',business_date)='2026-11-01' and closed_by_rule`, [stA])).c)
ok('過去の月（2026-11）は変わらない', past === 0 && await sumM('2026-11-01') === 300000)
ok('store_is_closed：火曜 true・水曜 false', (await one(`select store_is_closed($1,'2028-01-11') c`, [stA])).c === true && (await one(`select store_is_closed($1,'2028-01-12') c`, [stA])).c === false)

// 第2・第4水曜
await one(`select add_store_closed_rule($1,'monthly_nth',3,2)`, [stA])
await one(`select add_store_closed_rule($1,'monthly_nth',3,4)`, [stA])
ok('第2・第4水曜（1/12・1/26）も0円', Number((await day('2028-01-12')).a) === 0 && (await day('2028-01-26')).closed_by_rule && Number((await day('2028-01-05')).a) > 0)
ok('合計ぴったり', await sumM(J) === 3000000)
// 最終○曜
await one(`select add_store_closed_rule($1,'monthly_nth',5,-1)`, [stB])
ok('最終金曜：1/28 true・1/21 false', (await one(`select store_is_closed($1,'2028-01-28') c`, [stB])).c === true && (await one(`select store_is_closed($1,'2028-01-21') c`, [stB])).c === false)

// 1/11（火）だけ営業
await one(`select set_store_closed_date($1,'2028-01-11','open')`, [stA])
const d11 = await day('2028-01-11')
ok('1/11（火）だけ営業 → 予算が付く', Number(d11.a) > 0 && !d11.is_closed && !d11.closed_by_rule)
ok('合計ぴったり', await sumM(J) === 3000000)
// その日だけ休み
await one(`select set_store_closed_date($1,'2028-01-02','closed')`, [stA])
ok('1/2 だけ休み（日付の休み）→ 0円', Number((await day('2028-01-02')).a) === 0 && (await day('2028-01-02')).closed_by_rule)
// 自動にもどすを押しても定休日は定休日のまま
await one(`select reset_budget_day($1,'2028-01-18')`, [stA])
ok('定休日で「自動にもどす」→ 定休日のまま', (await day('2028-01-18')).closed_by_rule && Number((await day('2028-01-18')).a) === 0)

// 目標も（予算の月がない目標だけの月：2028-02）
await claims(LEA.u)
await one(`select set_store_target($1,'2028-02-01',2900000)`, [stA])
const tf = await one(`select amount::numeric a, is_closed, closed_by_rule from store_target_daily where store_id=$1 and business_date='2028-02-01'`, [stA]) // 2/1 は火曜
ok('目標：予算の月が無くても定休日は0円・定休日', Number(tf.a) === 0 && tf.is_closed && tf.closed_by_rule)
ok('目標：合計ぴったり', Number((await one(`select sum(amount) s from store_target_daily where store_id=$1 and date_trunc('month',business_date)='2028-02-01'`, [stA])).s) === 2900000)

// 店長：自分の店はできる・ほかの店はできない
ok('店長：自分の店の定休日を足せる', (await throws(`select add_store_closed_rule($1,'weekly',1)`, [stA])) === null)
ok('店長：ほかの店はできない', ((await throws(`select add_store_closed_rule($1,'weekly',1)`, [stB])) ?? '').includes('権限'))
const mon = (await one(`select id from store_closed_rules where store_id=$1 and kind='weekly' and weekday=1`, [stA])).id
await one(`select delete_store_closed_rule($1)`, [mon])

// 定休日を消す → 今月以降が元に戻る
await claims(MAS.u)
const tue = (await one(`select id from store_closed_rules where store_id=$1 and kind='weekly' and weekday=2`, [stA])).id
await one(`select delete_store_closed_rule($1)`, [tue])
const t2 = await Promise.all(['2028-01-04', '2028-01-18', '2028-01-25'].map(day))
ok('火曜の定休日を消す → 火曜に予算が戻る', t2.every((r) => Number(r.a) > 0 && !r.is_closed && !r.closed_by_rule))
ok('第2・第4水曜はそのまま', (await day('2028-01-12')).closed_by_rule)
ok('合計ぴったり・1/20 は20万のまま', await sumM(J) === 3000000 && Number((await day('2028-01-20')).a) === 200000)

// 期間：1月からだけ火曜定休（start_on）
await one(`select add_store_closed_rule($1,'weekly',2,null,'2028-02-01',null)`, [stB])
ok('いつから：2/1 からの火曜だけ（1/25 は休みでない）', (await one(`select store_is_closed($1,'2028-01-25') c`, [stB])).c === false && (await one(`select store_is_closed($1,'2028-02-08') c`, [stB])).c === true)
ok('期間の休みの日（シフトの表用）', (await q(`select * from store_closed_days_in_range($1,'2028-02-01','2028-02-15')`, [stB])).rows.length === 3)
// 書くのは関数だけ
ok('表に直接は書けない', !!(await throws(`insert into store_closed_rules(tenant_id,store_id,kind,weekday) values ($1,$2,'weekly',0)`, [Y, stA])))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
