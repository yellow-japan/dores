import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon;create role authenticated;create role service_role;grant anon to postgres;grant authenticated to postgres;grant service_role to postgres;create schema if not exists auth;create table if not exists auth.users(id uuid primary key,email text);create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;create schema if not exists storage;create table if not exists storage.buckets(id text primary key,name text,public boolean default false);create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);alter table storage.objects enable row level security;`)
const files = readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()
const migText = readFileSync(path.join(MIG, '20261220090000_labor_help_table.sql'), 'utf8')
// 移行DOブロックを除いた本体だけ先に流す（あとで手でデータを入れてからDOブロックを実行）
const doIdx = migText.indexOf('-- 7) 既存データ移行')
const body = migText.slice(0, doIdx)
const doBlock = migText.slice(doIdx)
for (const f of files) {
  let sql = readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, '')
  if (f === '20261220090000_labor_help_table.sql') sql = body // 移行は後で
  await db.exec(sql)
}
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const one = async (s, p = []) => (await db.query(s, p)).rows[0]
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const area = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const stA = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area])).id
const stB = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S002','B',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area])).id
// 店Aの古い labor_plan：help_out に太郎(有効)＋名前も時間もない行、lines に help: 行＋自分の行
const helpOut = JSON.stringify([
  { to_store: stB, name: 'テスト太郎', kind: 'part', start: 1020, end: 1320 }, // 17-22
  { to_store: stB, name: '', start: null, end: null }, // 名前も時間もない → 見送り
])
const linesA = JSON.stringify([{ gid: 'own', name: '店Aの人', kind: 'part', work: 'store', start: 600, end: 840 }])
await one(`insert into labor_plan(tenant_id,store_id,business_date,input_method,lines,help_out,sales_mode) values ($1,$2,'2026-12-18','manual',$3::jsonb,$4::jsonb,'target')`, [Y, stA, linesA, helpOut])
// 店Bの古い labor_plan：lines に source='help:A' の行（捨てられるべき）
const linesB = JSON.stringify([{ gid: 'g2', name: '店Bの人', kind: 'part', work: 'store', start: 600, end: 900 }, { gid: 'h', name: 'テスト太郎', kind: 'helpin', work: 'store', start: 1020, end: 1320, source: 'help:' + stA }])
await one(`insert into labor_plan(tenant_id,store_id,business_date,input_method,lines,help_out,sales_mode) values ($1,$2,'2026-12-18','manual',$3::jsonb,'[]'::jsonb,'target')`, [Y, stB, linesB])
// 移行DOブロックを実行
await db.exec(doBlock)

ok('labor_help に太郎1件だけ移った（名前も時間もない行は見送り）', Number((await one(`select count(*) c from labor_help`)).c) === 1)
const h = await one(`select from_store,to_store,name,kind,segments from labor_help limit 1`)
ok('from=A・to=B・太郎・part・17-22', h.from_store === stA && h.to_store === stB && h.name === 'テスト太郎' && h.segments.length === 1 && Number(h.segments[0].start) === 1020 && Number(h.segments[0].end) === 1320, JSON.stringify(h))
ok('店Aの help_out は空に', JSON.stringify((await one(`select help_out from labor_plan where store_id=$1 and business_date='2026-12-18'`, [stA])).help_out) === '[]')
ok('店Bの lines から help: 行が消えた（店Bの人だけ）', (await one(`select lines from labor_plan where store_id=$1 and business_date='2026-12-18'`, [stB])).lines.length === 1)
ok('店Bの集計：太郎5h（labor_help由来）が入る', Number((await one(`select labor_hours from store_labor_daily where store_id=$1 and business_date='2026-12-18'`, [stB])).labor_hours) === 10, 'h=' + (await one(`select labor_hours from store_labor_daily where store_id=$1 and business_date='2026-12-18'`, [stB])).labor_hours)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
