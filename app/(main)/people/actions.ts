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

// 日報を書かない人（代表など）の設定。本部(MAS)だけ。DBの set_daily_report_exempt が権限を見る。
export async function setDailyReportExempt(personId: string, exempt: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_daily_report_exempt", { p_person: personId, p_exempt: exempt });
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath(`/people/person/${personId}`);
  revalidatePath("/people");
  return { ok: true as const };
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

// ---- 人を追加（本部だけ）----
export type AddPersonInput = {
  name: string;
  employee_code?: string | null;   // 空なら自動採番
  kind: "employee" | "part";
  primary_store: string;
  concurrent_stores?: string[] | null;
  roles?: RoleInput[] | null;
  rank_id?: string | null;
  is_top_dreamer?: boolean | null;
  joined_on?: string | null;
  reason?: string | null;
};
export type SimilarPerson = { id: string; display_name: string; employee_code: string; store_name: string };

function addArgs(i: AddPersonInput) {
  return {
    p_name: i.name,
    p_employee_code: i.employee_code?.trim() || null,
    p_kind: i.kind,
    p_primary_store: i.primary_store,
    p_concurrent_stores: i.concurrent_stores ?? null,
    p_roles: i.roles ?? null,
    p_rank: i.rank_id ?? null,
    p_is_top_dreamer: i.is_top_dreamer ?? null,
    p_joined_on: i.joined_on ?? null,
    p_reason: i.reason ?? null,
  };
}

// 1人追加。confirmed=false のときは先に「会社の中の同名」を調べ、いたら警告を返す（止めない）。
export async function addPerson(input: AddPersonInput, confirmed = false) {
  const supabase = await createClient();
  if (!confirmed) {
    const { data: sim } = await supabase.rpc("similar_people", { p_name: input.name, p_primary_store: input.primary_store });
    const similar = (sim ?? []) as SimilarPerson[];
    if (similar.length > 0) return { ok: false as const, warning: true as const, similar };
  }
  const { data, error } = await supabase.rpc("add_person", addArgs(input));
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath("/people");
  const res = data as { person_id: string; employee_code: string };
  return { ok: true as const, person_id: res.person_id, employee_code: res.employee_code };
}

// まとめて追加。1行ずつ add_person（類似警告はスキップ）。止まった人は理由つきで返す。
export async function addPeopleBulk(rows: AddPersonInput[]) {
  const supabase = await createClient();
  const added: { name: string; employee_code: string }[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const r of rows) {
    const { data, error } = await supabase.rpc("add_person", addArgs(r));
    if (error) failed.push({ name: r.name, error: clean(error.message) });
    else added.push({ name: r.name, employee_code: (data as { employee_code: string }).employee_code });
  }
  revalidatePath("/people");
  return { ok: failed.length === 0, added, failed };
}

// ── 同じ人としてまとめる（本部だけ・1組ずつ）。DBの merge_person_preview / merge_person / unmerge_person が権限を見る。
export type MergePreviewRow = { what: string; n: number; note: string | null };
// 重複の方を番号（Y000xx）で探して、移る件数を返す（何も変えない）
export async function previewMerge(keepId: string, dupCode: string) {
  const supabase = await createClient();
  const code = dupCode.trim().toUpperCase();
  if (!code) return { ok: false as const, error: "重複の方の番号を入れてください" };
  const { data: dup } = await supabase.from("people").select("id, display_name, employee_code, employment_status, auth_user_id").eq("employee_code", code).maybeSingle();
  if (!dup) return { ok: false as const, error: `${code} の人が見つかりません` };
  const { data, error } = await supabase.rpc("merge_person_preview", { p_keep: keepId, p_dup: dup.id });
  if (error) return { ok: false as const, error: clean(error.message) };
  return { ok: true as const, dup: { id: dup.id as string, name: dup.display_name as string, code: dup.employee_code as string, registered: !!dup.auth_user_id }, rows: (data ?? []) as MergePreviewRow[] };
}
export async function doMerge(keepId: string, dupId: string, note: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("merge_person", { p_keep: keepId, p_dup: dupId, p_note: note.trim() || null });
  if (error) return { ok: false as const, error: clean(error.message) };
  revalidatePath(`/people/person/${keepId}`); revalidatePath(`/people/person/${dupId}`); revalidatePath("/people");
  const r = data as { moved: number; conflicts: { t: string; why: string; date?: string }[] };
  return { ok: true as const, moved: r.moved, conflicts: r.conflicts ?? [] };
}
export async function undoMerge(mergeId: string, personIds: string[]) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("unmerge_person", { p_merge_id: mergeId });
  if (error) return { ok: false as const, error: clean(error.message) };
  for (const id of personIds) revalidatePath(`/people/person/${id}`);
  revalidatePath("/people");
  return { ok: true as const };
}
