"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

// 立場（区分・役職・ランク・所属・トップドリーマー）の設定。本部(MAS)だけ。DBの set_person_position が権限を見る。
// null の項目は「変えない」。role は 'none'|'LEA'|'AREA'|'MAS'、kind は 'employee'|'part'。
export type PositionInput = {
  person_id: string;
  kind?: "employee" | "part" | null;
  role?: "none" | "LEA" | "AREA" | "MAS" | null;
  role_scope_id?: string | null;      // LEA=店ID / AREA=エリアID
  primary_store?: string | null;
  concurrent_stores?: string[] | null; // null=変えない / []=全部やめる
  rank_id?: string | null;
  is_top_dreamer?: boolean | null;
  effective_on?: string | null;        // YYYY-MM-DD（null=今日）
  reason?: string | null;
};

function rpcArgs(i: PositionInput) {
  return {
    p_kind: i.kind ?? null,
    p_role: i.role ?? null,
    p_role_scope_id: i.role_scope_id ?? null,
    p_primary_store: i.primary_store ?? null,
    p_concurrent_stores: i.concurrent_stores ?? null,
    p_rank: i.rank_id ?? null,
    p_is_top_dreamer: i.is_top_dreamer ?? null,
    p_effective_on: i.effective_on ?? null,
    p_reason: i.reason ?? null,
  };
}

const clean = (m: string) => m.replace(/^.*:\s*/, "");

// 1人分（個人ページの立場カード）
export async function savePersonPosition(input: PositionInput) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_person_position", {
    p_person: input.person_id,
    ...rpcArgs(input),
  });
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath(`/people/person/${input.person_id}`);
  revalidatePath("/people");
  return { ok: true as const, changed: (data as { changed?: number } | null)?.changed ?? 0 };
}

// まとめて（一覧で複数選択）。同じ値を全員に適用。
export async function savePeoplePositionsBulk(personIds: string[], input: Omit<PositionInput, "person_id">) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_people_positions_bulk", {
    p_people: personIds,
    ...rpcArgs({ person_id: "", ...input }),
  });
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath("/people");
  const res = data as { people?: number; changed?: number } | null;
  return { ok: true as const, people: res?.people ?? 0, changed: res?.changed ?? 0 };
}
