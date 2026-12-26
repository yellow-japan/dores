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
const T2 = '0000ffff-0000-0000-0000-0000000000b2'
const mkStore = async (tenant, code, name) => {
  const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C'||$2,'own') returning id`, [tenant, code])).id
  const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B'||$2) returning id`, [tenant, code])).id
  return (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,operation_type) values ($1,$2,$3,$4,$5,'direct') returning id`, [tenant, code, name, brand, comp])).id
}
await q(`insert into tenants(id,slug,display_name) values ($1,'test-b2','テスト株式会社B2') on conflict do nothing`, [T2])
const A = await mkStore(Y, 'S001', 'テスト店A'), B2 = await mkStore(T2, 'S901', 'B社の店')
const mkPerson = async (tenant, code, name, store) => {
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,$2,$3,'active',current_date) returning id`, [tenant, code, name])).id
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [tenant, p, store])
  return p
}
// 本部（ログインあり）・店長（本部ではない）
const mkUser = async (tenant, code, role, store) => { const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@example.test']); const p = await mkPerson(tenant, code, code, store); await q(`update people set auth_user_id=$1 where id=$2`, [u, p]); await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [tenant, p, role, role === 'MAS' ? 'all' : 'store', role === 'MAS' ? null : store]); return u }
const uMas = await mkUser(Y, '本部A', 'MAS', null), uLea = await mkUser(Y, '店長A', 'LEA', A)
// 本物（手で登録・ポータル番号なし）と重複（取り込み・ポータル番号あり・登録リンクあり）
const KEEP = await mkPerson(Y, 'Y90001', 'テスト太郎', A)
const DUP = await mkPerson(Y, 'Y90009', 'テスト太郎', A)
await q(`insert into person_codes(tenant_id,person_id,code,kind,status) values ($1,$2,'mem-test-1','legacy','past')`, [Y, DUP])
await q(`insert into registration_invites(tenant_id,person_id,token_hash,status,expires_at) values ($1,$2,'h-dup','active',now()+interval '14 days')`, [Y, DUP])
const OTHER = await mkPerson(T2, 'Y90001', 'テスト太郎', B2)
// データ：本物にも重複にも 2028-01-10 のシフト（ぶつかる）／重複だけに 2028-01-11 のシフト・日報・通知の設定
const sh = (p, d) => q(`insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work) values ($1,$2,$3,$4,'テスト太郎','[{"start":600,"end":900}]','store')`, [Y, A, d, p])
await sh(KEEP, '2028-01-10'); await sh(DUP, '2028-01-10'); await sh(DUP, '2028-01-11')
await q(`insert into daily_reports(tenant_id,person_id,store_id,report_date) values ($1,$2,$3,'2028-01-11')`, [Y, DUP, A])
await q(`insert into notification_prefs(person_id,type,enabled) values ($1,'shift_reminder',false)`, [DUP])
const cnt = async (sql, p = []) => Number((await one(sql, p)).n)

// 本部ではない人はまとめられない
await role('authenticated'); await claims(uLea)
let msg = ''; try { await one(`select merge_person($1,$2)`, [KEEP, DUP]) } catch (e) { msg = e.message }
ok('店長（本部ではない）はまとめられない', msg.includes('本部だけ'), msg)
msg = ''; try { await q(`select * from merge_person_preview($1,$2)`, [KEEP, DUP]) } catch (e) { msg = e.message }
ok('店長は確認画面の件数も見られない', msg.includes('本部だけ'), msg)

// 別の会社の人どうしはまとめられない
await claims(uMas)
msg = ''; try { await one(`select merge_person($1,$2)`, [KEEP, OTHER]) } catch (e) { msg = e.message }
ok('別の会社の人とはまとめられない', msg.includes('ほかの会社'), msg)

// 確認画面：何が何件移るか（まだ何も変わらない）
const pv = (await q(`select * from merge_person_preview($1,$2)`, [KEEP, DUP])).rows
const pvShift = pv.find((r) => r.what === 'shifts.person_id')
ok('確認画面：シフト2件・うち1件は同じ日なので移さない', pvShift?.n === 2 && (pvShift.note ?? '').includes('1件'), JSON.stringify(pvShift))
ok('確認画面：ポータルの番号・所属・登録リンクも出る', ['ポータルの番号', '所属', '登録リンク'].every((w) => pv.some((r) => r.what === w)))
await role('postgres'); ok('確認画面では何も変わらない', (await one(`select employment_status s from people where id=$1`, [DUP])).s === 'active'); await role('authenticated'); await claims(uMas)

// まとめる
const res = (await one(`select merge_person($1,$2,'テスト') r`, [KEEP, DUP])).r
await role('postgres')
ok('まとめた：重複は merged・merged_into＝本物', (await one(`select employment_status s, merged_into m from people where id=$1`, [DUP])).m === KEEP && (await one(`select employment_status s from people where id=$1`, [DUP])).s === 'merged')
ok('日報・通知の設定・ぶつからないシフトは本物へ移る', await cnt(`select count(*) n from daily_reports where person_id=$1`, [KEEP]) === 1 && await cnt(`select count(*) n from notification_prefs where person_id=$1`, [KEEP]) === 1 && await cnt(`select count(*) n from shifts where person_id=$1 and business_date='2028-01-11'`, [KEEP]) === 1)
ok('同じ日のシフトは移らずに重複の方に残る（一覧で返る）', await cnt(`select count(*) n from shifts where person_id=$1 and business_date='2028-01-10'`, [DUP]) === 1 && res.conflicts.some((c) => c.t === 'shifts'), JSON.stringify(res.conflicts))
ok('ポータルの番号は本物へ（次の取り込みで同じ人）', await cnt(`select count(*) n from person_codes where person_id=$1 and code='mem-test-1'`, [KEEP]) === 1)
ok('重複の所属は終わり・登録リンクは無効', await cnt(`select count(*) n from assignments where person_id=$1 and end_on is null`, [DUP]) === 0 && (await one(`select status s from registration_invites where token_hash='h-dup'`)).s === 'revoked')
ok('一覧・人数から消える（在籍の数・店の人数）', await cnt(`select count(*) n from people where tenant_id=$1 and display_name='テスト太郎' and employment_status not in ('resigned','merged')`, [Y]) === 1 && await cnt(`select count(*) n from assignments a where a.store_id=$1 and a.end_on is null and a.person_id in ($2,$3)`, [A, KEEP, DUP]) === 1)
await role('authenticated'); await claims(uMas)
ok('似ている人の注意（similar_people）にも出ない', (await q(`select * from similar_people('テスト太郎', $1)`, [A])).rows.every((r) => r.id !== DUP))
msg = ''; try { await one(`select merge_person($1,$2)`, [KEEP, DUP]) } catch (e) { msg = e.message }
ok('同じ組をもう一度はまとめられない', msg.includes('すでにまとめた'), msg)

// 元にもどす
const mid = res.merge_id
await role('authenticated'); await claims(uLea)
msg = ''; try { await one(`select unmerge_person($1)`, [mid]) } catch (e) { msg = e.message }
ok('店長は元にもどせない', msg.includes('本部だけ'), msg)
await claims(uMas); await one(`select unmerge_person($1)`, [mid])
await role('postgres')
ok('元にもどす：重複は active にもどる', (await one(`select employment_status s, merged_into m from people where id=$1`, [DUP])).s === 'active' && (await one(`select merged_into m from people where id=$1`, [DUP])).m === null)
ok('元にもどす：日報・通知の設定・シフトは重複へもどる', await cnt(`select count(*) n from daily_reports where person_id=$1`, [DUP]) === 1 && await cnt(`select count(*) n from notification_prefs where person_id=$1`, [DUP]) === 1 && await cnt(`select count(*) n from shifts where person_id=$1`, [DUP]) === 2 && await cnt(`select count(*) n from shifts where person_id=$1`, [KEEP]) === 1)
ok('元にもどす：ポータルの番号・所属・登録リンクももどる', await cnt(`select count(*) n from person_codes where person_id=$1 and code='mem-test-1'`, [DUP]) === 1 && await cnt(`select count(*) n from assignments where person_id=$1 and end_on is null`, [DUP]) === 1 && (await one(`select status s from registration_invites where token_hash='h-dup'`)).s === 'active')
await role('authenticated'); await claims(uMas)
msg = ''; try { await one(`select unmerge_person($1)`, [mid]) } catch (e) { msg = e.message }
ok('2回は元にもどせない', msg.includes('すでに元に'), msg)
// 重複の方だけがログインを持っているとき：ログインは本物へ移る
await role('postgres'); const uDup = await uid(); await q(`insert into auth.users(id,email) values ($1,'dup@example.test')`, [uDup]); await q(`update people set auth_user_id=$1 where id=$2`, [uDup, DUP])
await role('authenticated'); await claims(uMas); await one(`select merge_person($1,$2)`, [KEEP, DUP])
await role('postgres'); ok('重複だけ登録済み → ログインは本物へ移る', (await one(`select auth_user_id a from people where id=$1`, [KEEP])).a === uDup && (await one(`select auth_user_id a from people where id=$1`, [DUP])).a === null)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
