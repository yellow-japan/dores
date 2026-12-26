// 人材の一覧を画面に送るときの「ちぢめた形」（lib/people-compact.ts）の回帰。
//  ちぢめて→もどすと、画面で使う項目がぴったり同じ。ログインIDは送らない（印だけ）。大きさが半分以下。データは架空。
const LIB = new URL('../../../lib/people-compact.ts', import.meta.url).pathname
const { compactPeople, expandPeople } = await import(LIB)
let pass = 0, fail = 0
const ok = (n, c, x = '') => { (c ? pass++ : fail++); console.log(`${c ? '✅' : '❌'} ${n}${x ? '  ' + x : ''}`) }
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const stores = Array.from({ length: 17 }, (_, i) => ({ id: uuid(9000 + i), name: `テスト店${i}`, area: uuid(8000 + (i % 4)) }))
const people = Array.from({ length: 540 }, (_, i) => {
  const s = i % 23 === 0 ? null : stores[i % stores.length]
  return {
    id: uuid(i), display_name: `テスト${i}`, employee_code: i % 3 ? `YA${String(i).padStart(5, '0')}` : `Y${String(i).padStart(5, '0')}`,
    auth_user_id: i % 2 ? uuid(50000 + i) : null, employment_status: 'active', kind: i % 3 ? 'part' : 'employee',
    store_id: s?.id ?? null, store_name: s ? (i % 97 === 0 ? null : s.name) : null, area_id: s?.area ?? null,
    position: i % 50 === 0 ? '店長' : null, rank_name: i % 5 ? `ランク${i % 4}` : null, isTopDreamer: i % 41 === 0,
    joined_on: '2028-01-01', left_on: i % 7 === 0 ? '2028-02-01' : null, roles: i % 3 ? ['PART'] : ['MEM', ...(i % 50 === 0 ? ['LEA'] : [])],
  }
})
// 店名が null の人が同じ店にいても、店ごとの名前は見えている人の値になる（下でそろえて比べる）
for (const p of people) if (p.store_id) p.store_name = stores.find((s) => s.id === p.store_id).name
const back = expandPeople(compactPeople(people))
const KEYS = ['id', 'display_name', 'employee_code', 'kind', 'store_id', 'store_name', 'area_id', 'position', 'rank_name', 'isTopDreamer', 'roles']
let same = true
for (let i = 0; i < people.length; i++) for (const k of KEYS) if (JSON.stringify(people[i][k]) !== JSON.stringify(back[i][k])) { same = false; console.log('  ちがう', i, k) }
ok('ちぢめて→もどすと、画面で使う項目が540人ぶんぴったり同じ', same && back.length === 540)
ok('登録ずみの印：ログインIDがある人だけ', back.every((b, i) => !!b.auth_user_id === !!people[i].auth_user_id))
const json = JSON.stringify(compactPeople(people))
ok('ログインIDそのものは送らない', !people.some((p) => p.auth_user_id && json.includes(p.auth_user_id)))
ok('退職日：ふだんの一覧では送らない', expandPeople(compactPeople(people)).every((b) => b.left_on === null))
ok('退職日：退職フォルダーでは送る', expandPeople(compactPeople(people, true)).every((b, i) => b.left_on === people[i].left_on))
const before = JSON.stringify(people).length, after = json.length
ok('大きさが半分以下', after < before / 2, `${Math.round(before / 1024)}KB → ${Math.round(after / 1024)}KB`)
ok('空でもこわれない', expandPeople(compactPeople([])).length === 0)
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
