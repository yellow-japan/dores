// 画面の枠の下準備 my_shell_context()（速さと見やすさ v2）の回帰。
//  ・自分の分だけが返る ・ほかの運営の人の入室が出ない ・別の会社の情報が出ない
//  ・アルバイト・社員・本部・運営で、今ある関数（am_i_part・can_use_tasks・current_*）と同じ答え
//  ・関数がないとき（SQL の Run 前）は null を返す＝画面は今までのやり方に戻る（lib/shell-context-core.ts）
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const LIB = new URL('../../../lib/shell-context-core.ts', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
const Z = '0000ffff-0000-0000-0000-0000000000f2'
const db = new PGlite(); let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
await db.exec(`create role anon;create role authenticated;create role service_role;grant anon to postgres;grant authenticated to postgres;grant service_role to postgres;create schema if not exists auth;create table if not exists auth.users(id uuid primary key,email text);create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;create schema if not exists storage;create table if not exists storage.buckets(id text primary key,name text,public boolean default false);create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q = (s, p = []) => db.query(s, p); const one = async (s, p = []) => (await q(s, p)).rows[0]
const claims = async (sub, aal = 'aal1') => q(`select set_config('request.jwt.claims',$1,false)`, [sub ? JSON.stringify({ sub, aal, role: 'authenticated' }) : ''])
const role = async (r) => q(`select set_config('role',$1,false)`, [r])
const uid = async () => (await one(`select gen_random_uuid() id`)).id

// --- 会社Y：店A・店B ---
await q(`update tenants set display_name='テスト会社Y' where id=$1`, [Y])
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (t, code, name, b = brand, c = comp, a = area1) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type,status) values ($1,$2,$3,$4,$5,$6,'direct','open') returning id`, [t, code, name, b, c, a])).id
const A = await mkStore(Y, 'S001', 'テスト店A'); const B = await mkStore(Y, 'S002', 'テスト店B')
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,use_timecard) values ($1,$2,true,true)`, [A, Y])

const mkPerson = async (t, code, name, roleName, store, kind) => {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, `${code}@x`])
  const id = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$3,'active',$4,current_date) returning id`, [t, code, name, u])).id
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, id, store])
  if (roleName) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, id, roleName, roleName === 'MAS' ? 'all' : 'store', roleName === 'MAS' ? null : store])
  if (kind) await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, id, kind])
  return { id, u }
}
const mas = await mkPerson(Y, 'Y90001', 'テスト本部', 'MAS', null, 'employee')
const mem = await mkPerson(Y, 'Y90002', 'テスト社員', 'MEM', A, 'employee')
const part = await mkPerson(Y, 'YA90003', 'テストバイト', 'PART', B, 'part_time')
const op1 = await mkPerson(Y, 'Y90004', 'テスト運営一', 'MAS', null, 'employee')
const op2 = await mkPerson(Y, 'Y90005', 'テスト運営二', 'MAS', null, 'employee')

// --- 別会社Z ---
await q(`insert into tenants(id,slug,display_name,status) values ($1,'z-co','テスト会社Z','active')`, [Z])
await one(`insert into companies(tenant_id,name,company_type) values ($1,'CZ','own') returning id`, [Z])
const brandZ = (await one(`insert into brands(tenant_id,name) values ($1,'BZ') returning id`, [Z])).id
const compZ = (await one(`select id from companies where tenant_id=$1`, [Z])).id
const areaZ = (await one(`insert into areas(tenant_id,name) values ($1,'AZ') returning id`, [Z])).id
const SZ = await mkStore(Z, 'Z001', 'テストZ店', brandZ, compZ, areaZ)
const masZ = await mkPerson(Z, 'Z90001', 'テストZ本部', 'MAS', SZ, 'employee')

// 運営2人。運営二だけが会社Zに入っている（開いている入室記録）。運営一は入っていない。
await q(`insert into platform_admins(person_id) values ($1),($2)`, [op1.id, op2.id])
await q(`insert into company_access_sessions(person_id,target_tenant_id,reason) values ($1,$2,'テスト')`, [op2.id, Z])

await role('authenticated')
const ctxOf = async (who, aal) => { await claims(who?.u ?? null, aal); return one(`select * from my_shell_context()`) }
// 今ある関数・今までの layout の問い合わせで出していた答え
const legacy = async (who, aal) => {
  await claims(who?.u ?? null, aal)
  const r = await one(`select current_person_id() pid, am_i_part() part, can_use_tasks() tasks, current_tenant_id() home, current_acting_tenant_id() acting`)
  const st = r.pid ? await one(`select s.name from assignments a join stores s on s.id=a.store_id where a.person_id=$1 and a.end_on is null and a.assignment_type='primary' and a.store_id is not null limit 1`, [r.pid]) : null
  return { ...r, store: st?.name ?? null }
}

// 1) 自分の分だけ ＋ 4) 今ある関数と同じ答え（本部・社員・アルバイト・運営）
for (const [label, who] of [['本部', mas], ['社員', mem], ['アルバイト', part], ['運営一', op1]]) {
  const c = await ctxOf(who); const l = await legacy(who)
  ok(`${label}：自分の person が返る`, c.person_id === who.id)
  ok(`${label}：アルバイトか＝am_i_part と同じ`, c.is_part === (l.part === true), `${c.is_part}/${l.part}`)
  ok(`${label}：タスクが使えるか＝can_use_tasks と同じ`, c.can_use_tasks === (l.tasks === true), `${c.can_use_tasks}/${l.tasks}`)
  ok(`${label}：所属の会社・今見ている会社＝current_* と同じ`, c.home_tenant_id === l.home && c.acting_tenant_id === l.acting)
  ok(`${label}：店の名前＝今までの問い合わせと同じ`, (c.store_name ?? null) === l.store, `${c.store_name}/${l.store}`)
  ok(`${label}：会社名は会社Y`, c.company_name === 'テスト会社Y')
}
let c = await ctxOf(mem)
ok('社員：店Aのシフト・打刻がオン', c.use_shifts === true && c.use_timecard === true && c.shift_store_id === A)
c = await ctxOf(part)
ok('アルバイト：店Bは設定なし＝シフト・打刻はオフ', c.use_shifts === false && c.use_timecard === false && c.shift_store_id === B)
ok('アルバイト：区分アルバイト', c.is_part === true)

// 2) ほかの運営の人の入室が出ない
c = await ctxOf(op1)
ok('運営一：運営二の入室（会社Z）は出ない', c.ops_session_id === null && c.ops_company_name === null)
// 参考：今までの layout の問い合わせ（person で絞らない）は、運営一にも運営二の入室を返していた
await claims(op1.u)
const oldQ = await one(`select s.id, s.target_tenant_id from company_access_sessions s where s.exited_at is null order by s.entered_at desc limit 1`)
ok('参考：今までの問い合わせは運営一にも運営二の入室を返していた（直したバグ）', oldQ?.target_tenant_id === Z)
c = await ctxOf(op2)
ok('運営二：自分の入室（会社Z）が出る', c.ops_session_id != null && c.ops_company_name === 'テスト会社Z')
ok('運営二：2段階認証なし＝今見ている会社は所属のまま（会社Zの名前・背景は出ない）', c.acting_tenant_id === Y && c.company_name === 'テスト会社Y')

// 3) 別の会社の情報が出ない
c = await ctxOf(masZ)
ok('会社Zの本部：会社Z・自分だけ', c.person_id === masZ.id && c.company_name === 'テスト会社Z' && c.home_tenant_id === Z)
ok('会社Zの本部：会社Yの店名は出ない', c.store_name === 'テストZ店')
const n = (await one(`select count(*)::int n from my_shell_context()`)).n
ok('1行だけ返る', n === 1)

// 未ログイン：だれの情報も出ない
c = await ctxOf(null)
ok('未ログイン：person なし・すべてオフ', c.person_id === null && c.is_part === false && c.can_use_tasks === false && c.ops_session_id === null && c.store_name === null)

// 5) 関数がないとき（画面側）：fetchShellContext は null を返す＝今までのやり方に戻る
const { fetchShellContext, toShellContext } = await import(LIB)
const missing = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function my_shell_context' } }) }
ok('画面：関数がないと null（今までのやり方へ）', (await fetchShellContext(missing)) === null)
const throws = { rpc: async () => { throw new Error('network') } }
ok('画面：失敗しても null（画面は開く）', (await fetchShellContext(throws)) === null)
await claims(mem.u)
const row = await one(`select * from my_shell_context()`)
const shaped = await fetchShellContext({ rpc: async () => ({ data: [row], error: null }) })
ok('画面：関数があれば形をそろえて返す', shaped?.personId === mem.id && shaped?.useShifts === true && shaped?.ops === null)
ok('画面：行がないと null', toShellContext(undefined) === null)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
