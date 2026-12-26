// 採用した子をニックネームで登録する（recruit-nickname）の回帰。人・店はすべて架空。日付は1年以上先。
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
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub, aal: 'aal1', role: 'authenticated' })])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (fn) => { try { await fn(); return false } catch { return true } }
const as = async (who) => { await role('authenticated'); await claims(who.u) }
const pg = async () => { await role('postgres'); await claims(null) }

// 会社Y と 会社X
const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'rn-x','会社X','active')`, [X])
async function org(t, tag) {
  const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,$2,'own') returning id`, [t, 'C' + tag])).id
  const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [t])).id
  const area = (await one(`insert into areas(tenant_id,name) values ($1,'A') returning id`, [t])).id
  return (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,'テスト店A',$3,$4,$5,'direct') returning id`, [t, tag + '01', brand, comp, area])).id
}
const stA = await org(Y, 'Y'), stX = await org(X, 'X')
await q(`insert into code_sequences(tenant_id,kind,prefix,width,next_seq) values ($1,'part_time','XA',5,1) on conflict do nothing`, [X])
async function person(t, code, name, roleName, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$3,'active',$4,current_date) returning id`, [t, code, name, u])).id
  if (roleName) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, roleName === 'MAS' ? 'all' : 'store', roleName === 'MAS' ? null : store])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const MAS = await person(Y, 'Y90001', 'テスト本部', 'MAS', null)
const LEA = await person(Y, 'Y90002', 'テスト店長', 'LEA', stA)
const KIKU = await person(Y, 'YA90001', 'きく', 'PART', stA)  // すでに店にいる「きく」さん
const XMAS = await person(X, 'X90001', 'ほかの本部', 'MAS', null)
const iv = (await one(`insert into interviewers(tenant_id,display_name) values ($1,'テスト面接官') returning id`, [Y])).id
// 応募はテストの準備なので postgres で入れて、元の役に戻す
const app = async (t, name, store) => {
  const r = (await one(`select current_setting('role') r`)).r
  await role('postgres')
  const id = (await one(`insert into applications(tenant_id,store_id,applicant_name,interview_on) values ($1,$2,$3,'2028-04-01') returning id`, [t, store, name])).id
  await role(r === 'none' ? 'postgres' : r)
  return id
}

// ---------- ニックネームで採用 ----------
const a1 = await app(Y, 'テスト 太郎', stA)
await as(MAS)
const p1 = (await one(`select decide_application($1,'hired',$2,'  たろ  ') pid`, [a1, iv])).pid
await pg()
const pe1 = await one(`select display_name, employee_code from people where id=$1`, [p1])
ok('display_name がニックネームになる（前後の空白は取る）', pe1.display_name === 'たろ', pe1.display_name)
ok('YA番号ができる', /^YA\d{5}$/.test(pe1.employee_code), pe1.employee_code)
ok('本名は people_private.legal_name に入る', (await one(`select legal_name from people_private where person_id=$1`, [p1])).legal_name === 'テスト 太郎')
ok('応募に hired_nickname が残る', (await one(`select hired_nickname from applications where id=$1`, [a1])).hired_nickname === 'たろ')
ok('所属店も入る', !!(await one(`select 1 x from assignments where person_id=$1 and store_id=$2`, [p1, stA])))

// ---------- 古い呼び方（p_nickname なし）----------
const a2 = await app(Y, 'テスト 花子', stA)
await as(MAS)
const p2 = (await one(`select decide_application($1,'hired',$2) pid`, [a2, iv])).pid
await pg()
ok('古い呼び方でも動く（今までどおり氏名で入る）', (await one(`select display_name from people where id=$1`, [p2])).display_name === 'テスト 花子')
ok('古い呼び方では people_private を作らない', !(await one(`select 1 x from people_private where person_id=$1`, [p2])))
const a2b = await app(Y, 'テスト 次郎', stA)
await as(MAS)
const p2b = (await one(`select hire_applicant($1) pid`, [a2b])).pid
ok('hire_applicant の1つ引数の呼び方も動く', !!p2b)

// ---------- 長さ ----------
const a3 = await app(Y, 'テスト 三郎', stA)
ok('13文字以上はエラー', await throws(() => one(`select decide_application($1,'hired',$2,'あいうえおかきくけこさしす')`, [a3, iv])))
await pg(); ok('エラーのときは採用されない', (await one(`select status from applications where id=$1`, [a3])).status === 'applied'); await as(MAS)

// ---------- 同じ店に同じニックネーム ----------
const a4 = await app(Y, 'テスト 菊子', stA)
const cf = (await one(`select recruit_nickname_conflicts($1,'きく') j`, [a4])).j
ok('同じ店に同じニックネームがいたら注意の情報が返る', cf.count === 1 && cf.store_name === 'テスト店A', JSON.stringify(cf))
ok('ちがう名前なら 0', (await one(`select recruit_nickname_conflicts($1,'きく(A)') j`, [a4])).j.count === 0)
const p4 = (await one(`select decide_application($1,'hired',$2,'きく') pid`, [a4, iv])).pid
ok('注意があっても採用は止まらない', !!p4)

// ---------- ほかの会社 ----------
const ax = await app(X, 'ほかの会社の応募', stX)
await as(MAS)
ok('ほかの会社の応募は採用できない', await throws(() => one(`select decide_application($1,'hired',$2,'x')`, [ax, iv])))
await as(XMAS)
ok('ほかの会社の面接官では合否を決められない', await throws(() => one(`select decide_application($1,'hired',$2,'x')`, [ax, iv])))
await pg(); const a5 = await app(Y, 'テスト 四郎', stA)
await as(LEA)
ok('採用部・本部でない人は合否を決められない', await throws(() => one(`select decide_application($1,'hired',$2,'x')`, [a5, iv])))

// ---------- 本名のままの人の一覧と直し ----------
await as(LEA)
ok('一覧は本部以外は見られない', await throws(() => q(`select * from recruit_legal_name_people()`)))
ok('直すのも本部以外はできない', await throws(() => one(`select recruit_set_hired_nickname($1,'はな')`, [p2])))
await as(MAS)
const list = (await q(`select * from recruit_legal_name_people()`)).rows
ok('一覧に本名のまま入った人が出る（2人）', list.length === 2 && list.some(r => r.person_id === p2) && list.some(r => r.person_id === p2b), String(list.length))
ok('ニックネームで入った人は出ない', !list.some(r => r.person_id === p1))
await one(`select recruit_set_hired_nickname($1,'はな')`, [p2])
await pg()
ok('直すと名簿の名前がニックネームになる', (await one(`select display_name from people where id=$1`, [p2])).display_name === 'はな')
ok('直すと本名が people_private に移る', (await one(`select legal_name from people_private where person_id=$1`, [p2])).legal_name === 'テスト 花子')
const lg = await one(`select field, old_value, new_value from people_admin_log where person_id=$1 order by changed_at desc limit 1`, [p2])
ok('直した記録が残る（本名は記録に書かない）', lg.field === 'ニックネーム' && lg.new_value === 'はな' && !String(lg.old_value).includes('花子'))
await q(`insert into people_private(person_id,tenant_id,legal_name) values ($1,$2,'本人が入れた本名')`, [p2b, Y])
await as(MAS); await one(`select recruit_set_hired_nickname($1,'じろ')`, [p2b]); await pg()
ok('本名がすでにあれば上書きしない（空のときだけ）', (await one(`select legal_name from people_private where person_id=$1`, [p2b])).legal_name === '本人が入れた本名')
await as(MAS)
ok('直したら一覧から消える', (await q(`select * from recruit_legal_name_people()`)).rows.length === 0)
ok('採用から入っていない人は直せない', await throws(() => one(`select recruit_set_hired_nickname($1,'x')`, [KIKU.p])))
await as(XMAS)
ok('ほかの会社の本部は、こちらの人を直せない', await throws(() => one(`select recruit_set_hired_nickname($1,'x')`, [p1])))
await pg()

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
