// 予算管理の「1000行で数字が欠ける」の回帰（lib/fetch-all.ts）。
//  Supabase(PostgREST) は1回で最大1000行まで。全店×1か月の日ごとの行（例 40店×31日=1240行）を
//  1回で読むと黙って切れる → fetchAllRows で1000行ずつ全部読めば、合計がDBの合計とぴったり同じになる。
//  ここでは PostgREST のかわりに「1回で最大1000行（並び＋range）」をそのまままねる。データは架空・日付は1年以上先。
import { PGlite } from '@electric-sql/pglite'
const LIB = new URL('../../../lib/fetch-all.ts', import.meta.url).pathname
const { fetchAllRows, PAGE_ROWS } = await import(LIB)
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }

await db.exec(`create table store_daily_sales(id uuid primary key default gen_random_uuid(), store_id int not null, business_date date not null, net_sales numeric, guests int, unique(store_id,business_date));`)
await db.exec(`insert into store_daily_sales(store_id,business_date,net_sales,guests)
  select s, d::date, (s*1000 + extract(day from d))::numeric, s + extract(day from d)::int
  from generate_series(1,40) s, generate_series('2028-03-01'::date,'2028-03-31'::date,'1 day') d;`)
const total = await db.query(`select count(*)::int n, sum(net_sales)::bigint s, sum(guests)::bigint g from store_daily_sales`)
const { n: N, s: SUM, g: GUESTS } = total.rows[0]
ok('架空データ：40店×31日＝1240行（1000行をこえる）', N === 1240, String(N))

// PostgREST のまね：.order(...).range(from, to) ＝ 並べて from〜to。1回で最大1000行（max-rows）
const MAX_ROWS = 1000
const page = (from, to) => db.query(
  `select store_id, business_date, net_sales, guests from store_daily_sales order by store_id, business_date, id limit $1 offset $2`,
  [Math.min(to - from + 1, MAX_ROWS), from]).then((r) => ({ data: r.rows, error: null }))
const oneShot = () => db.query(`select store_id, net_sales, guests from store_daily_sales order by store_id, business_date, id limit ${MAX_ROWS}`).then((r) => r.rows)

// 前のやり方（1回だけ）：1000行で切れて数字が欠ける
const before = await oneShot()
const sumOf = (rows) => rows.reduce((a, r) => a + Number(r.net_sales), 0)
ok('前のやり方：1回で読むと1000行で切れる（欠ける＝直したバグ）', before.length === 1000 && sumOf(before) < Number(SUM), `${before.length}行`)

// 直したあと：1000行ずつ全部読む
const all = await fetchAllRows(page)
ok('fetchAllRows：1240行ぜんぶ読める', all.length === 1240, String(all.length))
ok('fetchAllRows：売上の合計＝DBの合計', sumOf(all) === Number(SUM), `${sumOf(all)} / ${SUM}`)
ok('fetchAllRows：客数の合計＝DBの合計', all.reduce((a, r) => a + Number(r.guests), 0) === Number(GUESTS))
const byStore = new Map(); for (const r of all) byStore.set(r.store_id, (byStore.get(r.store_id) ?? 0) + Number(r.net_sales))
const exp40 = (await db.query(`select sum(net_sales)::bigint s from store_daily_sales where store_id=40`)).rows[0].s
ok('fetchAllRows：最後の店（40店目）の合計も正しい', byStore.get(40) === Number(exp40), `${byStore.get(40)} / ${exp40}`)
const keys = new Set(all.map((r) => `${r.store_id}|${r.business_date}`))
ok('fetchAllRows：重なり・抜けがない（店×日が全部ちがう）', keys.size === 1240)

// ちょうど1000行・0行・小さいページでも正しく止まる
await db.exec(`delete from store_daily_sales where store_id > 33 or (store_id = 33 and extract(day from business_date) > 8)`)
const n1000 = (await db.query(`select count(*)::int n from store_daily_sales`)).rows[0].n
const exact = await fetchAllRows(page)
ok('ちょうど1000行：1000行で止まる', n1000 === 1000 && exact.length === 1000, `${n1000}/${exact.length}`)
const small = await fetchAllRows(page, 7)
ok('小さいページ（7行ずつ）でも全部読める', small.length === 1000)
await db.exec(`delete from store_daily_sales`)
ok('0行：空で返る', (await fetchAllRows(page)).length === 0)
let threw = false
try { await fetchAllRows(async () => ({ data: null, error: new Error('x') })) } catch { threw = true }
ok('エラーは隠さずに投げる（欠けた数字を出さない）', threw)
ok('1ページは1000行', PAGE_ROWS === 1000)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
