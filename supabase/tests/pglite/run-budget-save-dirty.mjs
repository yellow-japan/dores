import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { budgetDiff, amountOf } from '../../../lib/budget-compare.ts'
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
const throws = async (s, p = []) => { try { await q(s, p); return null } catch (e) { return e.message } }
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'東京') returning id`, [Y])).id
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, role_, scope, sid) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'employee',current_date)`, [Y, p])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, p, role_, scope, sid])
  return { u, p }
}
const MAS = await person('本部', 'MAS', 'all', null)
await role('authenticated'); await claims(MAS.u)
// 画面（BudgetAdminView）が保存のあとに受け取る行と同じ形（lib/budget-admin.ts と同じく数にそろえる）
const savedRow = async (m) => {
  await role('postgres')
  const b = await one(`select * from store_budget where store_id=$1 and month=$2`, [st, m])
  await role('authenticated'); await claims(MAS.u)
  const N = (v) => (v == null ? null : Number(v))
  return { sales: N(b.sales_budget), profit: N(b.operating_profit_budget), guests: N(b.guests_budget), avgSpend: N(b.avg_spend_budget), costRate: b.budget_cost_rate != null ? Number(b.budget_cost_rate) * 100 : null, costAmt: N(b.cost_budget), laborAmt: N(b.labor_budget) }
}
// 画面の入力（文字）→ 保存（BudgetAdminView・actions と同じ渡し方）→ 保存してある行と比べて「変更なし」か
const num = (s) => (s.trim() === '' ? null : Number(s.replace(/,/g, '')))
async function roundTrip(name, m, v) {
  const f = { sales: num(v.sales), costPct: num(v.costPct), laborPct: num(v.laborPct), profit: num(v.profit), guests: v.guests.trim() === '' ? null : Math.round(Number(v.guests)), avgSpend: num(v.avgSpend), guestsMode: v.mode }
  await one(`select save_budget_admin($1,$2,$3,$4,$5,$6,$7,$8,$9,false)`, [st, m, f.sales, f.profit, f.costPct == null ? null : f.costPct / 100, f.laborPct == null ? null : f.laborPct / 100, f.guests, f.avgSpend, f.guestsMode])
  const saved = await savedRow(m)
  const left = budgetDiff(saved, f)
  ok(`${name}：保存したあと「変更なし」`, left.length === 0, left.join(','))
  return saved
}
// 2028年の月（締切・日付に引っかからない）
const M1 = '2028-03-01', M2 = '2028-04-01'
await roundTrip('小数の率 28.5% / 24.5%・客単価から', M1, { sales: '3000000', costPct: '28.5', laborPct: '24.5', profit: '300000', guests: '', avgSpend: '1300', mode: 'by_aov' })
await roundTrip('割り切れない売上（3,333,333）・小数の率', M1, { sales: '3,333,333', costPct: '28.5', laborPct: '24.5', profit: '123457', guests: '', avgSpend: '1234', mode: 'by_aov' })
await roundTrip('客数から（客単価を計算）', M1, { sales: '3333333', costPct: '31', laborPct: '27.5', profit: '0', guests: '2777', avgSpend: '', mode: 'by_guests' })
await roundTrip('.5 で丸めが分かれる金額（売上 1,000,001 × 24.5%）', M1, { sales: '1000001', costPct: '30.5', laborPct: '24.5', profit: '1', guests: '', avgSpend: '999', mode: 'by_aov' })
// 今回の不具合：売上が0の店（まだ開いていない店）に人件費率を入れて保存 → 人件費率は元にもどせない（0円÷0）
const z = await roundTrip('売上0の店に人件費率30%（今回の不具合）', M2, { sales: '0', costPct: '30', laborPct: '30', profit: '0', guests: '', avgSpend: '0', mode: 'by_aov' })
// 前の比べ方（率どうし）だと、ここで「変更あり」のままになっていた
const ratePct = (amt, sales) => (amt != null && sales != null && sales !== 0 ? (amt / sales) * 100 : null)
ok('（前の比べ方なら）売上0の店は人件費率が null にもどって「変更あり」が残っていた', ratePct(z.laborAmt, z.sales) === null)
// ページを開き直したとき（人件費率は空欄）も「変更なし」
ok('売上0の店：開き直して人件費率が空欄でも「変更なし」', budgetDiff(z, { sales: 0, costPct: 30, laborPct: null, profit: 0, guests: null, avgSpend: 0, guestsMode: 'by_aov' }).length === 0)
// 本当に変えたときは「変更あり」になる
ok('売上を変えたら「変更あり」', budgetDiff(z, { sales: 100, costPct: 30, laborPct: 30, profit: 0, guests: null, avgSpend: 0, guestsMode: 'by_aov' }).includes('sales'))
ok('原価率だけ変えたら「変更あり」（売上0でも率は保存される）', budgetDiff(z, { sales: 0, costPct: 31, laborPct: 30, profit: 0, guests: null, avgSpend: 0, guestsMode: 'by_aov' }).includes('cost'))
// 型：数字が文字で来ても同じ数なら同じ
ok('文字の "3000000" と 数 3000000 は同じ', budgetDiff({ sales: '3000000', profit: '0', guests: null, avgSpend: null, costRate: null, costAmt: null, laborAmt: null }, { sales: 3000000, profit: 0, costPct: null, laborPct: null, guests: null, avgSpend: null, guestsMode: 'by_aov' }).length === 0)
ok('金額の丸め：round(1,000,001 × 24.5%) ＝ 245,000（.245 はそのまま）', amountOf(1000001, 24.5) === 245000)
ok('金額の丸め：.5 は切り上げ（round(2 × 25%) ＝ 1）', amountOf(2, 25) === 1 && amountOf(1, 50) === 1)
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
