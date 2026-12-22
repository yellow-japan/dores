// タイプ診断 v4（24問・いちばん近いを1つ・飛ばせる）＋スタッフで試す・見立て・診断のたしかめ。架空の人だけ。
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import * as TC from '../../../lib/type-check.ts'
const MIG = process.env.DORES_MIGRATIONS || new URL('../../migrations', import.meta.url).pathname
const Y = '0000ffff-0000-0000-0000-000000000001'
let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }

// ---------- 判定（lib/type-check.ts） ----------
const K = ['sun', 'support', 'care', 'challenge', 'steady']
const Qs = TC.QUESTIONS.map((q) => q.id)
const make = (list) => Object.fromEntries(list.map((k, i) => [Qs[i], k]).filter(([, k]) => k))
const rep = (k, n) => Array(n).fill(k)
ok('24問ある', Qs.length === 24)
let r = TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 300 })
ok('24問すべて太陽 → メイン太陽', r.main.join() === 'sun' && !r.balance && !r.insufficient && r.answered === 24 && r.total === 24)
r = TC.scoreTypeCheck({ version: 'v4', picks: make([...rep('sun', 7), ...rep('support', 5), ...rep('care', 4), ...rep('challenge', 4), ...rep('steady', 4)]), durationSec: 300 })
ok('答えがばらばら（最多7問）→ バランス', r.balance === true && r.main.join() === 'sun', `ratio ${r.ratio.sun}`)
r = TC.scoreTypeCheck({ version: 'v4', picks: make([...rep('sun', 8), ...rep('support', 5), ...rep('care', 4), ...rep('challenge', 4), ...rep('steady', 3)]), durationSec: 300 })
ok('最多8問（0.33）→ バランスでない', r.balance === false)
r = TC.scoreTypeCheck({ version: 'v4', picks: make(rep('care', 14)), durationSec: 300 })
ok('14問だけ → 判定できない（14問）', r.insufficient === true && r.answered === 14 && r.main.length === 0 && r.balance === false)
ok('判定できなくても数は参考で出る', r.counts.care === 14)
ok('判定できない → type_main は insufficient', TC.typeMainKey(r) === 'insufficient')
r = TC.scoreTypeCheck({ version: 'v4', picks: make([...rep('sun', 8), ...rep('care', 6), ...rep('support', 2), 'challenge', 'steady']), durationSec: 300 })
ok('18問で太陽8・気配り6 → メイン太陽・サブ気配り（割合）', r.main.join() === 'sun' && r.sub === 'care' && r.answered === 18 && Math.abs(r.ratio.sun - 8 / 18) < 1e-9 && r.balance === false)
r = TC.scoreTypeCheck({ version: 'v4', picks: {}, durationSec: 0 })
ok('1問も答えない → 判定できない', r.insufficient === true && r.answered === 0 && r.speedFlag === false)
let p = TC.togglePick({}, 'Q1', 'sun')
ok('選んだカードをもう一度押す → 外れる', TC.togglePick(p, 'Q1', 'sun').Q1 === undefined)
ok('別のカードを押す → そちらに変わる', TC.togglePick(p, 'Q1', 'care').Q1 === 'care')
ok('24問を60秒 → 速すぎるの印', TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 60 }).speedFlag === true)
ok('24問を120秒 → 印なし', TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 120 }).speedFlag === false)
const pos = (same) => Object.fromEntries(Qs.map((q, i) => [q, i < same ? 0 : 1 + (i % 4)]))
ok('答えた問題の8割以上で同じ位置 → 同じ位置ばかりの印', TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 300, positions: pos(20) }).patternFlag === true)
ok('7割なら印なし', TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 300, positions: pos(17) }).patternFlag === false)
const v3picks = Object.fromEntries(TC.QUESTIONS_V3.map((q, i) => [q.id, i < 12 ? 'care' : 'sun']))
r = TC.scoreTypeCheck({ version: 'v1', picks: v3picks, durationSec: 200 })
ok('v3 の古い答え → 今までどおりの計算（気配り12）', r.version === 'v1' && r.counts.care === 12 && r.main.join() === 'care' && TC.versionLabel(r.version) === 'v3')

// ---------- DB ----------
const db = new PGlite()
await db.exec(`create role anon;create role authenticated;create role service_role;grant anon to postgres;grant authenticated to postgres;grant service_role to postgres;create schema if not exists auth;create table if not exists auth.users(id uuid primary key,email text);create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::json->>'sub','')::uuid $$;create schema if not exists storage;create table if not exists storage.buckets(id text primary key,name text,public boolean default false);create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);alter table storage.objects enable row level security;`)
for (const f of readdirSync(MIG).filter(f => f.endsWith('.sql')).sort())
  await db.exec(readFileSync(path.join(MIG, f), 'utf8').replace(/create extension if not exists pgcrypto;/gi, ''))
await db.exec(`grant usage on schema public to anon,authenticated,service_role;grant select,insert,update,delete on all tables in schema public to anon,authenticated,service_role;`)
const q = (s, a = []) => db.query(s, a); const one = async (s, a = []) => (await q(s, a)).rows[0]
const claims = async (sub) => q(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify(sub ? { sub, aal: 'aal1', role: 'authenticated' } : { role: 'authenticated' })])
const role = async (x) => q(`select set_config('role',$1,false)`, [x])
const uid = async () => (await one(`select gen_random_uuid() id`)).id
const throws = async (s, a = []) => { try { await q(s, a); return null } catch (e) { return e.message } }
await one(`insert into companies(tenant_id,name,company_type) values ($1,'C','own') returning id`, [Y])
const brand = (await one(`insert into brands(tenant_id,name) values ($1,'B') returning id`, [Y])).id
const comp = (await one(`select id from companies where tenant_id=$1`, [Y])).id
const area1 = (await one(`insert into areas(tenant_id,name) values ($1,'A1') returning id`, [Y])).id
const stA = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S001','テスト店A',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
const stB = (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type) values ($1,'S002','テスト店B',$2,$3,$4,'direct') returning id`, [Y, brand, comp, area1])).id
async function person(code, kind, role_, store) {
  const u = await uid(); await q(`insert into auth.users(id,email) values ($1,$2)`, [u, code + '@x'])
  const id = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,auth_user_id,joined_on) values ($1,$2,$2,'active',$3,current_date) returning id`, [Y, code, u])).id
  await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,current_date)`, [Y, id, kind])
  if (role_) await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,current_date)`, [Y, id, role_, role_ === 'MAS' ? 'all' : 'store', role_ === 'MAS' ? null : store])
  if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',current_date)`, [Y, id, store])
  return { u, p: id }
}
const MAS = await person('本部', 'employee', 'MAS', null)
const LEAA = await person('店長A', 'employee', 'LEA', stA)
const LEAB = await person('店長B', 'employee', 'LEA', stB)
const SA = await person('スタッフA', 'part_time', null, stA)
const SB = await person('スタッフB', 'part_time', null, stB)
await q(`insert into tenant_features(tenant_id,feature_key,state) values ($1,'recruit_type_check','available') on conflict (tenant_id,feature_key) do update set state='available'`, [Y])
await role('authenticated')

// 試すリンク
await claims(LEAA.u)
ok('店長はリンクを作れない', ((await throws(`select create_type_check_trial_link($1,14)`, [stA])) ?? '').includes('権限'))
await claims(MAS.u)
const token = (await one(`select create_type_check_trial_link($1,14) t`, [stA])).t
ok('本部は店ごとのリンクを作れる', typeof token === 'string' && token.length >= 32)
await claims(SB.u)
ok('ほかの店のスタッフは使えない', (await one(`select type_check_trial_meta($1) m`, [token])).m.valid === false)
await claims(SA.u)
ok('その店のスタッフは開ける', (await one(`select type_check_trial_meta($1) m`, [token])).m.valid === true)
ok('v4 以外の結果は保存できない', ((await throws(`select submit_type_check_trial($1,'{}'::jsonb,$2::jsonb)`, [token, JSON.stringify({ version: 'v1', main: ['sun'] })])) ?? '').includes('そろって'))
const res = TC.scoreTypeCheck({ version: 'v4', picks: make(rep('care', 20)), durationSec: 200 })
await one(`select submit_type_check_trial($1,$2::jsonb,$3::jsonb)`, [token, JSON.stringify({ picks: make(rep('care', 20)) }), JSON.stringify(res)])
ok('スタッフは答えを送れる', true)
ok('本人は自分の結果を見られない', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 0)

// 見立てを入れる前は隠れる
await claims(LEAA.u)
ok('見立て前：店長に結果が見えない', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 0)
const st0 = (await one(`select type_check_person_status($1) s`, [SA.p])).s
ok('見立て前：hidden・見立てを入れられる', st0.hidden === true && st0.can_rate === true && st0.has_trial === true)
await claims(MAS.u)
ok('見立て前：本部にも見えない', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 0)
await claims(LEAB.u)
ok('店長がほかの店のスタッフに見立て → できない', ((await throws(`select set_type_check_rating($1,'care')`, [SA.p])) ?? '').includes('権限'))
ok('ほかの店の店長には status も出ない', (await one(`select type_check_person_status($1) s`, [SA.p])).s.visible === false)
await claims(LEAA.u)
ok('タイプ以外は選べない', ((await throws(`select set_type_check_rating($1,'balance')`, [SA.p])) ?? '').includes('タイプ'))
await one(`select set_type_check_rating($1,'care')`, [SA.p])
ok('見立て後：店長に結果が見える', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 1)
const ptc = await one(`select source, version, result from person_type_check where person_id=$1`, [SA.p])
ok('source=staff_trial・v4・結果の全部', ptc.source === 'staff_trial' && ptc.version === 'v4' && ptc.result.counts.care === 20 && ptc.result.answered === 20)
await claims(MAS.u)
ok('見立て後：本部にも見える', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 1)

// もう1回答える（2回答えた人）
await claims(SA.u)
await one(`select submit_type_check_trial($1,$2::jsonb,$3::jsonb)`, [token, JSON.stringify({ picks: make([...rep('care', 18), ...rep('sun', 4)]) }), JSON.stringify(TC.scoreTypeCheck({ version: 'v4', picks: make([...rep('care', 18), ...rep('sun', 4)]), durationSec: 200 }))])

// 期限切れ・止めたリンク
await role('postgres'); await q(`update type_check_trial_links set expires_at = now() - interval '1 day'`); await role('authenticated')
await claims(SA.u)
ok('期限切れのリンクは使えない', ((await throws(`select submit_type_check_trial($1,'{}'::jsonb,$2::jsonb)`, [token, JSON.stringify(res)])) ?? '').includes('使えません'))

// 応募：v3 と v4 の版・採用で履歴へ
await role('postgres')
const atok = 'tok-v4-test'
const th = (await one(`select encode(sha256(convert_to($1,'UTF8')),'hex') h`, [atok])).h
await q(`insert into interview_sessions(tenant_id,token_hash,label,is_open,expires_at,created_by) values ($1,$2,'テスト',true, now()+interval '7 days', $3)`, [Y, th, MAS.p])
await role('authenticated'); await claims(null)
const old = TC.scoreTypeCheck({ version: 'v1', picks: v3picks, durationSec: 200 })
await one(`select submit_application($1,$2::jsonb,null,null)`, [atok, JSON.stringify({ name: 'テスト古い', store_id: stA, answers: { type_check: { version: 'v1', picks: v3picks, durationSec: 200, result: old } } })])
const nres = TC.scoreTypeCheck({ version: 'v4', picks: make(rep('sun', 24)), durationSec: 300 })
await one(`select submit_application($1,$2::jsonb,null,null)`, [atok, JSON.stringify({ name: 'テスト新しい', store_id: stA, answers: { type_check: { version: 'v4', picks: make(rep('sun', 24)), durationSec: 300, result: nres } } })])
const zres = TC.scoreTypeCheck({ version: 'v4', picks: {}, durationSec: 0 })
await one(`select submit_application($1,$2::jsonb,null,null)`, [atok, JSON.stringify({ name: 'テスト答えない', store_id: stA, answers: { type_check: { version: 'v4', picks: {}, durationSec: 0, result: zres } } })])
await claims(MAS.u)
const apps = (await q(`select applicant_name n, type_main, type_version from applications order by created_at`)).rows
ok('v3 の古い答え → type_main が入り、版は v1（v3）', apps[0].type_main === 'care' && apps[0].type_version === 'v1')
ok('v4 → type_main=sun・版 v4', apps[1].type_main === 'sun' && apps[1].type_version === 'v4')
ok('v3・v4 を合わせて type_main で数えられる', Number((await one(`select count(*) c from applications where type_main in ('care','sun')`)).c) === 2)
ok('診断を1問も答えない → 応募は送れる・type_main=insufficient', (await one(`select type_main from applications where applicant_name='テスト答えない'`)).type_main === 'insufficient')
const appNew = await one(`select id from applications where applicant_name='テスト新しい'`)
const hired = (await one(`select hire_applicant($1) pid`, [appNew.id])).pid
const hptc = await one(`select source, version, main, result from person_type_check where person_id=$1`, [hired])
ok('v4 で採用 → 名簿に結果の全部（答えた数つき）', hptc.source === 'application' && hptc.version === 'v4' && hptc.result.answered === 24 && hptc.main.join() === 'sun')
await role('postgres')
ok('採用で答えの履歴にも入る', Number((await one(`select count(*) c from type_check_responses where person_id=$1 and source='application'`, [hired])).c) === 1)
await role('authenticated'); await claims(MAS.u)
ok('本部も履歴の表を直接は読めない', Number((await one(`select count(*) c from type_check_responses`)).c) === 0)

// 診断のたしかめ
await claims(LEAA.u)
ok('診断のたしかめを店長が開く → 見られない', ((await throws(`select type_check_validation_data()`)) ?? '').includes('権限'))
await claims(MAS.u)
const vd = (await one(`select type_check_validation_data() d`)).d
ok('元データに名前・IDが入っていない', !JSON.stringify(vd).includes(SA.p) && !JSON.stringify(vd).includes('テスト'))
const v = TC.computeValidation(vd)
ok('見立てと診断が合った割合（気配り=気配り）', v.agreement.total === 1 && v.agreement.match === 1 && v.agreement.byType.care.match === 1)
ok('2回答えた人：最後の2回のメインが同じ', v.retest.people === 1 && v.retest.same === 1)
// 答え：スタッフA 2回（気配り20・気配り18+太陽4）・採用した人（太陽24）・答えない応募者（0問・判定できない）
ok('v4 の答え4件・判定できた3件', v.v4Count === 4 && v.judgedCount === 3, `${v.v4Count}/${v.judgedCount}`)
const q1 = v.questions[0]
ok('問題ごと：飛ばされた割合（4人中1人）', Math.abs(q1.skipShare - 0.25) < 1e-9 && q1.manySkips === true)
ok('問題ごと：3人中2人が同じ（67%）→ 集まりの印なし', Math.abs(q1.topShare - 2 / 3) < 1e-9 && q1.skewed === false)
ok('問題ごと：選んだ答えのタイプ＝最終メインの割合', q1.hitRate === 1)
const fake = TC.computeValidation({ pairs: [], responses: [1, 2, 3, 4].map((i) => { const pk = make(rep(i < 4 ? 'care' : 'sun', 20)); return { who: null, source: 'application', version: 'v4', picks: pk, result: TC.scoreTypeCheck({ version: 'v4', picks: pk, durationSec: 300 }) } }) })
ok('問題ごと：4人中3人（75%）→ 集まりの印', fake.questions[0].skewed === true)
ok('バランスの試算（今のしきい値 0.30・該当0人）', v.balanceSim.find((b) => b.current).threshold === 0.3 && v.balanceSim.every((b) => b.count === 0))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
