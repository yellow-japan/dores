// ライブラリー ①（library-1）の回帰。人・店・料理はすべて架空。日付は1年以上先。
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
const throws = async (fn) => { try { await fn(); return false } catch { return true } }
const as = async (who) => { await role('authenticated'); await claims(who.u) }
const pg = async () => { await role('postgres'); await claims(null) }

// 会社Y（yellow）と会社X
const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'lib-x','会社X','active')`, [X])
async function org(t, tag) {
  const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,$2,'own') returning id`, [t, 'C' + tag])).id
  const brand = (await one(`insert into brands(tenant_id,name) values ($1,$2) returning id`, [t, 'B' + tag])).id
  const brand2 = (await one(`insert into brands(tenant_id,name) values ($1,$2) returning id`, [t, 'B2' + tag])).id
  const area = (await one(`insert into areas(tenant_id,name) values ($1,'A') returning id`, [t])).id
  const mk = async (code, name, b) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [t, code, name, b, comp, area])).id
  return { comp, brand, brand2, stA: await mk(tag + '01', 'テスト店A', brand), stB: await mk(tag + '02', 'テスト店B', brand2) }
}
const OY = await org(Y, 'Y'), OX = await org(X, 'X')
async function person(t, code, roleName, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [t, code, u])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const MAS = await person(Y, 'テスト本部', 'MAS', 'all', null, null)
const LEA = await person(Y, 'テスト店長', 'LEA', 'store', OY.stA, OY.stA)
const PART = await person(Y, 'テスト太郎', 'PART', 'store', OY.stA, OY.stA)
const PARTB = await person(Y, 'テスト花子', 'PART', 'store', OY.stB, OY.stB)
const XMAS = await person(X, 'ほかの本部', 'MAS', 'all', null, null)
// ランク（アルバイト用の段階：下→上）
const rk1 = (await one(`insert into ranks(tenant_id,name,sort_order,kind) values ($1,'テストランク1',1,'part') returning id`, [Y])).id
const rk2 = (await one(`insert into ranks(tenant_id,name,sort_order,kind) values ($1,'テストランク2',2,'part') returning id`, [Y])).id
await q(`insert into rank_history(tenant_id,person_id,rank_id,achieved_on) values ($1,$2,$3,'2027-01-01'),($1,$4,$5,'2027-01-01')`, [Y, PART.p, rk1, PARTB.p, rk2])

// ---------- 最初の区分 ----------
const cats = (await q(`select name, parent_id, default_audience from library_categories where tenant_id=$1 order by parent_id nulls first, sort_order`, [Y])).rows
ok('yellow に大区分7つ（レシピ〜動画）', cats.filter(c => !c.parent_id).map(c => c.name).join(',') === 'レシピ,バイブル,サービス,空気づくり,チームワーク,経営,動画')
ok('レシピに小区分5つ', cats.filter(c => c.parent_id).length === 5)
ok('経営の見せる人は社員だけ', cats.find(c => c.name === '経営').default_audience.who === 'staff')
ok('ほかの会社には区分を入れない', Number((await one(`select count(*) c from library_categories where tenant_id=$1`, [X])).c) === 0)
ok('機能 library は開発中', (await one(`select stage from features where key='library'`)).stage === 'developing')
const recipe = (await one(`select id from library_categories where tenant_id=$1 and name='レシピ'`, [Y])).id
const biz = (await one(`select id from library_categories where tenant_id=$1 and name='経営'`, [Y])).id
const sub = async (n) => (await one(`select id from library_categories where tenant_id=$1 and name=$2`, [Y, n])).id
const omu = await sub('オムライス'), yo = await sub('洋食'), shi = await sub('仕込み')

// ---------- 作る（本部だけ） ----------
const blocks = JSON.stringify([
  { id: 'b1', type: 'caution', level: 'allergy', text: '卵・乳' },
  { id: 'b2', type: 'ingredients', servings: 2, items: [{ name: 'テストの卵', qty: 3, unit: '個' }, { name: '塩', qty: null, unit: '少々' }] },
  { id: 'b3', type: 'steps', items: [{ text: 'テストの卵をよく溶く', tip: '泡立てすぎない' }, { text: 'フライパンで半熟にする' }] },
])
const save = (id, cat, title, aud, subs, opts = {}) => one(`select library_save_page($1,$2,'recipe',$3,'ひとこと',$4::jsonb,$5,$6::jsonb,$7,false,$8::uuid[],null) id`,
  [id, cat, title, opts.blocks ?? blocks, opts.tags ?? ['定番'], JSON.stringify(aud), opts.read ?? true, subs])
await as(PART)
ok('アルバイトはページを作れない', await throws(() => save(null, recipe, 'テスト', { who: 'all' }, [])))
await as(LEA)
ok('店長もページを作れない（①は本部だけ）', await throws(() => save(null, recipe, 'テスト', { who: 'all' }, [])))
ok('店長は区分を足せない', await throws(() => one(`select library_save_category(null,null,'衛生',null,null,null)`)))
await as(MAS)
const pOmu = (await save(null, recipe, 'テストのオムライス', { who: 'all', where: 'all' }, [omu, yo])).id
ok('本部はページを作れる', !!pOmu)
ok('小区分3つはエラー', await throws(() => save(null, recipe, 'x', { who: 'all' }, [omu, yo, shi])))
ok('ほかの大区分の小区分は入れられない', await throws(() => save(null, biz, 'x', { who: 'all' }, [omu])))
const plain = (await one(`select plain_text from library_pages where id=$1`, [pOmu])).plain_text
ok('plain_text に材料・手順・注意の文字が入る（記号は入らない）', plain.includes('テストの卵') && plain.includes('半熟') && plain.includes('卵・乳') && !plain.includes('ingredients'), plain)

// ---------- 下書きは作った人と本部だけ ----------
await as(LEA)
ok('下書きは店長に見えない（一覧）', (await q(`select * from library_list_pages(null,null,null,true,100)`)).rows.length === 0)
ok('下書きは店長に見えない（ページ）', (await one(`select library_get_page($1) j`, [pOmu])).j === null)
await as(MAS)
ok('本部は下書きを一覧で見られる', (await q(`select * from library_list_pages(null,null,null,true,100)`)).rows.some(r => r.id === pOmu))

// ---------- 公開と版 ----------
ok('公開すると v1', Number((await one(`select library_publish_page($1,null) v`, [pOmu])).v) === 1)
await save(pOmu, recipe, 'テストのオムライス（改）', { who: 'all', where: 'all' }, [omu])
await as(PART)
const g1 = (await one(`select library_get_page($1) j`, [pOmu])).j
ok('直しても公開するまでは、みんなは前の中身', g1.title === 'テストのオムライス' && g1.version === 1)
await as(MAS)
ok('公開し直すと v2', Number((await one(`select library_publish_page($1,'塩を少々に') v`, [pOmu])).v) === 2)
await pg()
const vs = (await q(`select version, title from library_page_versions where page_id=$1 order by version`, [pOmu])).rows
ok('前の版（v1）が残る', vs.length === 2 && vs[0].title === 'テストのオムライス' && vs[1].title === 'テストのオムライス（改）')

// ---------- 見せる人 ----------
await as(MAS)
const pStaff = (await save(null, biz, 'テストの数字の見方', { who: 'staff', where: 'all' }, [], { tags: ['数字'] })).id
await one(`select library_publish_page($1,null)`, [pStaff])
const pRank = (await save(null, recipe, 'テストのソース（ランク2以上）', { who: 'rank', rank_id: rk2, where: 'all' }, [])).id
await one(`select library_publish_page($1,null)`, [pRank])
const pStore = (await save(null, recipe, 'テスト店Bだけのドリンク', { who: 'all', where: 'stores', store_ids: [OY.stB] }, [])).id
await one(`select library_publish_page($1,null)`, [pStore])
const pBrand = (await save(null, recipe, 'テストB2業態の仕込み', { who: 'all', where: 'brands', brand_ids: [OY.brand2] }, [])).id
await one(`select library_publish_page($1,null)`, [pBrand])
const list = async () => (await q(`select id from library_list_pages(null,null,null,false,100)`)).rows.map(r => r.id)
await as(PART)
let l = await list()
ok('アルバイトに「社員だけ」は一覧に出ない', !l.includes(pStaff))
ok('アルバイトに「社員だけ」はページも見えない', (await one(`select library_get_page($1) j`, [pStaff])).j === null)
ok('アルバイトに「社員だけ」は検索にも出ない', (await q(`select * from library_search('数字の見方')`)).rows.length === 0)
ok('ランクが足りない人には出ない', !l.includes(pRank))
ok('ほかの店の人には「店をえらぶ」が出ない', !l.includes(pStore))
ok('ちがう業態の人には出ない', !l.includes(pBrand))
ok('全員向けは出る', l.includes(pOmu))
await as(PARTB)
l = await list()
ok('ランクが足りる人には出る', l.includes(pRank))
ok('えらんだ店の人には出る', l.includes(pStore))
ok('えらんだ業態の人には出る', l.includes(pBrand))
await as(LEA)
ok('社員には「社員だけ」が出る', (await list()).includes(pStaff))
ok('社員は検索でも見つかる', (await q(`select * from library_search('数字の見方')`)).rows.some(r => r.id === pStaff))
await as(PART)
ok('RLS：アルバイトは表を直接読んでも「社員だけ」が見えない', (await q(`select id from library_pages where id=$1`, [pStaff])).rows.length === 0)
ok('RLS：版の表も見えない', (await q(`select id from library_page_versions where page_id=$1`, [pStaff])).rows.length === 0)
await q(`update library_pages set title='x' where id=$1`, [pOmu]).catch(() => {})
await pg(); ok('表に直接書けない（RLS に書く決まりがない）', (await one(`select title from library_pages where id=$1`, [pOmu])).title !== 'x'); await as(PART)

// ---------- 検索（plain_text・タグ・小区分） ----------
ok('plain_text で検索できる（手順の文字）', (await q(`select * from library_search('半熟')`)).rows.some(r => r.id === pOmu))
ok('タグで検索できる', (await q(`select * from library_list_pages(null,null,'定番',false,100)`)).rows.some(r => r.id === pOmu))
ok('小区分でしぼれる', (await q(`select id from library_list_pages($1,$2,null,false,100)`, [recipe, omu])).rows.map(r => r.id).join() === pOmu)

// ---------- 読みました ----------
const unread1 = (await q(`select id from library_unread(20)`)).rows.map(r => r.id)
ok('読みましたを求めるページが「まだ読んでいない」に出る', unread1.includes(pOmu))
await one(`select library_mark_read($1)`, [pOmu]); await one(`select library_mark_read($1)`, [pOmu])
await pg()
ok('同じ版で2回押しても記録は1回', Number((await one(`select count(*) c from library_reads where page_id=$1 and person_id=$2`, [pOmu, PART.p])).c) === 1)
await as(PART)
ok('読んだら「まだ読んでいない」から消える', !(await q(`select id from library_unread(20)`)).rows.some(r => r.id === pOmu))
ok('見られないページは読みましたにできない', await throws(() => one(`select library_mark_read($1)`, [pStaff])))
await as(MAS); await save(pOmu, recipe, 'テストのオムライス（v3）', { who: 'all', where: 'all' }, [omu]); await one(`select library_publish_page($1,null)`, [pOmu])
await as(PART)
ok('新しい版になると、また「まだ読んでいない」に出る', (await q(`select id from library_unread(20)`)).rows.some(r => r.id === pOmu))

// ---------- 区分 ----------
await as(MAS)
const hy = (await one(`select library_save_category(null,null,'テスト衛生',null,false,'blank') id`)).id
ok('本部は大区分を足せる', !!hy)
const hs = (await one(`select library_save_category(null,$1,'テスト手洗い',null,null,null) id`, [hy])).id
ok('小区分を足せる', !!hs)
await one(`select library_move_category($1,-1)`, [hy])
const order = (await q(`select name from library_categories_list(false) where parent_id is null`)).rows.map(r => r.name)
ok('並べかえ（1つ上へ）', order.indexOf('テスト衛生') === order.length - 2, order.join(','))
await one(`select library_archive_category($1,true)`, [hy])
await as(LEA)
ok('しまった区分は一覧から消える', !(await q(`select name from library_categories_list(false)`)).rows.some(r => r.name === 'テスト衛生'))
const cnt = (await q(`select name, page_count from library_categories_list(false) where name='レシピ'`)).rows[0]
ok('区分の数は見られるページだけ数える（店長はレシピ1つ）', cnt.page_count === 1, JSON.stringify(cnt))

// ---------- ほかの会社 ----------
await as(XMAS)
ok('ほかの会社の本部に、こちらのページは見えない', (await q(`select * from library_list_pages(null,null,null,true,100)`)).rows.length === 0)
ok('ほかの会社のページは get でも null', (await one(`select library_get_page($1) j`, [pOmu])).j === null)
ok('ほかの会社の区分は見えない', (await q(`select * from library_categories_list(true)`)).rows.length === 0)
ok('ほかの会社の区分には書けない', await throws(() => save(null, recipe, 'x', { who: 'all' }, [])))
ok('ほかの会社のページは公開できない', await throws(() => one(`select library_publish_page($1,null)`, [pOmu])))
ok('ほかの会社の区分はしまえない', await throws(() => one(`select library_archive_category($1,true)`, [recipe])))
ok('RLS：ほかの会社の区分は表でも見えない', (await q(`select id from library_categories`)).rows.length === 0)

// ---------- 写真のポリシー ----------
await pg()
await db.exec(`grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated`)
await q(`insert into storage.objects(bucket_id,name) values ('library',$1),('library',$2)`, [`${Y}/${pStaff}/a.jpg`, `${Y}/${pOmu}/b.jpg`])
await as(PART)
const files = (await q(`select name from storage.objects where bucket_id='library'`)).rows.map(r => r.name)
ok('写真：見られないページの写真は見えない・見られるページは見える', !files.some(n => n.includes(pStaff)) && files.some(n => n.includes(pOmu)))
ok('写真：アルバイトは入れられない', await throws(() => q(`insert into storage.objects(bucket_id,name) values ('library',$1)`, [`${Y}/${pOmu}/c.jpg`])))
await pg()

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
