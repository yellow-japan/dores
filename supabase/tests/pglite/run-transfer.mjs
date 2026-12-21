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

await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const comp2 = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C2','own') returning id`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (code, name, c = comp) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [Y, code, name, brand, c, area1])).id
const A = await mkStore('S001', 'テスト店A'); const B = await mkStore('S002', 'テスト店B'); const Cn = await mkStore('S003', 'テスト店C（準備中・シフト未使用）'); const Z = await mkStore('S004', 'よその会社店', comp2)
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts) values ($1,$5,true),($2,$5,true),($3,$5,false),($4,$5,true)`, [A, B, Cn, Z, Y])

// 本部 MAS
const u = await uid(); await q(`insert into auth.users(id,email) values ($1,'mas@x')`, [u])
const MAS = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'本部A','本部A','active',$2,current_date) returning id`, [Y, u])).id
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'MAS','all',null,'2026-01-01')`, [Y, MAS])

// アルバイト（店Aに所属・PART付与）
const u2 = await uid(); await q(`insert into auth.users(id,email) values ($1,'ba@x')`, [u2])
const P = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,'YA00001','テストあ','active',$2,current_date) returning id`, [Y, u2])).id
await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, P, A])
await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, P, A])
await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [Y, P])

const FUT = '2028-01-16', MID = '2028-01-20'
await role('authenticated'); await claims(u)

// --- 予約（未来） ---
const rid = (await one(`select part_transfer_reserve($1,$2,$3::date,'異動') id`, [P, B, FUT])).id
await role('postgres')
const resv = await one(`select * from assignment_reservations where id=$1`, [rid])
ok('予約がpendingで入る', resv?.status === 'pending' && resv?.to_store_id === B && resv?.from_store_id === A)
ok('主所属はまだA（反映前）', (await one(`select current_primary_store($1) s`, [P])).s === A)

await role('authenticated'); await claims(u)
const pt = (await one(`select pending_transfer($1) j`, [P])).j
ok('pending_transfer が予約先Bを返す', pt?.to === B && pt?.on?.startsWith('2028-01-16') && pt?.uses_shifts === true)
const inc = (await q(`select * from incoming_transfers($1)`, [B])).rows
ok('incoming_transfers(B) に本人が出る', inc.length === 1 && inc[0].person_id === P)

// --- 提出先：日ごと ---
ok('1/15は提出先A', (await one(`select shift_submit_store($1,'2028-01-15'::date) s`, [P])).s === A)
ok('1/20は提出先B', (await one(`select shift_submit_store($1,'2028-01-20'::date) s`, [P])).s === B)
const plan = (await q(`select * from shift_submit_plan($1,'2028-01-16'::date,'2028-01-20'::date)`, [P])).rows
ok('提出の計画：1/16からB', plan.length === 5 && plan.every(r => r.store_id === B && r.uses_shifts === true))

// --- 本人の提出ガード ---
await claims(u2)
ok('本人：1/20はBに希望を出せる', !!(await one(`select shift_request_upsert($1,'2028-01-20'::date,$2,1020,1320,null,false,'{}') id`, [B, P])).id)
let blocked = false; try { await one(`select shift_request_upsert($1,'2028-01-20'::date,$2,1020,1320,null,false,'{}') id`, [A, P]) } catch { blocked = true }
ok('本人：1/20は今の店Aには出せない', blocked)
ok('本人：1/15は今の店Aに出せる', !!(await one(`select shift_request_upsert($1,'2028-01-15'::date,$2,1020,1320,null,false,'{}') id`, [A, P])).id)

// --- 同じ会社でないと不可／二重予約不可 ---
await claims(u)
let e1 = false; try { await one(`select part_transfer_reserve($1,$2,'2028-02-01'::date,null)`, [P, Z]) } catch { e1 = true }
ok('よその会社の店へは移せない（二重予約でも弾かれる）', e1)

// --- 取り消し ---
await one(`select part_transfer_cancel($1)`, [rid])
await role('postgres')
ok('取り消しで予約はcanceled', (await one(`select status from assignment_reservations where id=$1`, [rid])).status === 'canceled')
await role('authenticated'); await claims(u)
ok('取り消し後は提出先が今のA（1/20も）', (await one(`select shift_submit_store($1,'2028-01-20'::date) s`, [P])).s === A)

// --- 提出済みの希望を予約先に移す ---
await claims(u2)
await one(`select shift_request_upsert($1,'2028-02-20'::date,$2,1020,1320,null,false,'{}')`, [A, P]) // 2月後半の希望を今の店Aに
await claims(u)
const rid2 = (await one(`select part_transfer_reserve($1,$2,'2028-02-16'::date,'移動') id`, [P, B])).id
await role('postgres')
ok('予約で2/20の希望が予約先Bに移る', (await one(`select store_id from shift_requests where person_id=$1 and business_date='2028-02-20'`, [P])).store_id === B)
ok('希望を移したら本人に通知が記録される', !!(await one(`select 1 from notification_log where person_id=$1 and type='shift_moved'`, [P])))
// 取り消すと希望は元の店に戻る
await role('authenticated'); await claims(u)
await one(`select part_transfer_cancel($1)`, [rid2])
await role('postgres')
ok('取り消しで希望は元の店Aに戻る', (await one(`select store_id from shift_requests where person_id=$1 and business_date='2028-02-20'`, [P])).store_id === A)

// --- 今すぐ変える（今日から）→ 即反映 ---
await role('authenticated'); await claims(u)
await one(`select part_transfer_now($1,$2,'即異動')`, [P, B])
await role('postgres')
ok('今すぐ変える：主所属がBに即反映', (await one(`select current_primary_store($1) s`, [P])).s === B)
ok('今すぐ変える：予約はapplied', (await one(`select status from assignment_reservations where person_id=$1 order by created_at desc limit 1`, [P])).status === 'applied')
ok('PART付与もBに移る', (await one(`select scope_id from role_grants where person_id=$1 and role='PART' and end_on is null`, [P])).scope_id === B)

// --- cron：未来予約を日付が来たら反映 ---
// Bに戻ってる人を、未来日でAへ予約→effectiveを過去にずらしてcron
await role('authenticated'); await claims(u)
const rid3 = (await one(`select part_transfer_reserve($1,$2,'2099-01-01'::date,'未来') id`, [P, A])).id
await role('postgres')
await q(`update assignment_reservations set effective_on=current_date-1 where id=$1`, [rid3])
await role('service_role')
const n = (await one(`select apply_part_transfers() n`)).n
await role('postgres')
ok('cron apply_part_transfers が反映する', n >= 1 && (await one(`select status from assignment_reservations where id=$1`, [rid3])).status === 'applied')
ok('cron反映後は主所属がAに戻る', (await one(`select current_primary_store($1) s`, [P])).s === A)

// --- 予約先がシフト未使用（店C）なら提出先は今の店のまま ---
await role('authenticated'); await claims(u)
await one(`select part_transfer_reserve($1,$2,'2028-03-16'::date,'C店へ')`, [P, Cn])
ok('予約先がシフト未使用なら提出先は今の店A', (await one(`select shift_submit_store($1,'2028-03-20'::date) s`, [P])).s === A)

// ========== B-2/B-3/B-4/B-5 ==========
const mkPart = async (code, name, store, withAuth = false) => {
  let au = null; if (withAuth) { au = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [au, code + '@x']); }
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$3,'active',$4,current_date) returning id`, [Y, code, name, au])).id
  await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary','2026-01-01')`, [Y, p, store])
  await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,'PART','store',$3,'2026-01-01')`, [Y, p, store])
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,'part_time','2026-01-01')`, [Y, p])
  return { id: p, au }
}

// B-3：反映後も、移る日より前の日は前の店
await role('authenticated'); await claims(u)
const P9 = (await mkPart('YA90', 'テスト九', A)).id
await one(`select part_transfer_now($1,$2,'即')`, [P9, B])
await role('postgres')
ok('B-3 移った翌日以降は新しい店B', (await one(`select shift_submit_store($1,current_date) s`, [P9])).s === B)
ok('B-3 移る日より前（昨日）は前の店A', (await one(`select shift_submit_store($1,current_date-1) s`, [P9])).s === A)

// B-2：提出済みを予約先に引き継ぐ／取り消しで戻す
const P10 = await mkPart('YA91', 'テスト十', A, true)
await role('authenticated'); await claims(P10.au)
await one(`select shift_request_upsert($1,'2028-05-20'::date,$2,1020,1320,null,false,'{}')`, [A, P10.id])
await one(`select shift_submit($1,'2028-05-20'::date)`, [A])
await role('postgres')
const aPid = (await one(`select id from shift_periods where store_id=$1 and start_on='2028-05-16'`, [A])).id
ok('B-2 まずAで提出済み', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [aPid, P10.id])).status === 'submitted')
await role('authenticated'); await claims(u)
const r10 = (await one(`select part_transfer_reserve($1,$2,'2028-05-16'::date,'移動') id`, [P10.id, B])).id
await role('postgres')
const bPid = (await one(`select id from shift_periods where store_id=$1 and start_on='2028-05-16'`, [B])).id
ok('B-2 予約先Bに希望が移る', (await one(`select store_id from shift_requests where person_id=$1 and business_date='2028-05-20'`, [P10.id])).store_id === B)
ok('B-2 Bでも「提出済み」になる', (await one(`select status from shift_submissions where period_id=$1 and person_id=$2`, [bPid, P10.id]))?.status === 'submitted')
await role('authenticated'); await claims(u)
await one(`select part_transfer_cancel($1)`, [r10])
await role('postgres')
ok('B-2 取り消しで希望はAに戻る', (await one(`select store_id from shift_requests where person_id=$1 and business_date='2028-05-20'`, [P10.id])).store_id === A)
ok('B-2 取り消しでBの提出記録は消える', !(await one(`select 1 from shift_submissions where period_id=$1 and person_id=$2`, [bPid, P10.id])))

// B-4：店長はその日の提出先が別の店なら、この店の店舗勤務を入れられない（ヘルプはOK）
await role('authenticated'); await claims(u)
const P11 = (await mkPart('YA92', 'テス十一', A)).id
await one(`select part_transfer_reserve($1,$2,'2028-06-16'::date,'予約') `, [P11, B])
let g1 = false; try { await one(`select shift_save_person_day($1,'2028-06-20'::date,$2,$3::jsonb)`, [A, P11, JSON.stringify([{ start: 600, end: 900, store_id: A, work: 'store' }])]) } catch { g1 = true }
ok('B-4 店長はA店舗勤務を入れられない（移る日以降）', g1)
ok('B-4 ヘルプ（先の店B指定）ならOK', !!(await one(`select shift_save_person_day($1,'2028-06-20'::date,$2,$3::jsonb)`, [A, P11, JSON.stringify([{ start: 600, end: 900, store_id: B, work: 'store' }])]), []))

// B-5：予約のとき、前店で移る日以降に組んだ店舗勤務シフトの扱い
await role('authenticated'); await claims(u)
const P12 = (await mkPart('YA93', 'テス十二', A)).id
await one(`select shift_save_person_day($1,'2028-07-20'::date,$2,$3::jsonb)`, [A, P12, JSON.stringify([{ start: 600, end: 900, store_id: A, work: 'store' }])])
ok('B-5 組みずみシフトの日数が見える', (await one(`select transfer_floor_shift_days($1,$2,'2028-07-16'::date) n`, [P12, A])).n === 1)
await one(`select part_transfer_reserve($1,$2,'2028-07-16'::date,'消す',false)`, [P12, B])
await role('postgres')
ok('B-5 消す：前店Aの店舗勤務シフトが消える', !(await one(`select 1 from shifts where person_id=$1 and store_id=$2 and work='store' and business_date='2028-07-20'`, [P12, A])))
// ヘルプで残す
await role('authenticated'); await claims(u)
const P13 = (await mkPart('YA94', 'テス十三', A)).id
await one(`select shift_save_person_day($1,'2028-08-20'::date,$2,$3::jsonb)`, [A, P13, JSON.stringify([{ start: 600, end: 900, store_id: A, work: 'store' }])])
await one(`select part_transfer_reserve($1,$2,'2028-08-16'::date,'ヘルプで残す',true)`, [P13, B])
await role('postgres')
ok('B-5 ヘルプで残す：Aのシフトは消える', !(await one(`select 1 from shifts where person_id=$1 and store_id=$2 and work='store' and business_date='2028-08-20'`, [P13, A])))
ok('B-5 ヘルプで残す：labor_help(from=B,to=A)になる', !!(await one(`select 1 from labor_help where person_id=$1 and from_store=$2 and to_store=$3 and business_date='2028-08-20'`, [P13, B, A])))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
