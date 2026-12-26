// iPad タイムカードの改善（timecard-kiosk2）の回帰。人・店はすべて架空。日付は1年以上先。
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

// 会社Y：店A（iPadの店）・店B（ヘルプを出す店）。会社X：別の会社の人（検索に出てはいけない）
const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])).id
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const area = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const mkStore = async (t, code, name, b, c, a) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,$2,$3,$4,$5,$6,'direct') returning id`, [t, code, name, b, c, a])).id
const stA = await mkStore(Y, 'T001', 'テスト店A', brand, comp, area)
const stB = await mkStore(Y, 'T002', 'テスト店B', brand, comp, area)
await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,use_timecard) values ($1,$3,true,true),($2,$3,true,true)`, [stA, stB, Y])
const X = await uid()
await q(`insert into tenants(id,slug,display_name,status) values ($1,'tc-x','会社X','active')`, [X])
const compX = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'CX','own') returning id`, [X])).id
const brandX = (await one(`insert into brands(tenant_id,name) values ($1,'BX') returning id`, [X])).id
const areaX = (await one(`insert into areas(tenant_id,name) values ($1,'AX') returning id`, [X])).id
const stX = await mkStore(X, 'X001', 'ほかの会社の店', brandX, compX, areaX)

async function person(t, code, name, role_, scope, sid, store, position) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$3,'active',$4,current_date) returning id`, [t, code, name, u])).id
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,'2026-01-01')`, [t, p, role_, scope, sid])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on,position) values ($1,$2,$3,'primary','2026-01-01',$4)`, [t, p, store, position ?? null])
  return { u, p }
}
const MAS = await person(Y, 'm1', 'テスト本部', 'MAS', 'all', null, stA)
const LEA = await person(Y, 'l1', 'テスト店長', 'LEA', 'store', stA, stA)
const SUB = await person(Y, 's1', 'テスト副店長', 'MEM', 'store', stA, stA, '副店長')
const TARO = await person(Y, 'p1', 'テスト太郎', 'PART', 'store', stA, stA)
const HANA = await person(Y, 'p2', 'テスト花子', 'PART', 'store', stA, stA)
const HELP = await person(Y, 'p3', 'テストたろう', 'PART', 'store', stB, stB)   // 店Bの人（ヘルプ）
const HELP2 = await person(Y, 'p4', 'テストたろ丸', 'PART', 'store', stB, stB)  // 店Bの人（シフトなし）
const OTHER = await person(X, 'x1', 'テストたろべえ', 'PART', 'store', stX, stX) // ほかの会社

const D = '2028-03-10' // 営業日
const at = (date, hm) => `${date} ${hm}:00+09`
await as(MAS)
const token = (await one(`select register_timecard_device($1,'テストiPad') t`, [stA])).t
for (const who of [TARO, HANA, HELP, HELP2]) { await as(who); await one(`select set_my_timecard_pin('1357')`) }
await pg()
const per = (await one(`insert into shift_periods(tenant_id,store_id,start_on,end_on,submit_deadline,status) values ($1,$2,'2028-03-01','2028-03-15','2028-02-20','published') returning id`, [Y, stA])).id
const shift = (p, name, segs, date = D) => q(`insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work,kind,period_id) values ($1,$2,$3::date,$4,$5,$6::jsonb,'store','part',$7)`, [Y, stA, date, p, name, JSON.stringify(segs), per])
await shift(TARO.p, 'テスト太郎', [{ start: 18 * 60, end: 23 * 60 }])
await shift(HANA.p, 'テスト花子', [{ start: 11 * 60, end: 14 * 60 }, { start: 22 * 60, end: 26 * 60 }]) // 2コマ・日をまたぐ
await shift(HELP.p, 'テストたろう', [{ start: 18 * 60, end: 22 * 60 }]) // 店Bの人が今日 店Aでシフト

// ---------- 1) 今日の人：シフトの時間・いちばん近いコマ・シフトなしは下 ----------
const roster = async (now) => (await q(`select * from timecard_roster_at($1,$2::timestamptz)`, [token, now])).rows
let rs = await roster(at(D, '17:50'))
const r = (rows, p) => rows.find(x => x.person_id === p)
ok('名簿にシフトの時間が出る（太郎 18:00〜23:00）', r(rs, TARO.p)?.shift_start === 1080 && r(rs, TARO.p)?.shift_end === 1380)
ok('複数コマの人は いちばん近いコマ（17:50 なら 22:00〜26:00）', r(rs, HANA.p)?.shift_start === 1320 && r(rs, HANA.p)?.shift_end === 1560)
rs = await roster(at(D, '12:00'))
ok('昼なら ランチのコマ（11:00〜14:00）', r(rs, HANA.p)?.shift_start === 660)
ok('シフトのない人は下に並ぶ', rs.findIndex(x => !x.has_shift) > rs.findLastIndex(x => x.has_shift))
ok('今日この店でシフトのあるヘルプの人も名簿に出る（ヘルプの印・所属店）', r(rs, HELP.p)?.is_helper === true && r(rs, HELP.p)?.home_store === 'テスト店B')
ok('名簿は anon から呼べない（_at は中だけ）', await (async () => { await role('anon'); const t = await throws(() => q(`select * from timecard_roster_at($1,now())`, [token])); await pg(); return t })())
await role('anon'); ok('名簿の外向け（timecard_roster）は anon で呼べる', (await q(`select * from timecard_roster($1)`, [token])).rows.length >= 4); await pg()

// ---------- 2) シフトとの差（早い・遅い・ちょうど・日をまたぐ） ----------
const check = async (p, now, pin = '1357') => (await one(`select timecard_check_pin_at($1,$2,$3,$4::timestamptz) j`, [token, p, pin, now])).j
ok('10分早い', (await check(TARO.p, at(D, '17:50'))).hint === 'シフトより10分早い出勤です')
ok('5分おそい', (await check(TARO.p, at(D, '18:05'))).hint === 'シフトより5分おそい出勤です')
ok('ちょうど', (await check(TARO.p, at(D, '18:00'))).hint === 'シフトどおりです')
ok('日をまたぐシフト（22:00〜26:00 に 22:15 出勤 → 15分おそい）', (await check(HANA.p, at(D, '22:15'))).hint === 'シフトより15分おそい出勤です')
ok('シフトのない人は「シフトのない打刻」と出る', /シフトがありません/.test((await check(HELP2.p, at(D, '18:00'))).hint))
const wrong = await check(TARO.p, at(D, '18:00'), '0000')
ok('暗証番号ちがいは ok=false（例外にしない）', wrong.ok === false && wrong.error === '暗証番号がちがいます')
ok('まちがいの回数が残る', Number((await one(`select fail_count c from timecard_pins where person_id=$1`, [TARO.p])).c) === 1)
await check(TARO.p, at(D, '18:00'))
ok('合えば まちがいの回数は0にもどる', Number((await one(`select fail_count c from timecard_pins where person_id=$1`, [TARO.p])).c) === 0)

const punch = async (p, kind, now, pin = '1357') => (await one(`select timecard_punch_at($1,$2,$3,$4,$5::timestamptz) j`, [token, p, pin, kind, now])).j
const pIn = await punch(TARO.p, 'in', at(D, '17:50'))
ok('早くても打刻できる', pIn.ok === true && pIn.hint === 'シフトより10分早い出勤です')
ok('差が打刻の記録に残る（-10）', Number((await one(`select shift_diff_min d from timecard_punches where person_id=$1 and kind='in'`, [TARO.p])).d) === -10)
// 日をまたぐ：翌日 2:10 の退勤は 3/10 の営業日・終わり26:00から +10
await punch(HANA.p, 'in', at(D, '22:15'))
await punch(HANA.p, 'out', at('2028-03-11', '02:10'))
const ho = await one(`select business_date::text bd, shift_diff_min d from timecard_punches where person_id=$1 and kind='out'`, [HANA.p])
ok('日をまたぐ退勤は前の営業日・終わりとの差 +10', ho.bd === D && Number(ho.d) === 10, JSON.stringify(ho))

// ---------- 3) ヘルプの人をさがす ----------
const search = async (qq) => (await q(`select * from timecard_search_helper_at($1,$2,$3::timestamptz)`, [token, qq, at(D, '17:00')])).rows
let found = await search('テスト')
ok('同じ会社のほかの店の人が出る', found.some(x => x.person_id === HELP.p) && found.some(x => x.person_id === HELP2.p))
ok('ほかの会社の人は出ない', !found.some(x => x.person_id === OTHER.p))
ok('この店の人は出ない（名簿にいるので）', !found.some(x => x.person_id === TARO.p))
ok('今日この店でシフトがある人が上', found[0]?.person_id === HELP.p && found[0]?.has_shift === true)
ok('出すのは名前と所属の店（＋シフト）だけ', Object.keys(found[0]).sort().join(',') === 'has_shift,home_store,name,person_id,shift_end,shift_start')
ok('1文字では探せない', (await search('テ')).length === 0)
ok('% は文字として扱う', (await search('%%')).length === 0)
await pg(); for (let i = 0; i < 12; i++) await person(Y, 'z' + i, 'テストぞろ' + i, 'PART', 'store', stB, stB)
ok('最大10人', (await search('テスト')).length === 10)
// ヘルプの人の打刻：iPad の店（店A）の打刻・所属店が残る・店Aの実働に入る
await punch(HELP.p, 'in', at(D, '18:00')); await punch(HELP.p, 'out', at(D, '22:00'))
const hp = await one(`select store_id, help_from_store from timecard_punches where person_id=$1 and kind='in'`, [HELP.p])
ok('ヘルプの打刻は iPad の店（ヘルプ先）の打刻', hp.store_id === stA && hp.help_from_store === stB)
ok('ヘルプの時間はヘルプ先の実働に入る', Number((await one(`select work_min w from timecard_days where person_id=$1 and store_id=$2`, [HELP.p, stA])).w) === 240)
// シフトのない人の打刻 → 店長・副店長に「シフトのない打刻」（1回）
await punch(HELP2.p, 'in', at(D, '18:10'))
const ns = await q(`select person_id from timecard_notices where type='tc_no_shift' and ref=$1`, [`${HELP2.p}:${D}`])
ok('シフトのない打刻は店長と副店長に知らせる', ns.rows.length === 2 && ns.rows.some(x => x.person_id === LEA.p) && ns.rows.some(x => x.person_id === SUB.p))
await punch(HELP2.p, 'out', at(D, '20:00'))
ok('同じ人・同じ日のシフトのない打刻は1回だけ', Number((await one(`select count(*) c from timecard_notices where type='tc_no_shift' and ref=$1`, [`${HELP2.p}:${D}`])).c) === 2)

// ---------- 4) オフライン打刻 ----------
const off = async (p, kind, devAt, cid, now) => (await one(`select timecard_punch_offline_at($1,$2,$3,$4::timestamptz,$5,$6::timestamptz) j`, [token, p, kind, devAt, cid, now])).j
const D2 = '2028-03-12'
let o = await off(TARO.p, 'in', at(D2, '17:58'), 'cid-0000001', at(D2, '18:30'))
ok('オフライン打刻は入る（iPad の時刻のまま）', o.status === 'ok')
const op = await one(`select offline, punched_at at time zone 'Asia/Tokyo' t from timecard_punches where client_id='cid-0000001'`)
ok('オフラインの印・時刻は iPad の時刻', op.offline === true && String(op.t).includes('17:58'), String(op.t))
o = await off(TARO.p, 'in', at(D2, '17:58'), 'cid-0000001', at(D2, '18:31'))
ok('同じ番号は2回入らない', o.status === 'dup' && Number((await one(`select count(*) c from timecard_punches where client_id='cid-0000001'`)).c) === 1)
o = await off(TARO.p, 'out', at('2028-03-11', '05:30'), 'cid-0000002', at(D2, '18:31'))
ok('12時間より前のものは確認待ち', o.status === 'pending' && /12時間/.test(o.reason))
o = await off(TARO.p, 'out', at(D2, '19:30'), 'cid-0000003', at(D2, '18:31'))
ok('未来の時刻は確認待ち', o.status === 'pending' && /未来/.test(o.reason))
o = await off(TARO.p, 'in', at(D2, '18:20'), 'cid-0000004', at(D2, '18:31'))
ok('順番がおかしい（出勤のあとに出勤）は確認待ち', o.status === 'pending' && /順番/.test(o.reason))
o = await off(TARO.p, 'out', at(D2, '23:05'), 'cid-0000005', at(D2, '23:10'))
o = await off(TARO.p, 'in', at(D2, '23:08'), 'cid-0000006', at(D2, '23:10'))
ok('退勤のあとに出勤は確認待ち', o.status === 'pending')
o = await off(TARO.p, 'in', at(D2, '18:20'), 'cid-0000004', at(D2, '23:11'))
ok('確認待ちの番号も2回は入らない', o.status === 'dup' && Number((await one(`select count(*) c from timecard_offline_pending where client_id='cid-0000004'`)).c) === 1)
await as(LEA)
const pend = (await q(`select * from timecard_offline_pending_for($1)`, [stA])).rows
ok('店長の確認待ちに出る（4件）', pend.length === 4)
await as(TARO)
ok('本人（アルバイト）は確認待ちを見られない', await throws(() => q(`select * from timecard_offline_pending_for($1)`, [stA])))
await as(LEA)
const p6 = pend.find(x => x.kind === 'in' && String(x.reason).includes('順番') && x.device_at && new Date(x.device_at).toISOString().includes('14:08'))
await one(`select timecard_offline_decide($1,false)`, [p6?.id ?? pend[0].id])
ok('見送りは打刻が増えない', Number((await one(`select count(*) c from timecard_punches where person_id=$1 and business_date=$2 and not voided`, [TARO.p, D2])).c) === 2)

// ---------- 5) 退勤の押し忘れ（閉店の45分後・1日1回） ----------
const D3 = '2028-03-13'
await pg()
await shift(TARO.p, 'テスト太郎', [{ start: 18 * 60, end: 23 * 60 }], D3)
await punch(TARO.p, 'in', at(D3, '18:00'))
const scan = async (now) => Number((await one(`select timecard_missed_out_scan($1::timestamptz) n`, [now])).n)
ok('閉店（23:00）の45分前ではまだ送らない', await scan(at(D3, '23:30')) === 0)
ok('閉店の45分後に店長・副店長へ送る（2人）', await scan(at(D3, '23:45')) === 2)
ok('15分後にもう一度調べても送らない（1日1回）', await scan(at(D3, '23:59')) === 0)
ok('日をまたいだ深夜でも同じ日は送らない', await scan(at('2028-03-14', '01:00')) === 0)
const mo = await one(`select title, url from timecard_notices where type='tc_missed_out' and person_id=$1`, [LEA.p])
ok('お知らせを押すと押し忘れの画面へ', mo.url === `/timecard/review?s=${stA}&d=${D3}` && mo.title.includes('テスト店A'))
ok('アルバイトには送らない', Number((await one(`select count(*) c from timecard_notices where type='tc_missed_out' and person_id=$1`, [TARO.p])).c) === 0)
await as(LEA)
const ml = (await q(`select * from timecard_missed_out_list($1,$2::date)`, [stA, D3])).rows
ok('押し忘れの一覧にシフトの終わり（23:00）が出る', ml.length === 1 && ml[0].shift_end === 1380 && new Date(ml[0].suggest_out).toISOString() === new Date(at(D3, '23:00')).toISOString())
ok('「本人に聞く」は1回だけ', (await one(`select timecard_ask_out($1,$2,$3::date) b`, [stA, TARO.p, D3])).b === true && (await one(`select timecard_ask_out($1,$2,$3::date) b`, [stA, TARO.p, D3])).b === false)
await one(`select timecard_fix_out($1,$2,$3::date,$4::timestamptz)`, [stA, TARO.p, D3, ml[0].suggest_out])
await pg()
const fo = await one(`select d.work_min, l.kind, l.actor from timecard_days d join timecard_fix_log l on l.person_id=d.person_id and l.business_date=d.business_date where d.person_id=$1 and d.business_date=$2`, [TARO.p, D3])
ok('ワンタッチ退勤で直り、店長が直した記録が残る', Number(fo.work_min) === 300 && fo.kind === 'out_missed' && fo.actor === LEA.p)

// ---------- 6) 直してください ----------
const D4 = '2028-03-14'
await pg(); await shift(TARO.p, 'テスト太郎', [{ start: 18 * 60, end: 23 * 60 }], D4)
await punch(TARO.p, 'in', at(D4, '18:00'))
await punch(HANA.p, 'in', at(D4, '11:00')); await punch(HANA.p, 'out', at(D4, '14:00'))
await as(TARO)
const reqId = (await one(`select timecard_request_fix($1,$2::date,'out_missed',null,$3::timestamptz,null,'片付けのあと帰ってしまいました') id`, [stA, D4, at(D4, '23:05')])).id
ok('本人が「直してください」を出せる', !!reqId)
ok('同じ日に確認待ちは1件まで', await throws(() => one(`select timecard_request_fix($1,$2::date,'other',null,$3::timestamptz,null,null)`, [stA, D4, at(D4, '23:10')])))
ok('本人は自分の分だけ見える（RLS）', (await q(`select person_id from timecard_fix_requests`)).rows.every(x => x.person_id === TARO.p))
await as(HANA)
ok('ほかの人の「直してください」は見えない', (await q(`select * from timecard_fix_requests where id=$1`, [reqId])).rows.length === 0)
ok('ほかの人の分は出せない（関数は自分の分だけ）', (await (async () => { const id = (await one(`select timecard_request_fix($1,$2::date,'break_wrong',null,null,15,null) id`, [stA, D4])).id; await pg(); const pp = (await one(`select person_id from timecard_fix_requests where id=$1`, [id])).person_id; await as(HANA); return pp === HANA.p })()))
ok('アルバイトは店の一覧を見られない', await throws(() => q(`select * from timecard_fix_requests_for($1)`, [stA])))
ok('アルバイトは OK を押せない', await throws(() => one(`select timecard_decide_fix($1,'ok',null,null,null,null)`, [reqId])))
await pg()
ok('届いたら店長にお知らせ（同じ人・同じ日は1回）', Number((await one(`select count(*) c from timecard_notices where type='tc_fix_request' and person_id=$1 and ref=$2`, [LEA.p, `${TARO.p}:${D4}`])).c) === 1)
await as(LEA)
const list = (await q(`select * from timecard_fix_requests_for($1)`, [stA])).rows
ok('店長の一覧に 今 → 頼まれた値・シフトが出る', list.some(x => x.id === reqId && x.shift_start === 1080 && x.requested.out_at))
const hanaReq = list.find(x => x.person_id === HANA.p)
await one(`select timecard_decide_fix($1,'reject',null,null,null,'休憩は15分で合っています')`, [hanaReq.id])
await pg()
const hd = await one(`select work_min, break_min from timecard_days where person_id=$1 and business_date=$2`, [HANA.p, D4])
ok('見送りでは何も変わらない', Number(hd.work_min) === 180 && Number(hd.break_min) === 0)
ok('見送ったら本人にお知らせ', Number((await one(`select count(*) c from timecard_notices where type='tc_fix_rejected' and person_id=$1`, [HANA.p])).c) === 1)
await as(LEA)
await one(`select timecard_decide_fix($1,'ok',null,null,null,null)`, [reqId])
await pg()
const td = await one(`select work_min, out_at from timecard_days where person_id=$1 and business_date=$2`, [TARO.p, D4])
ok('OK で直る（18:00〜23:05＝305分）', Number(td.work_min) === 305)
const lg = await one(`select reason, actor, kind, request_id from timecard_fix_log where person_id=$1 and business_date=$2 order by at desc limit 1`, [TARO.p, D4])
ok('OK で記録が残る（理由「本人から：」・直した人は店長）', lg.reason.startsWith('本人から：退勤を押し忘れた') && lg.actor === LEA.p && lg.request_id === reqId && lg.kind === 'out_missed')
ok('直したら本人に「直しました」', Number((await one(`select count(*) c from timecard_notices where type='tc_fix_done' and person_id=$1`, [TARO.p])).c) === 1)
ok('決まったものは2回決められない', await (async () => { await as(LEA); const t = await throws(() => one(`select timecard_decide_fix($1,'reject',null,null,null,null)`, [reqId])); return t })())
// 締めた月は送れない
await as(MAS); await one(`select timecard_close_month($1,$2::date,true)`, [stA, D4])
await as(TARO)
let closedMsg = ''; try { await one(`select timecard_request_fix($1,$2::date,'other',$3::timestamptz,null,null,null)`, [stA, '2028-03-13', at('2028-03-13', '18:00')]) } catch (e) { closedMsg = e.message }
ok('締めた月の日は送れない（本部に相談）', closedMsg.includes('本部に相談'), closedMsg)
const my = (await q(`select * from my_timecard_days($1::date,$2::date)`, ['2028-03-01', '2028-03-31'])).rows
ok('自分の打刻が日ごとに出る（締め・確認の状態つき）', my.some(x => x.business_date === undefined ? false : true) && my.every(x => x.closed === true) && my.some(x => x.req_status === 'approved'))
await as(MAS); await one(`select timecard_close_month($1,$2::date,false)`, [stA, D4])

// ---------- 7) あやしい打刻 ----------
await pg()
const D5 = '2028-03-15'
await shift(TARO.p, 'テスト太郎', [{ start: 17 * 60 + 30, end: 23 * 60 }], D5)
await punch(TARO.p, 'in', at(D5, '18:25')) // 55分おそい
await punch(TARO.p, 'break_in', at(D5, '19:00')); await punch(TARO.p, 'break_out', at(D5, '21:10')) // 休憩2時間10分
await punch(TARO.p, 'out', at(D5, '23:00'))
await punch(HANA.p, 'in', at(D5, '11:00'))  // 花子は D5 シフトなし
await off(HANA.p, 'out', at(D5, '14:00'), 'cid-0000010', at(D5, '14:30'))
await as(LEA)
const flags = async () => (await q(`select * from timecard_flags($1,$2::date,$3::date)`, [stA, D5, D5])).rows
let fl = await flags()
const has = (p, f) => fl.find(x => x.person_id === p && x.flag === f)
ok('シフトずれ（55分おそい）に印', !!has(TARO.p, 'shift_gap') && has(TARO.p, 'shift_gap').detail.includes('55分おそい'))
ok('休憩が長い（2時間以上）に印', !!has(TARO.p, 'long_break'))
ok('オフラインに印', !!has(HANA.p, 'offline'))
ok('シフトなしに印', !!has(HANA.p, 'no_shift'))
ok('シフトどおりの人には印なし', !fl.some(x => x.person_id === TARO.p && x.flag === 'no_shift') && !has(TARO.p, 'offline'))
await as(MAS); await one(`select set_timecard_shift_gap(60)`)
await as(LEA); fl = await flags()
ok('ずれの分は会社の設定で変わる（60分なら55分は印なし）', !has(TARO.p, 'shift_gap'))
ok('店長は会社の設定を変えられない', await throws(() => one(`select set_timecard_shift_gap(10)`)))
await one(`select timecard_flag_check($1,$2,$3::date,'offline')`, [stA, HANA.p, D5])
fl = await flags()
ok('「確認した」で一覧から消える（checked）・押した人が残る', has(HANA.p, 'offline').checked === true &&
  (await (async () => { await pg(); const c = await one(`select checked_by from timecard_flag_checks where person_id=$1`, [HANA.p]); return c.checked_by === LEA.p })()))

// ---------- 8) 本部の記録 ----------
await as(LEA)
const stats = (await q(`select * from timecard_fix_stats($1::date)`, ['2028-03-01'])).rows
const sA = stats.find(x => x.store_id === stA)
ok('店ごとの直した回数・本人からの回数・100件あたり', sA && sA.fixes >= 2 && sA.from_staff === 1 && Number(sA.per100) > 0, JSON.stringify(sA))
ok('種類ごとの回数（退勤の押し忘れ）', sA.k_out >= 2)
ok('店長は人の名前（いちばん多い人）を見られない', await throws(() => q(`select * from timecard_fix_top_people($1,$2::date)`, [stA, '2028-03-01'])))
await as(MAS)
const top = (await q(`select * from timecard_fix_top_people($1,$2::date)`, [stA, '2028-03-01'])).rows
ok('本部は いちばん多い人を見られる', top[0]?.person_id === TARO.p && top[0]?.fixes >= 2)

// ---------- 9) お知らせの送信（cron 用） ----------
await role('service_role')
const un = (await q(`select * from timecard_notices_unpushed(1000)`)).rows
ok('送っていないお知らせが取れる', un.length > 0)
await one(`select timecard_notices_mark_pushed($1::uuid[])`, [un.map(x => x.id)])
ok('送ったら印が付く', (await q(`select * from timecard_notices_unpushed(1000)`)).rows.length === 0)
await role('anon')
ok('anon はお知らせの送信の関数を呼べない', await throws(() => q(`select * from timecard_notices_unpushed(10)`)))
await pg()

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
