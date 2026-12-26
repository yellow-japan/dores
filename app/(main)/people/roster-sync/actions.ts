"use server";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

function err(e: { message: string } | null): string | null {
  return e ? e.message.replace(/^.*:\s*/, "") : null;
}

// 名簿取り込みの設定（本部だけ）。スプレッドシートはURLでもIDでもOK。
export async function saveRosterConfig(input: { url: string; sheetStore: string; sheetEmp: string; sheetPart: string; enabled: boolean }) {
  const supabase = await createClient();
  const m = input.url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  const id = (m ? m[1] : input.url).trim();
  const { error } = await supabase.rpc("set_roster_sync_config", {
    p_spreadsheet: id, p_store: input.sheetStore, p_emp: input.sheetEmp, p_part: input.sheetPart, p_enabled: input.enabled,
  });
  return { ok: !error, error: err(error) };
}

// 名簿の取り込みの「同じ名前の社員」：同じ人なら、その人にポータルの番号（旧番号）を付ける。本部だけ（DBの add_legacy_code が見る）。
export async function attachPortalNumber(personId: string, legacy: string) {
  const supabase = await createClient();
  const code = legacy.trim();
  if (!code) return { ok: false as const, error: "番号がありません" };
  const { data: p } = await supabase.from("people").select("tenant_id").eq("id", personId).maybeSingle();
  if (!p) return { ok: false as const, error: "人が見つかりません" };
  const { data: used } = await supabase.from("person_codes").select("id").eq("kind", "legacy").eq("code", code).limit(1);
  if ((used ?? []).length > 0) return { ok: false as const, error: "その番号はもうほかの人に付いています" };
  const { error } = await supabase.rpc("add_legacy_code", { p_tenant: p.tenant_id, p_person: personId, p_code: code });
  if (error) return { ok: false as const, error: error.message.replace(/^.*:\s*/, "") };
  revalidatePath("/people/roster-sync"); revalidatePath(`/people/person/${personId}`);
  return { ok: true as const };
}
