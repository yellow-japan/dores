// 売上・予算・PL の RLS 1回化（my_visible_sales_store_ids）の回帰。
//  見られる行が「前と同じ」＝前のポリシー（tenant_id=current_tenant_id() and can_see_sales(store_id)）で見えた行と、
//  新しいポリシーで見える行がぴったり同じことを、本部・SV・店長・社員・アルバイト・特別に広げた人・別の会社で確かめる。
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

// --- 会社Y：エリア1（店A・B・閉店C）・エリア2（店D）---
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const area2 = (await one(`insert into areas(tenant_id,name) values ($1,'A2') returning id`, [Y])).id
const mkStore = async (t, code, c, b, a, status = 'open') => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type,status) values ($1,$2,$2,$3,$4,$5,'direct',$6) returning id`, [t, code, b, c, a, status])).id
const A = await mkStore(Y, 'S001', comp, brand, area1), B = await mkStore(Y, 'S002', comp, brand, area1)
const C = await mkStore(Y, 'S003', comp, brand, area1, 'closed'), D = await mkStore(Y, 'S004', comp, brand, area2)

const mkPerson = async (t, code, grants, store) => {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, `${code}@x`])
  const id = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [t, code, u])).id
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, id, store])
  for (const [r, sc, sid] of grants) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, id, r, sc, sid])
  return { id, u }
}
const who = {
  本部: await mkPerson(Y, 'Y91001', [['MAS', 'all', null]], null),
  SV: await mkPerson(Y, 'Y91002', [['AREA', 'area', area1]], null),
  店長A: await mkPerson(Y, 'Y91003', [['LEA', 'store', A]], A),
  社員A: await mkPerson(Y, 'Y91004', [['MEM', 'store', A]], A),
  バイトB: await mkPerson(Y, 'YA91005', [['PART', 'store', B]], B),
  広げた人: await mkPerson(Y, 'Y91006', [['MEM', 'store', D]], D),
}
// 社員Dを、期限つきで「店長と同じ（店B）」に広げる
await q(`insert into access_overrides(tenant_id,person_id,level,scope,scope_id,starts_on,expires_on) values ($1,$2,'LEA','store',$3,'2026-01-01','2099-12-31')`, [Y, who.広げた人.id, B])

// --- 別会社Z ---
await q(`insert into tenants(id,slug,display_name,status) values ($1,'z-co','会社Z','active')`, [Z])
await one(`insert into companies(tenant_id,name,company_type) values ($1,'CZ','own') returning id`, [Z])
const brandZ = (await one(`insert into brands(tenant_id,name) values ($1,'BZ') returning id`, [Z])).id
const compZ = (await one(`select id from companies where tenant_id=$1`, [Z])).id
const areaZ = (await one(`insert into areas(tenant_id,name) values ($1,'AZ') returning id`, [Z])).id
const SZ = await mkStore(Z, 'Z001', compZ, brandZ, areaZ)
who.別会社本部 = await mkPerson(Z, 'Z91001', [['MAS', 'all', null]], null)

// --- 行：どの店にも、売上（日）・月の予算・日割り・PL・PLの行（日付は1年以上先）---
const stores = [[Y, comp, A], [Y, comp, B], [Y, comp, C], [Y, comp, D], [Z, compZ, SZ]]
for (const [t, c, s] of stores) {
  for (let d = 1; d <= 3; d++) {
    await q(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales,guests) values ($1,$2,$3,$4,1000,10)`, [t, c, s, `2028-03-0${d}`])
    await q(`insert into store_budget_daily(tenant_id,store_id,business_date,amount) values ($1,$2,$3,1000)`, [t, s, `2028-03-0${d}`])
  }
  await q(`insert into store_budget(tenant_id,store_id,month,sales_budget) values ($1,$2,'2028-03-01',30000)`, [t, s])
  const st = (await one(`insert into pl_statement(tenant_id,store_id,month) values ($1,$2,'2028-03-01') returning id`, [t, s])).id
  await q(`insert into pl_line(tenant_id,statement_id,account_key,amount) values ($1,$2,'cost',100),($1,$2,'labor_cost',200)`, [t, st])
}

// 前のポリシーの条件（postgres で全行を見て、その人の文脈で判定）
const OLD = {
  store_daily_sales: `select id from store_daily_sales where tenant_id=current_tenant_id() and can_see_sales(store_id)`,
  store_budget: `select id from store_budget where tenant_id=current_tenant_id() and can_see_sales(store_id)`,
  store_budget_daily: `select id from store_budget_daily where tenant_id=current_tenant_id() and can_see_sales(store_id)`,
  pl_statement: `select id from pl_statement where tenant_id=current_tenant_id() and can_see_sales(store_id)`,
  pl_line: `select l.id from pl_line l where l.tenant_id=current_tenant_id() and exists (select 1 from pl_statement s where s.id=l.statement_id and can_see_sales(s.store_id))`,
}
const ids = (rows) => rows.map((r) => r.id).sort().join(',')
const compareAll = async (label) => {
  for (const [name, p] of Object.entries(who)) {
    await claims(p.u)
    let allSame = true; const diff = []
    for (const [tbl, oldSql] of Object.entries(OLD)) {
      await role('postgres'); const before = ids((await q(oldSql)).rows)
      await role('authenticated'); const after = ids((await q(`select id from ${tbl}`)).rows)
      if (before !== after) { allSame = false; diff.push(tbl) }
    }
    const n = (await one(`select count(*)::int n from store_daily_sales`)).n
    ok(`${label}${name}：5つの表とも、見える行が前と同じ`, allSame, diff.join(',') + ` 見える売上行=${n}`)
    await role('postgres')
  }
}
await compareAll('[初期の設定] ')
// 見られる人の設定を「自店は社員から・全店は本部だけ」にしても同じか（店ごとに分かれる場合）
await q(`insert into access_rules(tenant_id,key,label,see_own_min,see_all_min) values ($1,'store_sales','売上',3,6)
  on conflict (tenant_id,key) do update set see_own_min=3, see_all_min=6`, [Y])
await compareAll('[自店だけ] ')
const seenOwn = async (p) => { await claims(p.u); await role('authenticated'); const r = (await q(`select distinct s.store_code c from store_daily_sales d join stores s on s.id=d.store_id order by 1`)).rows.map((x) => x.c); await role('postgres'); return r }
let w = await seenOwn(who.社員A); ok('[自店だけ] 社員A：自分の店Aだけ', w.join(',') === 'S001', w.join(','))
w = await seenOwn(who.広げた人); ok('[自店だけ] 広げた人：自分の店D＋広げた店B', w.join(',') === 'S002,S004', w.join(','))
w = await seenOwn(who.本部); ok('[自店だけ] 本部：全店', w.length === 4, w.join(','))
await q(`delete from access_rules where tenant_id=$1 and key='store_sales'`, [Y])

// 中身の確かめ（範囲が意図どおり）
const seen = async (p) => { await claims(p.u); await role('authenticated'); const r = (await q(`select distinct s.store_code c from store_daily_sales d join stores s on s.id=d.store_id order by 1`)).rows.map((x) => x.c); await role('postgres'); return r }
const has = (arr, ...c) => c.every((x) => arr.includes(x))
let v = await seen(who.本部); ok('本部：自社の全店（閉店もふくむ）・別会社は見えない', has(v, 'S001', 'S002', 'S003', 'S004') && !v.includes('Z001'), v.join(','))
v = await seen(who.別会社本部); ok('別会社の本部：自社の店だけ', v.length === 1 && v[0] === 'Z001', v.join(','))
v = await seen(who.バイトB); ok('アルバイト：本部の店は見えない（別会社も）', !v.includes('S004') && !v.includes('Z001'), v.join(','))

// my_visible_sales_store_ids の中身＝can_see_sales が通る自社の店
await claims(who.店長A.u); await role('authenticated')
const f = (await q(`select x::text id from my_visible_sales_store_ids() x order by 1`)).rows.map((r) => r.id).join(',')
await role('postgres') // 店の一覧は RLS に関係なく全店から（can_see_sales はその人の文脈で判定）
const exp = (await q(`select s.id::text id from stores s where s.tenant_id=current_acting_tenant_id() and can_see_sales(s.id) order by 1`)).rows.map((r) => r.id).join(',')
ok('店長A：見られる店のID＝can_see_sales が通る自社の店', f === exp)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
