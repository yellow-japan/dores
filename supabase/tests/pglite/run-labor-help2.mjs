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
const stA = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
const stB = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S002','テスト店B',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
const stC = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S003','テスト店C',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid, assignStore) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  if (assignStore) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, p, assignStore])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
const LEAA = await person('店長A', 'LEA', 'store', stA, stA)
const LEAC = await person('店長C', 'LEA', 'store', stC, stC)
const TARO = await person('テスト太郎', null, null, null, stA) // 店Aの名簿・アルバイト
await role('authenticated'); await claims(MAS.u)
await one(`select set_labor_wage($1,'2000-01-01',1000,1000)`, [stB]) // 店Bの時給1000
const D = '2026-12-18'
const sph = async (store) => Number((await one(`select coalesce(labor_hours,0) h from store_labor_daily where store_id=$1 and business_date=$2`, [store, D]))?.h ?? 0)
const cost = async (store) => Number((await one(`select coalesce(labor_cost,0) c from store_labor_daily where store_id=$1 and business_date=$2`, [store, D]))?.c ?? 0)

// --- 候補：店Aの名簿にテスト太郎が出る（ニックネーム・区分・所属店だけ）---
const cand = (await q(`select * from help_candidates($1)`, [stA])).rows
ok('help_candidates(店A) に太郎・区分part・所属店名', cand.some(c => c.person_id === TARO.p && c.kind === 'part_time' && c.store_name === 'テスト店A'), JSON.stringify(cand))

// --- 店B（もらう側）で、店Aの太郎を 17-22 で受け入れ ---
const segs = JSON.stringify([{ start: 1020, end: 1320 }]) // 17:00-22:00 = 5h
const hid = (await one(`select labor_help_upsert(null,$1,$2,$3,$4,'テスト太郎','part',$5::jsonb,'manual_to',$3) id`, [D, stA, stB, TARO.p, segs])).id
ok('ヘルプ1件できた', !!hid)
ok('店B：人時売上の時間 5h（休憩なし想定）', await sph(stB) === 5, 'h=' + await sph(stB))
ok('店B：人件費 5h×1000=5000', await cost(stB) === 5000, 'c=' + await cost(stB))
ok('店A：時間に入らない（0h）', await sph(stA) === 0, 'h=' + await sph(stA))
ok('店A：費用に入らない（0）', await cost(stA) === 0)

// --- 店A（出す側）で 18-22（4h）に直す ---
await one(`select labor_help_upsert($1,$2,$3,$4,$5,'テスト太郎','part',$6::jsonb,'manual_from',$3) id`, [hid, D, stA, stB, TARO.p, JSON.stringify([{ start: 1080, end: 1320 }])])
ok('出す店で直すと店Bが 4h に', await sph(stB) === 4, 'h=' + await sph(stB))
ok('変更記録が2件以上（insert+update）', Number((await one(`select count(*) c from labor_help_log where help_id=$1`, [hid])).c) >= 2)

// --- 社員のヘルプ：時間だけ・費用0 ---
const hid2 = (await one(`select labor_help_upsert(null,$1,$2,$3,null,'テスト社員','staff',$4::jsonb,'manual_to',$3) id`, [D, stA, stB, JSON.stringify([{ start: 600, end: 960 }])])).id // 10-16=6h
ok('社員ヘルプ：店Bの時間は 4+6=10h', await sph(stB) === 10, 'h=' + await sph(stB))
ok('社員ヘルプ：費用は増えない（4h×1000=4000のまま）', await cost(stB) === 4000, 'c=' + await cost(stB))

// --- 店B で消す → 店Aからも消える・記録残る ---
await one(`select labor_help_delete($1,$2)`, [hid, stB])
ok('消すと店B 6h（社員分だけ）', await sph(stB) === 6, 'h=' + await sph(stB))
ok('labor_help から消えた', Number((await one(`select count(*) c from labor_help where id=$1`, [hid])).c) === 0)
ok('削除も記録に残る', Number((await one(`select count(*) c from labor_help_log where help_id=$1 and action='delete'`, [hid])).c) === 1)

// --- 権限：店C（どちらでもない）店長は見られない・直せない ---
await claims(LEAC.u)
ok('店Cの店長はこのヘルプを見られない（RLS）', Number((await one(`select count(*) c from labor_help where to_store=$1`, [stB])).c) === 0)
let denied = false; try { await one(`select labor_help_upsert(null,$1,$2,$3,null,'x','part',$4::jsonb,'manual_from',$2)`, [D, stA, stB, segs]) } catch { denied = true }
ok('店Cの店長はヘルプを足せない', denied)
// 店Aの店長はできる（出す側）
await claims(LEAA.u)
let okFrom = false; try { await one(`select labor_help_upsert(null,$1,$2,$3,$4,'テスト太郎','part',$5::jsonb,'manual_from',$2)`, [D, stA, stB, TARO.p, segs]); okFrom = true } catch (e) { console.log(e.message) }
ok('店Aの店長は出すヘルプを足せる', okFrom)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
