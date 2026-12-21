// タイプ診断 v4（近い・遠い）＋スタッフで試す・見立て・診断のたしかめ。架空の人だけ。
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
const all = (most, least) => Object.fromEntries(TC.QUESTIONS.map((q) => [q.id, { most, least }]))
let r = TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 300 })
ok('全問 近い=太陽・遠い=コツコツ → 太陽+18・コツコツ−18', r.scores.sun === 18 && r.scores.steady === -18, JSON.stringify(r.scores))
ok('メイン太陽・バランスでない', r.main.join() === 'sun' && r.balance === false)
ok('苦手寄り=コツコツ', JSON.stringify(r.weak) === '["steady"]')
ok('サブ＝2番目が0以下なら無し', r.sub === null)
const spread = Object.fromEntries(TC.QUESTIONS.map((q, i) => [q.id, { most: K[i % 5], least: K[(i + 1) % 5] }]))
r = TC.scoreTypeCheck({ version: 'v4', picks: spread, durationSec: 300 })
ok('近いがばらばら（どれも+4以下）→ バランス', r.balance === true && Math.max(...K.map((k) => r.scores[k])) <= TC.V4_RULES.BALANCE_MAX, JSON.stringify(r.scores))
ok('最低点が−4より上 → 苦手寄りなし', r.weak === null)
let p = TC.applyPick({}, 'Q1', 'sun', 'most')
ok('同じ答えで 近い・遠い は押せない（変わらない）', TC.applyPick(p, 'Q1', 'sun', 'least') === p)
p = TC.applyPick(p, 'Q1', 'care', 'most')
ok('別の答えで押すと前の選択は外れる', p.Q1.most === 'care')
const missing = all('sun', 'steady'); delete missing.Q7.least
ok('1問だけ遠いが未選択 → そろっていない（送れない）', TC.typeCheckComplete(missing) === false && TC.typeCheckComplete(all('sun', 'steady')) === true)
ok('80秒 → 速すぎるの印', TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 80 }).speedFlag === true)
ok('120秒 → 印なし', TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 120 }).speedFlag === false)
const posSame = Object.fromEntries(TC.QUESTIONS.map((q, i) => [q.id, i < 14 ? { most: 0, least: 4 } : { most: 2, least: 1 }]))
const posMix = Object.fromEntries(TC.QUESTIONS.map((q, i) => [q.id, i < 13 ? { most: 0, least: 4 } : { most: 2, least: 1 }]))
ok('位置が14問同じ → 同じ位置ばかりの印', TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 300, positions: posSame }).patternFlag === true)
ok('13問なら印なし', TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 300, positions: posMix }).patternFlag === false)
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
const res = TC.scoreTypeCheck({ version: 'v4', picks: all('care', 'challenge'), durationSec: 200 })
await one(`select submit_type_check_trial($1,$2::jsonb,$3::jsonb)`, [token, JSON.stringify({ picks: all('care', 'challenge') }), JSON.stringify(res)])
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
ok('source=staff_trial・v4・結果の全部', ptc.source === 'staff_trial' && ptc.version === 'v4' && ptc.result.scores.care === 18)
await claims(MAS.u)
ok('見立て後：本部にも見える', Number((await one(`select count(*) c from person_type_check where person_id=$1`, [SA.p])).c) === 1)

// もう1回答える（2回答えた人）
await claims(SA.u)
await one(`select submit_type_check_trial($1,$2::jsonb,$3::jsonb)`, [token, JSON.stringify({ picks: all('care', 'sun') }), JSON.stringify(TC.scoreTypeCheck({ version: 'v4', picks: all('care', 'sun'), durationSec: 200 }))])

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
const nres = TC.scoreTypeCheck({ version: 'v4', picks: all('sun', 'steady'), durationSec: 300 })
await one(`select submit_application($1,$2::jsonb,null,null)`, [atok, JSON.stringify({ name: 'テスト新しい', store_id: stA, answers: { type_check: { version: 'v4', picks: all('sun', 'steady'), durationSec: 300, result: nres } } })])
await claims(MAS.u)
const apps = (await q(`select applicant_name n, type_main, type_version from applications order by created_at`)).rows
ok('v3 の古い答え → type_main が入り、版は v1（v3）', apps[0].type_main === 'care' && apps[0].type_version === 'v1')
ok('v4 → type_main=sun・版 v4', apps[1].type_main === 'sun' && apps[1].type_version === 'v4')
ok('v3・v4 を合わせて type_main で数えられる', Number((await one(`select count(*) c from applications where type_main is not null`)).c) === 2)
const appNew = await one(`select id from applications where applicant_name='テスト新しい'`)
const hired = (await one(`select hire_applicant($1) pid`, [appNew.id])).pid
const hptc = await one(`select source, version, result from person_type_check where person_id=$1`, [hired])
ok('v4 で採用 → 名簿に結果の全部（苦手寄りつき）', hptc.source === 'application' && hptc.version === 'v4' && JSON.stringify(hptc.result.weak) === '["steady"]')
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
ok('問題ごと：3人中2人が同じ（67%）→ 印なし', v.v4Count === 3 && v.questions[0].n === 3 && Math.abs(v.questions[0].topShare - 2 / 3) < 1e-9 && v.questions[0].skewed === false)
const fake = TC.computeValidation({ pairs: [], responses: [1, 2, 3, 4].map((i) => ({ who: null, source: 'application', version: 'v4', picks: all(i < 4 ? 'care' : 'sun', 'steady'), result: TC.scoreTypeCheck({ version: 'v4', picks: all(i < 4 ? 'care' : 'sun', 'steady'), durationSec: 300 }) })) })
ok('問題ごと：4人中3人（75%）→ 集まりの印', fake.questions[0].skewed === true)
ok('問題ごと：近い＝最終メインの割合', v.questions[0].hitRate === 1)
ok('バランスの試算（+4 以下の人数）', v.balanceSim.find((b) => b.current).threshold === 4 && v.balanceSim.every((b) => b.count === 0))

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
