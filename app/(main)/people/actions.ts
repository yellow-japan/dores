"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

// 立場（区分・役職＝複数・ランク・所属・トップドリーマー・見られる段階）の設定。本部(MAS)だけ。
// DBの set_person_position が権限を見る。null の項目は「変えない」。
export type RoleInput = { role: "LEA" | "AREA" | "MGR" | "MAS"; scope?: "area" | "store"; scope_id?: string | null };
export type PositionInput = {
  person_id: string;
  kind?: "employee" | "part" | null;
  roles?: RoleInput[] | null;          // 役職の集合（null=変えない / []=役職なし）
  primary_store?: string | null;
  concurrent_stores?: string[] | null; // null=変えない / []=全部やめる
  rank_id?: string | null;
  is_top_dreamer?: boolean | null;
  override_level?: "none" | "LEA" | "AREA" | "MAS" | null; // null=変えない / none=解除
  override_scope_ids?: string[] | null;                   // LEA=店 / AREA=エリア
  override_expires?: string | null;                       // いつまで（YYYY-MM-DD / null=無期限）
  effective_on?: string | null;
  reason?: string | null;
};

function rpcArgs(i: Omit<PositionInput, "person_id">) {
  return {
    p_kind: i.kind ?? null,
    p_roles: i.roles ?? null,
    p_primary_store: i.primary_store ?? null,
    p_concurrent_stores: i.concurrent_stores ?? null,
    p_rank: i.rank_id ?? null,
    p_is_top_dreamer: i.is_top_dreamer ?? null,
    p_override_level: i.override_level ?? null,
    p_override_scope_ids: i.override_scope_ids ?? null,
    p_override_expires: i.override_expires ?? null,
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
    ...rpcArgs(input),
  });
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath("/people");
  const res = data as { people?: number; changed?: number } | null;
  return { ok: true as const, people: res?.people ?? 0, changed: res?.changed ?? 0 };
}
