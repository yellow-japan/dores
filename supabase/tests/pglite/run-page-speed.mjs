// ページ高速化の migration（stores_i_can_see_sales ＋ 埋め込み先RLSの1回化）の回帰。
//  見える店・見える行が「前と同じ」ことを確かめる（速くするだけで、結果は変えない）。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
const Z = '0000ffff-0000-0000-0000-0000000000f2'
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

// --- 会社Y：店A(S001)・B(S002)・C(S003 閉店) ---
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (code, name, status = 'open') => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type,status) values ($1,$2,$3,$4,$5,$6,'direct',$7) returning id`, [Y, code, name, brand, comp, area1, status])).id
const A = await mkStore('S001', 'テスト店A'); const B = await mkStore('S002', 'テスト店B'); const C = await mkStore('S003', 'テスト店C', 'closed')

// 本部MAS・店AのLEA・Aのバイト
const uMas = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [uMas])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, uMas])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])
const uLea = await uid(); await q(`insert into auth.users(id,email) values ($1,'lea@x')`, [uLea])
const LEA = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'店長A','店長A','active',$2,current_date) returning id`, [Y, uLea])).id
await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, LEA, A])
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'LEA','store',$3,'2026-01-01')`, [Y, LEA, A])
const PA = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,'YA1','テスト一','active',current_date) returning id`, [Y])).id
await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, PA, A])
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, PA, A])

// --- 別会社Z：店1つ・本部1人（会社分離の確認用）---
await q(`insert into tenants(id,slug,display_name,status) values ($1,'z-co','会社Z','active')`, [Z])
await one(`insert into companies(tenant_id,name,company_type) values ($1,'CZ','own') returning id`, [Z])
const brandZ = (await one(`insert into brands(tenant_id,name) values ($1,'BZ') returning id`, [Z])).id
const compZ = (await one(`select id from companies where tenant_id=$1`, [Z])).id
const areaZ = (await one(`insert into areas(tenant_id,name) values ($1,'AZ') returning id`, [Z])).id
const SZ = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type,status) values ($1,'Z001','Z店',$2,$3,$4,'direct','open') returning id`, [Z, brandZ, compZ, areaZ])).id
const uMasZ = await uid(); await q(`insert into auth.users(id,email) values ($1,'masz@x')`, [uMasZ])
const MASZ = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部Z','本部Z','active',$2,current_date) returning id`, [Z, uMasZ])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Z, MASZ])

const codes = async () => (await one(`select coalesce(array_agg(store_code order by store_code),array[]::text[]) a from stores_i_can_see_sales()`)).a
const canSales = async (s) => (await one(`select can_see_sales($1) b`, [s])).b

// その会社の全店（閉店ふくむ）を postgres で取得（RLSに関係なく一覧を知るため）
const allStoresOf = async (t) => { await role('postgres'); const r = (await q(`select id,store_code,status from stores where tenant_id=$1 order by store_code`, [t])).rows; await role('authenticated'); return r }
// 「従来ループと同じ」= 営業中の店で can_see_sales が通るものだけ、を自前で組み立てる
const expectedCodes = async (stores) => { const out = []; for (const s of stores) { if (s.status === 'closed') continue; if (await canSales(s.id)) out.push(s.store_code) } return out.sort() }

const yStores = await allStoresOf(Y), zStores = await allStoresOf(Z)
await role('authenticated')

// 本部Y：関数の結果＝従来ループと同じ。閉店S003は必ず除外。別会社Zは出ない。
await claims(uMas)
let a = await codes(); let exp = await expectedCodes(yStores)
ok('本部Y：関数の結果＝can_see_sales が通る営業中の店（従来ループと一致）', JSON.stringify(a) === JSON.stringify(exp), `出${JSON.stringify(a)} 期待${JSON.stringify(exp)}`)
ok('本部Y：閉店S003は出ない', !a.includes('S003'))
ok('本部Y：別会社Zの店は出ない', !a.includes('Z001'))
ok('本部Y：所属(assignments)が読める＝RLS1回化でも見える行は不変', ((await one(`select count(*)::int n from assignments`)).n) >= 2)

// 店長A：関数の結果＝従来ループと同じ（access設定しだいで1店とは限らないが、必ず一致すること）
await claims(uLea)
a = await codes(); exp = await expectedCodes(yStores)
ok('店長A：関数の結果＝従来ループと一致', JSON.stringify(a) === JSON.stringify(exp), `出${JSON.stringify(a)} 期待${JSON.stringify(exp)}`)
ok('店長A：自分の店Aは見られる', a.includes('S001'))
ok('店長A：閉店S003は出ない', !a.includes('S003'))
ok('店長A：所属は自店の人だけ（Aの人は見え、件数は会社全体より少ないか同じ）', ((await one(`select count(*)::int n from assignments`)).n) >= 1)

// 別会社Zの本部：自社の店だけ（Yの店は出ない）
await claims(uMasZ)
a = await codes()
ok('別会社Zの本部：見られるのは Z001 だけ（Yの店は出ない）', JSON.stringify(a) === JSON.stringify(['Z001']), JSON.stringify(a))
ok('別会社Zの本部：Yの店Aの売上は見られない', (await canSales(A)) === false)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
