import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { buildPersonCells, mainKind } from '../../../lib/shift-half-cells.ts'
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

await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [Y, code, name, brand, comp, area1])).id
const A = await mkStore('S001', 'テスト表参道'); const B = await mkStore('S002', 'テスト渋谷')
// A：ランチ11:00-14:00（660-840）・ディナー18:00-23:00
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,lunch_start,lunch_end,dinner_start,dinner_end) values ($1,$3,true,660,840,1080,1380),($2,$3,true,660,840,1080,1380)`, [A, B, Y])
await q(`insert into shift_need(store_id,tenant_id,dow_kind,slot,need_count) values ($1,$2,'weekday','lunch',2),($1,$2,'holiday','lunch',2),($1,$2,'weekday','dinner',2),($1,$2,'holiday','dinner',2)`, [A, Y])

const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [u])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, u])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])
// 人を4人（Aに3人・Bに1人）
const mkPart = async (code, name, store) => { const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on) values ($1,$2,$3,'active',current_date) returning id`, [Y, code, name])).id; await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store]); await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, p, store]); await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [Y, p]); return p }
const P1 = await mkPart('YA1', 'テスト一', A), P2 = await mkPart('YA2', 'テスト二', A), P3 = await mkPart('YA3', 'テスト三', A), P4 = await mkPart('YA4', 'テスト四', A), P5 = await mkPart('YA5', 'テスト五', A)
await role('authenticated'); await claims(u)
// 2028年の日付（締切に引っかからない）
const D1 = '2028-01-04', D2 = '2028-01-05', D3 = '2028-01-06', D4 = '2028-01-07', D5 = '2028-01-08'
const save = async (d, person, blocks) => one(`select shift_save_person_day($1,$2::date,$3,$4::jsonb)`, [A, d, person, JSON.stringify(blocks)])
const st = (start, end) => ({ start, end, store_id: A, work: 'store' })
await save(D1, P1, [{ start: 570, end: 600, store_id: A, work: 'meeting' }, st(600, 1380)])         // MTG 9:30-10:00 ＋ 営業 10:00-23:00
await save(D1, P2, [st(600, 900), { start: 960, end: 1380, store_id: B, work: 'store' }])            // 営業 10-15 ＋ 渋谷へ 16-23
await save(D1, P3, [{ start: 600, end: 1380, store_id: B, work: 'store' }])                           // 1日ぜんぶ渋谷へ
await save(D1, P4, [st(660, 840), st(1020, 1380)])                                                    // 中抜け
await save(D1, P5, [{ start: 540, end: 600, store_id: A, work: 'meeting' }, st(600, 900), { start: 960, end: 1380, store_id: B, work: 'store' }]) // 3コマ

// 画面（build/page.tsx）と同じ読み方で、Aの表の材料を集める
await role('postgres')
const shifts = (await q(`select person_id, business_date::text, segments, work, by_request from shifts where store_id=$1`, [A])).rows
const help = (await q(`select person_id, name, business_date::text, segments, from_store, to_store from labor_help where from_store=$1 or to_store=$1`, [A])).rows
const names = new Map([[A, 'テスト表参道'], [B, 'テスト渋谷']])
const hhmm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const build = (storeId, pid, extra = {}) => buildPersonCells({ storeId, dates: [D1, D2, D3, D4, D5],
  shifts: shifts.filter((r) => r.person_id === pid && storeId === A), help: help.filter((h) => h.person_id === pid),
  offDates: [], requests: [], storeName: (id) => names.get(id) ?? '他店', workLabel: (k) => ({ meeting: 'MTG' })[k] ?? k, hhmm, ...extra })
const txt = (c) => c.parts.map((p) => `${p.kind}${p.storeName ? '@' + p.storeName : ''}${p.label ? ':' + p.label : ''} ${hhmm(p.start)}-${hhmm(p.end)}`).join(' | ')

let r = build(A, P1); let c = r.cells[D1]
ok('MTG＋営業：2コマ（上書きしない）・時間順', c.parts.length === 2 && c.parts[0].kind === 'other' && c.parts[0].label === 'MTG' && c.parts[1].kind === 'store', txt(c))
ok('MTG＋営業：背景は営業の緑（store）・紫の帯が出る種類が混ざる', mainKind(c.parts) === 'store' && c.parts.some((p) => p.kind === 'other'))
ok('MTG＋営業：時間＝自店の13.5h・1日', r.hours === 13.5 && r.days === 1 && r.helpOutHours === 0, `${r.hours}h ${r.days}日`)

r = build(A, P2); c = r.cells[D1]
ok('営業＋渋谷へヘルプ：2コマ・→渋谷 16:00-23:00', c.parts.length === 2 && c.parts[0].kind === 'store' && c.parts[1].kind === 'help_out' && c.parts[1].storeName === 'テスト渋谷' && c.parts[1].start === 960, txt(c))
ok('営業＋ヘルプ：自店5h・ヘルプ7hは別・1日', r.hours === 5 && r.helpOutHours === 7 && r.days === 1, `${r.hours}h ヘルプ${r.helpOutHours}h ${r.days}日`)

r = build(A, P3); c = r.cells[D1]
ok('1日ぜんぶ渋谷へ：help_out 1コマ・背景もヘルプ', c.parts.length === 1 && c.parts[0].kind === 'help_out' && mainKind(c.parts) === 'help_out', txt(c))
ok('1日ぜんぶヘルプ：自店0h・ヘルプ13h・出勤1日', r.hours === 0 && r.helpOutHours === 13 && r.days === 1)

r = build(B, P2); c = r.cells[D1]
ok('渋谷の表（来られる側）：表参道から 16:00-23:00', c && c.parts.length === 1 && c.parts[0].kind === 'help_in' && c.parts[0].storeName === 'テスト表参道' && c.parts[0].start === 960, c ? txt(c) : 'なし')

r = build(A, P4); c = r.cells[D1]
ok('中抜け：2コマ', c.parts.length === 2 && c.parts.every((p) => p.kind === 'store'), txt(c))

r = build(A, P5); c = r.cells[D1]
ok('3コマ：MTG・営業・→渋谷 の順に3つ（画面は2行＋「＋1」）', c.parts.length === 3 && c.parts.map((p) => p.kind).join(',') === 'other,store,help_out', txt(c))

// 休み希望・希望は、コマがない日だけ
r = build(A, P1, { offDates: [D1, D2], requests: [{ business_date: D3, start_min: 600, end_min: 1380 }, { business_date: D1, start_min: 600, end_min: 1380 }] })
ok('コマのある日は休み希望で上書きしない', r.cells[D1].kind === 'work' && r.cells[D1].parts.length === 2)
ok('コマのない日は 休み希望／希望', r.cells[D2].kind === 'off' && r.cells[D3].kind === 'req')
ok('希望と違えば「提出 …」（自店のコマが2つ＝違う）', r.cells[D1].reqText === '提出 10:00-23:00', r.cells[D1].reqText)

// 所属変更：移ったあとの日にコマがあれば、コマは残して灰色（moved）＋画面で赤い「！」
r = build(A, P1, { moveOut: { on: D1, toName: 'テスト渋谷' } })
ok('移ったあとの日のコマは消さずに moved に重ねる', r.cells[D1].kind === 'moved' && r.cells[D1].parts.length === 2 && r.cells[D2].kind === 'moved' && r.cells[D2].parts.length === 0)

// 上の「ラ・デ」（shift_day_coverage）と表が合うか：Aのディナー(18-23)に入るのは P1・P4 だけ（P2・P3・P5 は渋谷へ）
const cv = (await q(`select * from shift_day_coverage($1,$2::date,$2::date)`, [A, D1])).rows[0]
const cvB = (await q(`select * from shift_day_coverage($1,$2::date,$2::date)`, [B, D1])).rows[0]
const inA = [P1, P2, P3, P4, P5].filter((pid) => build(A, pid).cells[D1].parts.some((p) => (p.kind === 'store' || p.kind === 'help_in') && p.start <= 1080 && p.end >= 1380)).length
ok('Aのディナー：表の自店コマ（通し）の人数 ＝ coverage の最少', cv.built_dinner_min === inA && inA === 2, `coverage ${cv.built_dinner_min} / 表 ${inA}`)
ok('Aのランチ：P1・P2・P4・P5 の4人（MTG・ヘルプは入らない）', cv.built_lunch_min === 4, `coverage ${cv.built_lunch_min}`)
ok('Bのディナー：来たヘルプ（P2・P3・P5）が数えられる', cvB.built_dinner_min === 3, `coverage B ${cvB.built_dinner_min}`)

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
