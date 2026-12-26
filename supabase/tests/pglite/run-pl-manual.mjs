// PL を手で入れる（pl-manual）の回帰テスト。金額・店名はすべて架空。日付は1年以上先。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { computePl, closeInventoryOf, resolveSales, parsePlPaste, SGA_KEYS } from '../../../lib/pl.ts'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon; create role authenticated; create role service_role;
 grant anon to postgres; grant authenticated to postgres; grant service_role to postgres;
 create schema if not exists auth; create table if not exists auth.users(id uuid primary key,email text);
 create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;
 create schema if not exists storage; create table if not exists storage.buckets(id text primary key,name text,public boolean default false);
 create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text); alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const Y = '0000ffff-0000-0000-0000-000000000001'
const q = (s, p) => db.query(s, p)
const one = async (s, p) => (await db.query(s, p)).rows[0]
const claims = async (u) => q(`select set_config('request.jwt.claims',$1,false)`, [u ? JSON.stringify({ sub: u }) : ''])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (fn) => { try { await fn(); return false } catch { return true } }
const as = async (who) => { await role('authenticated'); await claims(who.u) }
const pg = async () => { await role('postgres'); await claims(null) }

// ---------- 計算（lib/pl.ts）----------
{
  const c = computePl({ values: { open_inventory: 100000, food_purchase: 300000, drink_purchase: 100000, food_inventory: 80000, drink_inventory: 40000,
    salary: 500000, parttime_wage: 400000, help_adjust: -20000, timee: 30000, rent: 300000, electricity: 50000, gas: 30000, water: 20000, other: 10000, labor_hours: 1000 },
    sales: 3000000, guests: 1000 })
  ok('原価＝月初在庫＋仕入れ高−月末在庫', c.cost === 100000 + 400000 - 120000, String(c.cost))
  ok('粗利益＝売上−原価', c.gross_profit === 3000000 - 380000)
  ok('人件費＝社員＋ヘルプ調整(マイナス可)＋アルバイト＋タイミー', c.labor_cost === 500000 - 20000 + 400000 + 30000, String(c.labor_cost))
  ok('販管費計に人件費は入らない', c.sga_total === 300000 + 50000 + 30000 + 20000 + 10000, String(c.sga_total))
  ok('営業利益＝粗利益−人件費−販管費計', c.operating_profit === (3000000 - 380000) - 910000 - 410000)
  ok('FLコスト・FL率', c.fl_cost === 380000 + 910000 && Math.abs(c.fl_rate - (1290000 / 3000000)) < 1e-9)
  ok('人時売上＝売上÷総労働時間', c.sales_per_hour === 3000)
  const merged = computePl({ values: { utilities: 100000, rent: 300000, other: 10000 }, sales: 1000000 })
  const split = computePl({ values: { electricity: 50000, gas: 30000, water: 20000, rent: 300000, other: 10000 }, sales: 1000000 })
  ok('電気・ガス・水道は、まとめても分けても販管費計が同じ', merged.sga_total === split.sga_total && merged.operating_profit === split.operating_profit, `${merged.sga_total}/${split.sga_total}`)
  ok('まとめ(utilities)は販管費計の科目に入る', SGA_KEYS.includes('utilities'))
  ok('仕入れの合計だけ入れても原価が出る', computePl({ values: { purchase: 500000, close_inventory: 100000 }, sales: 1, prevCloseInventory: 50000 }).cost === 450000)
  ok('最初の月：月初在庫は入れた値', computePl({ values: { open_inventory: 70000, purchase: 100000 }, sales: 1, prevCloseInventory: 999 }).open_inventory === 70000)
  ok('2か月目：月初在庫は前の月の月末在庫（食材＋ドリンク）', computePl({ values: { purchase: 100000 }, sales: 1, prevCloseInventory: closeInventoryOf({ food_inventory: 60000, drink_inventory: 30000 }) }).open_inventory === 90000)
  ok('前の月に在庫が無ければ null', closeInventoryOf({ rent: 1 }) === null)
  ok('売上：取り込みがある月はダイニー（上書き値は使わない）', resolveSales({ sales: 900000, guests: 300, has: true }, { sales_override: 1234567, guests_override: 999, sales_source: null }).sales === 900000)
  ok('売上：取り込みが無い月は上書き値', resolveSales({ sales: null, guests: null, has: false }, { sales_override: 1234567, guests_override: 999 }).sales === 1234567)
  ok('売上：途中までの月で「帳票の数字」を選ぶと上書き値', resolveSales({ sales: 100, guests: 1, has: true }, { sales_override: 1234567, guests_override: 999, sales_source: 'manual' }).sales === 1234567)
  const pr = parsePlPaste('科目\t金額\n水道光熱費\t120,000\n租税公課・保険料\t▲5,000\n家賃\t300000', undefined, [{ alias: '水道光熱費', account_key: 'utilities' }])
  ok('貼り付け：読みかえの表で 水道光熱費→まとめ', pr.matched.utilities === 120000 && pr.matched.water === undefined, JSON.stringify(pr.matched))
  ok('貼り付け：▲はマイナス', pr.matched.tax_insurance === -5000)
}

// ---------- データ ----------
const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'plm-x','会社X','active')`, [X])
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const area = (await one(`insert into areas(tenant_id,name) values ($1,'テストエリア') returning id`, [Y])).id
const mkStore = async (code, name, op) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [Y, code, name, brand, comp, area, op])).id
const st = await mkStore('PLM1', 'テスト店A', 'direct')
const st2 = await mkStore('PLM2', 'テスト店B', 'direct')
const stFc = await mkStore('PLM3', 'テストFC店', 'fc')
async function person(t, code, roleName, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [t, code, u])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, p, roleName === 'PART' ? 'part_time' : 'employee'])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const MAS = await person(Y, 'テスト本部', 'MAS', 'all', null, null)
const LEA = await person(Y, 'テスト店長', 'LEA', 'store', st, st)
const MEM = await person(Y, 'テスト社員', 'MEM', 'store', st, st)
const PART = await person(Y, 'テスト太郎', 'PART', 'store', st, st)
const XMAS = await person(X, 'ほかの本部', 'MAS', 'all', null, null)
const M1 = '2028-01-01', M2 = '2028-02-01', M3 = '2028-03-01'
const save = (s, m, lines, via = 'manual') => one(`select pl_save_lines($1,$2,$3::jsonb,$4) j`, [s, m, JSON.stringify(lines), via])

// ---------- 権限 ----------
await as(PART)
ok('アルバイトは入れられない', await throws(() => save(st, M1, [{ key: 'rent', amount: 1 }])))
await as(MEM)
ok('店の社員は入れられない', await throws(() => save(st, M1, [{ key: 'rent', amount: 1 }])))
await as(LEA)
ok('店長は自分の店に入れられる', (await save(st, M1, [{ key: 'open_inventory', amount: 70000 }, { key: 'food_purchase', amount: 300000 }, { key: 'rent', amount: 300000 }, { key: 'salary', amount: 500000 }, { key: 'food_inventory', amount: 60000 }, { key: 'drink_inventory', amount: 30000 }, { key: 'sales_override', amount: 2500000 }, { key: 'guests_override', amount: 800 }])).j.changed === 8)
ok('店長はほかの店には入れられない', await throws(() => save(st2, M1, [{ key: 'rent', amount: 1 }])))
ok('ない科目は入れられない', await throws(() => save(st, M1, [{ key: 'no_such_key', amount: 1 }])))
await as(XMAS)
ok('ほかの会社の本部は入れられない', await throws(() => save(st, M1, [{ key: 'rent', amount: 1 }])))
ok('ほかの会社の本部は読めない', await throws(() => one(`select pl_entry_load($1,$2)`, [st, M1])))
await as(MAS)
ok('本部は全店に入れられる', (await save(st2, M1, [{ key: 'rent', amount: 200000 }])).j.changed === 1)

// ---------- 記録 ----------
await pg()
const logs = (await q(`select field, old_value, new_value, created_via from pl_change_log where store_id=$1 and month=$2 order by changed_at, field`, [st, M1])).rows
ok('変更の記録が残る（科目・前・後・どう入れたか）', logs.some(l => l.field === 'rent' && l.old_value === null && Number(l.new_value) === 300000 && l.created_via === 'manual'))
ok('下書きができた記録も残る', (await one(`select count(*) c from pl_change_log where store_id=$1 and month=$2 and field='status' and new_text='draft'`, [st, M1])).c == 1)
await as(LEA)
await save(st, M1, [{ key: 'rent', amount: 300000 }])
await pg()
ok('同じ値で保存しても記録は増えない', (await one(`select count(*) c from pl_change_log where store_id=$1 and month=$2 and field='rent'`, [st, M1])).c == 1)
await as(LEA)
await save(st, M1, [{ key: 'rent', amount: 310000 }], 'paste')
await pg()
const r2 = await one(`select old_value, new_value, created_via from pl_change_log where store_id=$1 and month=$2 and field='rent' order by changed_at desc limit 1`, [st, M1])
ok('変えたら「何から何に」が残る', Number(r2.old_value) === 300000 && Number(r2.new_value) === 310000 && r2.created_via === 'paste')
ok('値に「どう入れたか」が残る', (await one(`select l.created_via v from pl_line l join pl_statement s on s.id=l.statement_id where s.store_id=$1 and s.month=$2 and l.account_key='rent'`, [st, M1])).v === 'paste')
await as(LEA)
await save(st, M1, [{ key: 'rent', amount: 300000 }])
await save(st, M1, [{ key: 'other', amount: 5000 }])
await save(st, M1, [{ key: 'other', amount: null }])
await pg()
ok('空にすると科目が消え、記録が残る', !(await one(`select 1 x from pl_line l join pl_statement s on s.id=l.statement_id where s.store_id=$1 and s.month=$2 and l.account_key='other'`, [st, M1])) && (await one(`select count(*) c from pl_change_log where store_id=$1 and field='other' and new_value is null`, [st])).c == 1)

// ---------- 確定・解除 ----------
await as(LEA)
ok('店長は確定できる', (await one(`select set_pl_status($1,$2,'confirmed') v`, [st, M1])).v === true)
ok('確定した月は保存できない', await throws(() => save(st, M1, [{ key: 'rent', amount: 1 }])))
ok('確定の解除は本部だけ（店長はできない）', await throws(() => one(`select set_pl_status($1,$2,'draft')`, [st, M1])))
ok('何も無い月は確定できない', await throws(() => one(`select set_pl_status($1,$2,'confirmed')`, [st, '2028-12-01'])))
await as(MAS)
ok('本部は確定を解除できる', (await one(`select set_pl_status($1,$2,'draft') v`, [st, M1])).v === true)
await pg()
ok('確定と解除の記録が残る', (await one(`select count(*) c from pl_change_log where store_id=$1 and month=$2 and field='status' and new_text in ('confirmed') `, [st, M1])).c == 1 && (await one(`select count(*) c from pl_change_log where store_id=$1 and month=$2 and field='status' and old_text='confirmed' and new_text='draft'`, [st, M1])).c == 1)

// ---------- 前の月のコピー・読み込み ----------
await as(LEA)
const cp = (await one(`select pl_copy_prev_month($1,$2) j`, [st, M2])).j
ok('前の月をまるごとコピーできる', cp.copied >= 3, JSON.stringify(cp))
const ld = (await one(`select pl_entry_load($1,$2) j`, [st, M2])).j
ok('固定費（家賃・社員給与）はコピーされる', Number(ld.lines.rent?.amount) === 300000 && Number(ld.lines.salary?.amount) === 500000 && ld.lines.rent.via === 'copy')
ok('在庫・月初在庫はコピーされない', !ld.lines.food_inventory && !ld.lines.drink_inventory && !ld.lines.open_inventory)
ok('仕入れはコピーされる（在庫ではない）', Number(ld.lines.food_purchase?.amount) === 300000)
ok('売上・客数はコピーされない', ld.statement.sales_override == null && ld.statement.guests_override == null)
ok('読み込みに前の月の値がある（固定費と月初在庫に使う）', ld.prev_exists === true && Number(ld.prev_lines.rent) === 300000 && closeInventoryOf(ld.prev_lines) === 90000)
ok('前の月が無い月はコピーできない', await throws(() => one(`select pl_copy_prev_month($1,$2)`, [st, '2027-06-01'])))
const ld1 = (await one(`select pl_entry_load($1,$2) j`, [st, M1])).j
ok('最初の月は前の月が無い', ld1.prev_exists === false)
ok('変更の記録が読み込みに入る', Array.isArray(ld.history) && ld.history.length >= 3)

// ---------- 売上の取り込み ----------
await pg()
await q(`insert into store_daily_sales(tenant_id,company_id,store_id,business_date,net_sales,guests) values ($1,$2,$3,'2028-03-01',100000,40),($1,$2,$3,'2028-03-02',120000,50)`, [Y, comp, st])
await as(LEA)
const ld3 = (await one(`select pl_entry_load($1,$2) j`, [st, M3])).j
ok('取り込みの日数と合計が読める', ld3.daily.days === 2 && Number(ld3.daily.sales) === 220000 && ld3.days_in_month === 31, JSON.stringify(ld3.daily))
await save(st, M3, [{ key: 'sales_source', amount: 'manual' }, { key: 'sales_override', amount: 3000000 }])
const ld3b = (await one(`select pl_entry_load($1,$2) j`, [st, M3])).j
ok('途中までの月は「帳票の数字」を選べる', ld3b.statement.sales_source === 'manual' && Number(ld3b.statement.sales_override) === 3000000)
ok('売上のとり方は auto/manual だけ', await throws(() => save(st, M3, [{ key: 'sales_source', amount: 'x' }])))

// ---------- 入力状況の一覧 ----------
const status = async (who, fc = false) => { await as(who); const j = (await one(`select pl_entry_status($1,$2,$3) j`, ['2027-12-01', '2028-03-01', fc])).j; await pg(); return j }
const sL = await status(LEA)
ok('店長の一覧は自分の店だけ', sL.stores.length === 1 && sL.stores[0].id === st)
const sM = await status(MAS)
ok('本部の一覧は直営の全店（FCは出さない）', sM.stores.length === 2 && !sM.stores.some(s => s.id === stFc))
ok('「FCを含める」でFC店も出る', (await status(MAS, true)).stores.some(s => s.id === stFc))
ok('マスの状態（下書き）が返る', sM.cells.some(c => c.store_id === st && c.month === M1 && c.status === 'draft'))
ok('ほかの会社の本部の一覧には出ない', (await status(XMAS)).stores.length === 0)
await as(MAS)
ok('範囲が長すぎると止める', await throws(() => one(`select pl_entry_status('2020-01-01','2028-01-01',false)`)))
ok('アルバイトの一覧は空', (await status(PART)).stores.length === 0)

// ---------- 読みかえの表 ----------
await as(LEA)
ok('読みかえは本部だけが足せる', await throws(() => one(`select set_pl_alias('テスト光熱','utilities',null)`)))
await as(MAS)
const al = (await one(`select set_pl_alias('テスト光熱','utilities',null) id`)).id
ok('本部は読みかえを足せる', !!al)
ok('計算の科目（営業利益など）には読みかえられない', await throws(() => one(`select set_pl_alias('テスト営業','operating_profit',null)`)))
ok('既定の読みかえ（水道光熱費→まとめ）が入っている', (await one(`select account_key k from pl_account_alias where tenant_id=$1 and alias='水道光熱費'`, [Y])).k === 'utilities')
await as(XMAS)
ok('ほかの会社の読みかえは見えない', (await q(`select id from pl_account_alias where alias='テスト光熱'`)).rows.length === 0)
await as(MAS)
ok('本部は読みかえを外せる', (await one(`select remove_pl_alias($1) v`, [al])).v === true)

// ---------- 本部が選んだ人に任せる ----------
await pg()
const PLAN = await person(Y, 'テスト企画', 'MEM', 'store', st, st)
const sf = async (who, fc = false) => { await as(who); const j = (await one(`select pl_entry_status($1,$2,$3) j`, ['2027-12-01', '2028-03-01', fc])).j; await pg(); return j }
await as(PLAN)
ok('任される前の社員は入れられない', await throws(() => save(st2, M2, [{ key: 'rent', amount: 1 }])))
await as(LEA)
ok('店長は任せられない', await throws(() => one(`select set_pl_entry_delegate($1,true)`, [PLAN.p])))
await as(XMAS)
ok('ほかの会社の本部は任せられない', await throws(() => one(`select set_pl_entry_delegate($1,true)`, [PLAN.p])))
await as(MAS)
ok('本部は任せられる', (await one(`select set_pl_entry_delegate($1,true) v`, [PLAN.p])).v === true)
ok('担当の一覧に出る', (await q(`select person_id from pl_entry_delegate_list()`)).rows.some(r => r.person_id === PLAN.p))
await as(PLAN)
ok('任された人は全店に入れられる', (await save(st2, M2, [{ key: 'rent', amount: 210000 }])).j.changed === 1)
ok('任された人の一覧は全店（直営）', (await sf(PLAN)).stores.length === 2)
await as(PLAN)
ok('任された人は確定できる', (await one(`select set_pl_status($1,$2,'confirmed') v`, [st2, M2])).v === true)
ok('任された人でも確定の解除はできない', await throws(() => one(`select set_pl_status($1,$2,'draft')`, [st2, M2])))
ok('任された人は担当の一覧を見られない', await throws(() => q(`select * from pl_entry_delegate_list()`)))
await as(XMAS)
ok('任された人でもほかの会社の店は入れられない（ほかの会社から見ても）', (await q(`select id from pl_entry_delegates`)).rows.length === 0)
await as(MAS)
ok('本部はやめさせられる', (await one(`select set_pl_entry_delegate($1,false) v`, [PLAN.p])).v === true)
await as(PLAN)
ok('やめたら入れられない', await throws(() => save(st2, M3, [{ key: 'rent', amount: 1 }])))
await pg()
ok('任せた・やめたの記録が残る', (await one(`select count(*) c from people_admin_log where person_id=$1 and field='PL入力の担当'`, [PLAN.p])).c == 2 && (await one(`select count(*) c from pl_entry_delegates where person_id=$1 and ended_at is not null`, [PLAN.p])).c == 1)

// ---------- 科目マスタが無い会社 ----------
await pg()
const xc = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'XC','own') returning id`, [X])).id
const xb = (await one(`insert into brands(tenant_id,name) values ($1,'XB') returning id`, [X])).id
const xst = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,operation_type) values ($1,'PLMX','テストX店',$2,$3,'direct') returning id`, [X, xb, xc])).id
await as(XMAS)
ok('科目マスタが無い会社でも既定の科目で入れられる', (await save(xst, M1, [{ key: 'rent', amount: 100000 }, { key: 'food_sales', amount: 1 }])).j.changed === 2)
ok('科目マスタが無い会社でも、ない科目は入れられない', await throws(() => save(xst, M1, [{ key: 'no_such_key', amount: 1 }])))
ok('貼り付け：会社の読みかえが科目マスタの別名より先', parsePlPaste('水道\t5,000', undefined, [{ alias: '水道', account_key: 'utilities' }]).matched.utilities === 5000)

// ---------- RLS ----------
await as(XMAS)
ok('ほかの会社は変更の記録を読めない', (await q(`select id from pl_change_log where store_id in ($1,$2)`, [st, st2])).rows.length === 0 && (await q(`select id from pl_change_log`)).rows.length > 0)
await as(PART)
ok('アルバイトは変更の記録を読めない', (await q(`select id from pl_change_log`)).rows.length === 0)
await as(PART)
ok('アルバイトは記録の表に直接書けない', await throws(() => q(`insert into pl_change_log(store_id,month,field) values ($1,$2,'x')`, [st, M1])))
await as(LEA)
ok('内部の関数は直接呼べない', await throws(() => one(`select pl_put_line($1,$2,$3,$4,'rent',1,'manual')`, [Y, st, st, M1])))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
