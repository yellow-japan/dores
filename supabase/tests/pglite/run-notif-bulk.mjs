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
const uid = async () => (await one(`select gen_random_uuid() id`)).id

await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const P1 = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,'Y001','太郎','active',current_date) returning id`, [Y])).id
const P2 = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,'Y002','次郎','active',current_date) returning id`, [Y])).id
// バッジに数える種類を確認
const badge = (await one(`select notif_badge_types() t`)).t
const counted = Array.isArray(badge) ? badge[0] : 'notice'

// 未読数：P1 に counted種類の未読2・既読1、数えない種類(schedule)の未読1
await q(`insert into notification_log(tenant_id,person_id,type,ref,title) values ($1,$2,$3,'a','t'),($1,$2,$3,'b','t')`, [Y, P1, counted])
await q(`insert into notification_log(tenant_id,person_id,type,ref,title,read_at) values ($1,$2,$3,'c','t',now())`, [Y, P1, counted])
await q(`insert into notification_log(tenant_id,person_id,type,ref,title) values ($1,$2,'schedule','d','t')`, [Y, P1])
const rows = (await q(`select person_id, n from unread_counts_for($1::uuid[])`, [[P1, P2]])).rows
const m = new Map(rows.map(r => [r.person_id, r.n]))
ok('unread_counts_for：P1 は未読バッジ2（既読・対象外は除く）', m.get(P1) === 2, JSON.stringify([...m]))
ok('unread_counts_for：P2 は0（行が出ない）', !m.has(P2))

// まとめて送信記録：2件入れる→2。もう一度は0（重複なし）
const payload = JSON.stringify([
  { tenant: Y, person: P1, type: 'task_due', ref: 'x1', title: 't', body: 'b', url: '/tasks' },
  { tenant: Y, person: P2, type: 'task_due', ref: 'x1', title: 't', body: 'b', url: '/tasks' },
])
ok('mark_notifications_sent_bulk：2件入る', (await one(`select mark_notifications_sent_bulk($1::jsonb) n`, [payload])).n === 2)
ok('mark_notifications_sent_bulk：同じ内容の2回目は0件（重複なし）', (await one(`select mark_notifications_sent_bulk($1::jsonb) n`, [payload])).n === 0)
ok('記録が notification_log に入っている', (await one(`select count(*)::int n from notification_log where type='task_due' and ref='x1'`)).n === 2)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
