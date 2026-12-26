// 部署ページ v1（dept-page）の回帰。人・部署・店はすべて架空。日付は1年以上先。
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

const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'dp-x','会社X','active')`, [X])
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const area = (await one(`insert into areas(tenant_id,name) values ($1,'A') returning id`, [Y])).id
const st = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'DP01','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area])).id
async function person(t, code, roleName, scope, sid, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [t, code, u])).id
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, roleName, scope, sid])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,'2026-01-01')`, [t, p, roleName === 'PART' ? 'part_time' : 'employee'])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [t, p, store])
  return { u, p }
}
const MAS = await person(Y, 'テスト本部', 'MAS', 'all', null, null)
const LEAD = await person(Y, 'テスト責任者', 'MEM', 'store', st, st)
const MEMB = await person(Y, 'テスト部員', 'MEM', 'store', st, st)
const OTHER = await person(Y, 'テスト他部署', 'MEM', 'store', st, st)
const STAFF = await person(Y, 'テスト店の社員', 'MEM', 'store', st, st)
const PART = await person(Y, 'テスト太郎', 'PART', 'store', st, st)
const XMAS = await person(X, 'ほかの本部', 'MAS', 'all', null, null)

// 本部が部署を登録して、責任者とメンバーを決める
await as(MAS)
const D1 = (await one(`select register_department('テスト部署A',1) id`)).id
const D2 = (await one(`select register_department('テスト部署B',2) id`)).id
await one(`select set_department_lead($1,$2,true)`, [D1, LEAD.p])
await one(`select set_department_member($1,$2,true,'リーダー')`, [D1, MEMB.p])
await one(`select set_department_member($1,$2,true,null)`, [D2, OTHER.p])
await as(XMAS)
const DX = (await one(`select register_department('ほかの会社の部署',1) id`)).id
await pg()
ok('部署のメンバーは店の所属を残したまま兼務になる', (await one(`select assignment_type t from assignments where person_id=$1 and department_id=$2`, [MEMB.p, D1])).t === 'concurrent')
await as(LEAD)
ok('本部以外は部署のメンバーを変えられない', await throws(() => one(`select set_department_member($1,$2,true,null)`, [D1, STAFF.p])))

// ---------- 見られる人 ----------
const canView = async (who, d) => { await as(who); const r = (await one(`select can_view_department($1) v`, [d])).v; await pg(); return r }
ok('部署の人は見られる', await canView(MEMB, D1))
ok('責任者は見られる', await canView(LEAD, D1))
ok('本部は見られる', await canView(MAS, D1))
ok('ほかの部署の人は見られない', !(await canView(OTHER, D1)))
ok('店の社員は見られない', !(await canView(STAFF, D1)))
ok('アルバイトは見られない', !(await canView(PART, D1)))
ok('ほかの会社の本部は見られない', !(await canView(XMAS, D1)))
ok('ほかの会社の部署は、本部でも見えない', !(await canView(MAS, DX)))
const fns = [
  ['dept_page_summary', `select dept_page_summary($1)`], ['dept_members', `select * from dept_members($1)`],
  ['dept_task_todo', `select * from dept_task_todo($1,5)`], ['dept_ideas', `select * from dept_ideas($1,null)`],
  ['dept_meeting_summary', `select dept_meeting_summary($1)`], ['dept_upcoming_events', `select * from dept_upcoming_events($1,2)`],
]
for (const who of [OTHER, STAFF, PART]) {
  await as(who)
  let all = true
  for (const [, sql] of fns) if (!(await throws(() => q(sql, [D1])))) all = false
  ok(`${who === OTHER ? 'ほかの部署の人' : who === STAFF ? '店の社員' : 'アルバイト'}は、どの関数でも見られない`, all)
  ok(`${who === OTHER ? 'ほかの部署の人' : who === STAFF ? '店の社員' : 'アルバイト'}の「自分の部署」に出ない`, !(await q(`select id from my_departments()`)).rows.some(r => r.id === D1))
}
await as(MEMB)
ok('部署の人の「自分の部署」に出る', (await q(`select id from my_departments()`)).rows.map(r => r.id).join() === D1)
await as(MAS)
ok('本部の「自分の部署」には全部の部署（自社だけ）', (await q(`select id from my_departments()`)).rows.length === 2)
await as(XMAS)
ok('ほかの会社の本部には、こちらの部署は出ない', !(await q(`select id from my_departments()`)).rows.some(r => r.id === D1))
await pg()

// ---------- 部署の仕事の入口 ----------
await as(MEMB)
ok('部署の人は入口を足せない', await throws(() => one(`select dept_add_shortcut($1,'採用','recruiting','/recruiting')`, [D1])))
await as(LEAD)
const s1 = (await one(`select dept_add_shortcut($1,'採用','recruiting','/recruiting') id`, [D1])).id
const s2 = (await one(`select dept_add_shortcut($1,'部署の案','dept_ideas','/dept/x#ideas') id`, [D1])).id
ok('責任者は入口を足せる', !!s1 && !!s2)
ok('外のURLは入れられない', await throws(() => one(`select dept_add_shortcut($1,'外','x','https://example.com')`, [D1])))
await one(`select dept_move_shortcut($1,-1)`, [s2])
let sc = (await one(`select dept_page_summary($1) j`, [D1])).j.shortcuts
ok('責任者は並べかえられる', sc[0].id === s2 && sc[1].id === s1)
await as(MEMB)
ok('部署の人は並べかえられない', await throws(() => one(`select dept_move_shortcut($1,1)`, [s1])))
ok('部署の人は外せない', await throws(() => one(`select dept_remove_shortcut($1)`, [s1])))
await as(MAS)
await one(`select dept_remove_shortcut($1)`, [s1])
ok('本部は外せる', (await one(`select dept_page_summary($1) j`, [D1])).j.shortcuts.length === 1)
await as(STAFF)
ok('RLS：店の社員は入口の表を直接読んでも見えない', (await q(`select id from department_shortcuts`)).rows.length === 0)

// ---------- 部署の案 ----------
await as(MEMB)
const i1 = (await one(`select dept_add_idea($1,'テストの新メニュー案','冬の煮込み') id`, [D1])).id
const i2 = (await one(`select dept_add_idea($1,'テストの見送る案','') id`, [D1])).id
ok('部署の人は案を出せる', !!i1 && !!i2)
await one(`select dept_comment_idea($1,'いいと思います')`, [i1])
ok('部署の人はコメントできる', (await q(`select * from dept_ideas($1,'open')`, [D1])).rows.find(r => r.id === i1).comments.length === 1)
ok('部署の人は決められない', await throws(() => one(`select dept_decide_idea($1,false,null,null)`, [i1])))
ok('部署の人は見送れない', await throws(() => one(`select dept_pass_idea($1,'理由')`, [i2])))
await as(OTHER)
ok('ほかの部署の人は案を出せない', await throws(() => one(`select dept_add_idea($1,'x','')`, [D1])))
await as(LEAD)
ok('見送りは理由が必須', await throws(() => one(`select dept_pass_idea($1,'  ')`, [i2])))
await one(`select dept_pass_idea($1,'今は人が足りない')`, [i2])
const task = (await one(`select dept_decide_idea($1,true,'2028-03-31',null) t`, [i1])).t
await pg()
const tk = await one(`select kind, department_id, title from tasks where id=$1`, [task])
ok('決めてタスクにすると、部署タスクができる', tk && tk.kind === 'department' && tk.department_id === D1 && tk.title === 'テストの新メニュー案')
ok('案とタスクがつながる', (await one(`select task_id, status from department_ideas where id=$1`, [i1])).task_id === task)
ok('見送った案は状態と理由が残る', (await one(`select status, pass_reason from department_ideas where id=$1`, [i2])).pass_reason === '今は人が足りない')
await as(LEAD)
ok('決まった案はもう一度決められない', await throws(() => one(`select dept_decide_idea($1,false,null,null)`, [i1])))
await as(MAS)
await q(`delete from department_ideas where id=$1`, [i1]).catch(() => {})
await pg()
ok('案は消せない（表に消す決まりがない）', !!(await one(`select id from department_ideas where id=$1`, [i1])))
await as(MEMB)
ok('部署の人はタブごとに見られる（話し合い中0・決まった1・見送り1）', (await q(`select * from dept_ideas($1,'open')`, [D1])).rows.length === 0
  && (await q(`select * from dept_ideas($1,'decided')`, [D1])).rows.length === 1 && (await q(`select * from dept_ideas($1,'passed')`, [D1])).rows.length === 1)

// ---------- やること ----------
await as(LEAD)
const tOver = (await one(`select create_task('department','テストの期限切れ',null,'2026-01-05',null,null,$1) id`, [D1])).id
const tRev = (await one(`select create_task('department','テストの確かめ待ち',null,'2099-01-01',null,null,$1,'["手順1"]'::jsonb) id`, [D1])).id
await pg()
await q(`update task_checklist_items set done=true where task_id=$1`, [tRev])
await as(MEMB)
const todo = (await q(`select * from dept_task_todo($1,5)`, [D1])).rows
ok('やることは期限が近い順', todo[0].id === tOver)
ok('期限切れの印', todo.find(t => t.id === tOver).mark === 'overdue')
ok('手順が全部済みは「確かめ待ち」', todo.find(t => t.id === tRev).mark === 'review')
ok('案から作ったタスクも出る', todo.some(t => t.id === task))

// ---------- 部署ミーティング ----------
await as(MEMB)
const mt = (await one(`select dept_meeting_type_id() id`)).id
const note = (await one(`select save_meeting_note(null,$1,null,$2,'部署ミーティング','2028-03-01 10:00+09','final','{"talk":"テスト","next_at":"2028-03-15T10:00"}'::jsonb,'テストの決まったこと','[]'::jsonb) id`, [mt, D1])).id
ok('部署の人は部署ミーティングを記録できる', !!note)
await as(OTHER)
ok('ほかの部署の人は記録できない', await throws(() => one(`select save_meeting_note(null,$1,null,$2,'x',null,'final','{}'::jsonb,null,'[]'::jsonb)`, [mt, D1])))
await as(LEAD)
await one(`select add_meeting_todo($1,'テストの次回までにやること',null,'2028-03-10')`, [note])
await as(MEMB)
ok('部署の人はタスクにできない（作れるのは責任者と本部）', await throws(() => one(`select add_meeting_todo($1,'x',null,null)`, [note])))
const ms = (await one(`select dept_meeting_summary($1) j`, [D1])).j
ok('前回の決まったこと・作ったタスクの数・次回の日時', ms.decisions === 'テストの決まったこと' && Number(ms.tasks) === 1 && ms.next_at === '2028-03-15T10:00')
ok('RLS：部署の人はシートを読める', (await q(`select id from meeting_note where id=$1`, [note])).rows.length === 1)
await as(LEAD)
ok('RLS：責任者もシートを読める', (await q(`select id from meeting_note where id=$1`, [note])).rows.length === 1)
await as(STAFF)
ok('RLS：店の社員は部署のシートを読めない', (await q(`select id from meeting_note where id=$1`, [note])).rows.length === 0)

// ---------- 予定・説明 ----------
await pg()
const ev = (await one(`insert into calendar_events(tenant_id,title,starts_at) values ($1,'テストの部署の予定','2028-04-01 10:00+09') returning id`, [Y])).id
await q(`insert into calendar_targets(tenant_id,event_id,kind,ref_id) values ($1,$2,'department',$3)`, [Y, ev, D1])
await as(MEMB)
ok('部署の予定（対象＝この部署）が出る', (await q(`select * from dept_upcoming_events($1,2)`, [D1])).rows.some(r => r.id === ev))
ok('部署の人は説明を変えられない', await throws(() => one(`select dept_set_purpose($1,'x')`, [D1])))
await as(LEAD)
await one(`select dept_set_purpose($1,'テストの目的')`, [D1])
const sum = (await one(`select dept_page_summary($1) j`, [D1])).j
ok('責任者は説明を変えられる・まとめに出る', sum.purpose === 'テストの目的' && sum.can_manage === true && sum.leads.includes('テスト責任者') && sum.member_count === 2)
ok('まとめに案の数（決まった1・見送り1）', sum.idea_counts.decided === 1 && sum.idea_counts.passed === 1)
const mem = (await q(`select * from dept_members($1)`, [D1])).rows
ok('メンバーは名前と役職だけ（責任者が先）', mem[0].name === 'テスト責任者' && mem.some(m => m.name === 'テスト部員' && m.post === 'リーダー') && Object.keys(mem[0]).sort().join() === 'is_lead,name,person_id,post')
await pg()

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
