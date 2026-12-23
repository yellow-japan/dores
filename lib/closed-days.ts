// 店の定休日（ルール・日付の決まり）の読み込みと表示用の言葉。見られる範囲は RLS（can_see_store）。
import type { SupabaseClient } from "@supabase/supabase-js";

export type ClosedRule = { id: string; kind: "weekly" | "monthly_nth"; weekday: number; nth: number | null; start_on: string | null; end_on: string | null; note: string | null };
export type ClosedDate = { business_date: string; kind: "closed" | "open"; note: string | null };
export type ClosedDays = { rules: ClosedRule[]; dates: ClosedDate[]; canEdit: boolean; months: string[] };

const DOW = ["日", "月", "火", "水", "木", "金", "土"];
export function ruleLabel(r: Pick<ClosedRule, "kind" | "weekday" | "nth" | "start_on" | "end_on">): string {
  const base = r.kind === "weekly" ? `毎週${DOW[r.weekday]}曜` : `毎月 ${r.nth === -1 ? "最終" : `第${r.nth}`}${DOW[r.weekday]}曜`;
  const span = r.start_on || r.end_on ? `（${r.start_on ? r.start_on.replace(/-/g, "/") : ""}〜${r.end_on ? r.end_on.replace(/-/g, "/") : ""}）` : "";
  return base + span;
}
// 「毎週火曜・第2水曜」のように短くまとめる（無ければ「なし」）
export function rulesSummary(rules: ClosedRule[]): string {
  return rules.length ? rules.map(ruleLabel).join("・") : "なし";
}

export async function loadClosedDays(supabase: SupabaseClient, storeId: string, fromDate: string): Promise<ClosedDays> {
  const [{ data: rules }, { data: dates }, { data: can }, { data: months }] = await Promise.all([
    supabase.from("store_closed_rules").select("id, kind, weekday, nth, start_on, end_on, note").eq("store_id", storeId).order("created_at"),
    supabase.from("store_closed_dates").select("business_date, kind, note").eq("store_id", storeId).gte("business_date", fromDate).order("business_date"),
    supabase.rpc("store_closed_can_edit", { p_store: storeId }),
    supabase.rpc("store_daily_months_from_now", { p_store: storeId }),
  ]);
  return {
    rules: (rules ?? []) as ClosedRule[],
    dates: (dates ?? []) as ClosedDate[],
    canEdit: can === true,
    months: ((months ?? []) as unknown[]).map((m) => String(typeof m === "object" && m ? Object.values(m)[0] : m)),
  };
}
