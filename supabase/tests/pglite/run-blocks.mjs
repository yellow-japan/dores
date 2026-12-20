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
const mkStore = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [Y, code, name, brand, comp, area1])).id
const A = await mkStore('S001', 'テスト店A'); const B = await mkStore('S002', 'テスト店B')
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$2,true),($3,$2,true)`, [A, Y, B])
const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [u])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, u])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])
const u2 = await uid(); await q(`insert into auth.users(id,email) values ($1,'ba@x')`, [u2])
const BAITO = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'YA00001','テストあ','active',$2,current_date) returning id`, [Y, u2])).id
await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, BAITO, A])
const D = '2026-12-20'
await role('authenticated'); await claims(u)

// 10:00-15:00 店A（営業）／16:00-23:00 店B（ヘルプ）を1回で
await one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, D, BAITO, JSON.stringify([
  { start: 600, end: 900, store_id: A, work: 'store' },
  { start: 960, end: 1380, store_id: B, work: 'store' },
])])
await role('postgres')
const shA = await one(`select segments from shifts where store_id=$1 and business_date=$2 and person_id=$3`, [A, D, BAITO])
ok('店Aのシフトは10:00-15:00', shA?.segments?.length === 1 && shA.segments[0].start === 600 && shA.segments[0].end === 900, JSON.stringify(shA?.segments))
const lh = await one(`select to_store, segments from labor_help where from_store=$1 and business_date=$2 and person_id=$3`, [A, D, BAITO])
ok('店Bへのヘルプ16:00-23:00', lh?.to_store === B && lh?.segments?.length === 1 && lh.segments[0].start === 960 && lh.segments[0].end === 1380, JSON.stringify(lh?.segments))
ok('店Bにはその人のshiftsは作らない', !(await one(`select 1 from shifts where store_id=$1 and person_id=$2`, [B, BAITO])))

// 種類（ミーティング）
await role('authenticated'); await claims(u)
await one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, D, BAITO, JSON.stringify([
  { start: 600, end: 780, store_id: A, work: 'meeting' },
  { start: 960, end: 1380, store_id: A, work: 'store' },
])])
await role('postgres')
const works = (await q(`select work from shifts where store_id=$1 and business_date=$2 and person_id=$3 order by work`, [A, D, BAITO])).rows.map(r => r.work)
ok('種類ごとに行が分かれる（meeting/store）', works.includes('meeting') && works.includes('store'), works.join(','))
ok('入れ直しで前のヘルプは消える', !(await one(`select 1 from labor_help where from_store=$1 and person_id=$2`, [A, BAITO])))

// 重なりはエラー
await role('authenticated'); await claims(u)
ok('時間が重なるとエラー', await tryThrow(() => one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, D, BAITO, JSON.stringify([{ start: 600, end: 900, store_id: A }, { start: 800, end: 1000, store_id: B }])])))

// 種類の設定（本部）
const wt = (await q(`select * from my_shift_work_types()`)).rows
ok('既定の種類：営業に counts_sph', wt.find(r => r.key === 'store')?.counts_sph === true && wt.find(r => r.key === 'store')?.label === '営業')
ok('種類は5つ（営業/MTG/採用/会議/研修）', wt.length === 5)
await one(`select set_shift_work_type('interview','面接','teal',false,true,60,false)`)
ok('本部が種類を足せる', (await q(`select * from my_shift_work_types()`)).rows.some(r => r.key === 'interview'))

// コマごとのメモ：segments の各要素に memo が残る（自店・ヘルプ両方）
await role('authenticated'); await claims(u)
await one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, D, BAITO, JSON.stringify([
  { start: 600, end: 900, store_id: A, work: 'store', memo: 'レジ締め' },
  { start: 960, end: 1380, store_id: B, work: 'store', memo: '新人フォロー' },
])])
await role('postgres')
const mShA = await one(`select segments from shifts where store_id=$1 and business_date=$2 and person_id=$3`, [A, D, BAITO])
ok('コマのメモが自店のsegmentsに残る', mShA?.segments?.[0]?.memo === 'レジ締め', JSON.stringify(mShA?.segments?.[0]))
const mLh = await one(`select segments from labor_help where from_store=$1 and business_date=$2 and person_id=$3`, [A, D, BAITO])
ok('コマのメモがヘルプのsegmentsに残る', mLh?.segments?.[0]?.memo === '新人フォロー', JSON.stringify(mLh?.segments?.[0]))
// メモ空は null に（キーは入れる）
await role('authenticated'); await claims(u)
await one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, D, BAITO, JSON.stringify([{ start: 600, end: 900, store_id: A, work: 'store', memo: '' }])])
await role('postgres')
ok('空のメモは null', (await one(`select segments from shifts where store_id=$1 and business_date=$2 and person_id=$3`, [A, D, BAITO]))?.segments?.[0]?.memo === null)

// 日ごとのメモ（店×日）：店長が付けられる・空で消える・バイトは読めるが書けない
await role('authenticated'); await claims(u)
await one(`select set_shift_day_note($1,$2::date,$3)`, [A, D, '  棚卸しの日  '])
await role('postgres')
ok('この日のメモが付く（前後の空白は消える）', (await one(`select note from shift_day_notes where store_id=$1 and business_date=$2`, [A, D]))?.note === '棚卸しの日')
await role('authenticated'); await claims(u2)
ok('バイトはこの日のメモを書けない', await tryThrow(() => one(`select set_shift_day_note($1,$2::date,$3)`, [A, D, 'だめ'])))
const seesNote = await one(`select note from shift_day_notes where store_id=$1 and business_date=$2`, [A, D])
ok('メンバーのバイトはこの日のメモを読める', seesNote?.note === '棚卸しの日')
await claims(u)
await one(`select set_shift_day_note($1,$2::date,$3)`, [A, D, ''])
await role('postgres')
ok('空のメモでこの日のメモは消える', !(await one(`select 1 from shift_day_notes where store_id=$1 and business_date=$2`, [A, D])))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
