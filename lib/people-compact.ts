// 人材の一覧を画面に送るときの、ちぢめた形（react・@/ に依存しない＝pglite のテストから直接読む）。
//   1人＝配列1つ（項目名は送らない）。店の名前とエリアは店ごとに1回だけ。
//   ログインのID（auth_user_id）は「登録ずみか」の印（1/0）だけにする（IDそのものは画面に送らない）。
import type { PersonLite } from "./people";

export type CompactPeople = {
  stores: Record<string, [string | null, string | null]>; // store_id → [店名, area_id]
  // [id, 名前, 番号, 登録ずみ(1/0), 区分(e/p), store_id, 役職, ランク, トップドリーマー(1/0), roles(カンマ区切り), 退職日]
  rows: [string, string, string, 0 | 1, "e" | "p", string | null, string | null, string | null, 0 | 1, string, string | null][];
};

export function compactPeople(list: PersonLite[], keepLeft = false): CompactPeople {
  const stores: CompactPeople["stores"] = {};
  const rows: CompactPeople["rows"] = list.map((p) => {
    // 店名・エリアは店ごとに1回（見えない人がいて null のときは、見えている人の値を使う）
    if (p.store_id) {
      const cur = stores[p.store_id];
      if (!cur) stores[p.store_id] = [p.store_name, p.area_id];
      else stores[p.store_id] = [cur[0] ?? p.store_name, cur[1] ?? p.area_id];
    }
    return [
      p.id, p.display_name, p.employee_code, p.auth_user_id ? 1 : 0, p.kind === "part" ? "p" : "e",
      p.store_id, p.position, p.rank_name, p.isTopDreamer ? 1 : 0, p.roles.join(","), keepLeft ? p.left_on : null,
    ];
  });
  return { stores, rows };
}

export function expandPeople(c: CompactPeople): PersonLite[] {
  return c.rows.map(([id, name, code, reg, kind, storeId, position, rank, top, roles, left]) => {
    const st = storeId ? c.stores[storeId] : undefined;
    return {
      id, display_name: name, employee_code: code,
      auth_user_id: reg ? "1" : null, employment_status: "", kind: kind === "p" ? "part" : "employee",
      store_id: storeId, store_name: st?.[0] ?? null, area_id: storeId ? (st?.[1] ?? null) : null,
      position, rank_name: rank, isTopDreamer: top === 1, joined_on: null, left_on: left,
      roles: roles ? roles.split(",") : [],
    };
  });
}
