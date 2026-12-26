// 名簿の取り込み：DO'reS で手で登録した社員（ポータルの番号なし）と同じ名前の人がポータルに新しく出たら、新しく作らずに「要確認」にする。
//  （pglite は使わない。lib/roster-sync.ts の組み立てだけを確かめる。架空の名前だけ）
import { buildPlan } from '../../../lib/roster-sync.ts'
let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
const sheets = (empRows, partRows) => ({
  store: { header: ['id', '店舗名', 'エリア', '店長', '担当'], rows: [['D1', 'テスト店A', 'エリア1', '', '']] },
  emp: { header: ['id', '氏名', '在籍', '担当店', '退社日'], rows: empRows },
  part: { header: ['id', '氏名', '店舗', 'ステータス'], rows: partRows },
})
const state = (legacy = []) => ({
  legacyToPid: new Map(legacy), pidToLegacy: new Map(legacy.map(([c, p]) => [p, c])),
  person: new Map([['KEEP', { status: 'active', registered: true, name: 'テスト 太郎' }], ['OLD', { status: 'resigned', registered: false, name: 'テスト三郎' }]]),
  extToStore: new Map([['D1', 'S1']]), curStore: new Map([['KEEP', 'S1']]), grants: [], reservedPersons: new Set(),
})
const emp = [['mem-1', 'テスト太郎', '在籍', 'D1', ''], ['mem-2', 'テスト次郎', '在籍', 'D1', ''], ['mem-3', 'テスト三郎', '在籍', 'D1', '']]
const part = [['PT-1', 'テスト太郎', 'D1', '在籍']]
let plan = buildPlan(sheets(emp, part), state())
const adds = plan.ops.filter((o) => o.op === 'add').map((o) => o.legacy)
const same = plan.review.find((r) => r.type === 'same_name')
ok('手で登録した社員と同じ名前（空白ちがい）の社員は、新しく作らない', !adds.includes('mem-1'), adds.join(','))
ok('かわりに「要確認：同じ名前の社員」に出て、その人がわかる', same?.legacy === 'mem-1' && same?.samePersonId === 'KEEP', JSON.stringify(same))
ok('ちがう名前の社員は今までどおり追加', adds.includes('mem-2'))
ok('退職した人と同じ名前なら追加（在籍の人だけを見る）', adds.includes('mem-3'))
ok('アルバイトは同じ名前でも今までどおり追加（同じ名前の別人が多い）', adds.includes('PT-1'))
// 「同じ人（番号を付ける）」のあと＝ポータル番号がその人に付いている
plan = buildPlan(sheets(emp, part), state([['mem-1', 'KEEP']]))
ok('番号を付けたあとは、同じ人として扱う（追加も要確認もしない）', !plan.ops.some((o) => o.op === 'add' && o.legacy === 'mem-1') && !plan.review.some((r) => r.type === 'same_name'))
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
