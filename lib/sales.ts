import type { SupabaseClient } from "@supabase/supabase-js";

// 売上取り込みのデータ層。見える範囲は RLS（can_see_sales）。本部だけが対応表・記録・設定を読める。

export async function isMas(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase.rpc("is_mas");
  return data === true;
}

// ---- 取り込みの記録 ----
export type ImportStatus = "success" | "partial" | "failed" | "skipped";
export const IMPORT_STATUS_LABEL: Record<ImportStatus, string> = {
  success: "成功", partial: "一部保留", failed: "失敗", skipped: "対象外",
};
export const IMPORT_SOURCE_LABEL: Record<string, string> = { auto: "自動", manual: "手動", backfill: "過去分" };

export type HeldRow = { name: string; reason: string };
export type ImportLogRow = {
  id: string;
  source_file: string;
  period_from: string | null;
  period_to: string | null;
  status: ImportStatus;
  imported_count: number;
  held_rows: HeldRow[];
  note: string | null;
  source: string;
  moved_to: string | null;
  created_at: string;
};

export async function getImportLogs(supabase: SupabaseClient, limit = 60): Promise<ImportLogRow[]> {
  const { data } = await supabase
    .from("sales_import_log")
    .select("id, source_file, period_from, period_to, status, imported_count, held_rows, note, source, moved_to, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as ImportLogRow[];
}

// 取り込めた日（カレンダー用）。その月に売上が1店でも入っている日。
export async function getImportedDays(supabase: SupabaseClient, ym: string): Promise<Set<string>> {
  const from = `${ym}-01`;
  const to = monthEnd(ym);
  const { data } = await supabase
    .from("store_daily_sales")
    .select("business_date")
    .gte("business_date", from)
    .lte("business_date", to);
  const days = new Set<string>();
  for (const r of (data ?? []) as { business_date: string }[]) days.add(r.business_date);
  return days;
}

// ---- 店名の対応表 ----
export type StoreMapRow = { id: string; dinii_name: string; store_id: string; store_name: string };
type RawMap = { id: string; dinii_name: string; store_id: string; stores: { name: string } | null };

export async function getStoreMap(supabase: SupabaseClient): Promise<StoreMapRow[]> {
  const { data } = await supabase
    .from("dinii_store_map")
    .select("id, dinii_name, store_id, stores(name)")
    .order("dinii_name");
  return ((data ?? []) as unknown as RawMap[]).map((m) => ({
    id: m.id, dinii_name: m.dinii_name, store_id: m.store_id, store_name: m.stores?.name ?? "（不明）",
  }));
}

export type StoreOption = { id: string; name: string; status?: string };
export async function getStoreOptions(supabase: SupabaseClient): Promise<StoreOption[]> {
  const { data } = await supabase.from("stores").select("id, name, status").neq("status", "closed").order("name");
  return ((data ?? []) as { id: string; name: string; status: string }[]).map((s) => ({ id: s.id, name: s.name, status: s.status }));
}

// 対応表に無いダイニー店名（記録の保留行から集めて、似た店を候補に）
export type MapSuggestion = { dinii_name: string; candidate_store_id: string | null; candidate_store_name: string | null };
export function buildSuggestions(logs: ImportLogRow[], maps: StoreMapRow[], stores: StoreOption[]): MapSuggestion[] {
  const norm = (s: string) => s.replace(/[\s　]+/g, "").toLowerCase();
  const mapped = new Set(maps.map((m) => norm(m.dinii_name)));
  const seen = new Set<string>();
  const out: MapSuggestion[] = [];
  for (const log of logs) {
    for (const h of log.held_rows ?? []) {
      const key = norm(h.name);
      if (!key || mapped.has(key) || seen.has(key)) continue;
      seen.add(key);
      const cand = stores.find((s) => norm(s.name) === key) ?? stores.find((s) => norm(s.name).includes(key) || key.includes(norm(s.name)));
      out.push({ dinii_name: h.name, candidate_store_id: cand?.id ?? null, candidate_store_name: cand?.name ?? null });
    }
  }
  return out;
}

// ---- 自動取り込みの設定 ----
export type SalesConfig = { drive_folder_id: string | null; enabled: boolean };
export async function getSalesConfig(supabase: SupabaseClient): Promise<SalesConfig> {
  const { data } = await supabase.from("sales_import_config").select("drive_folder_id, enabled").maybeSingle();
  return { drive_folder_id: data?.drive_folder_id ?? null, enabled: data?.enabled ?? false };
}

function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(d).padStart(2, "0")}`;
}
