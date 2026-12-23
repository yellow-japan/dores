// 予算・目標の日割りカレンダーの読み込み（サーバー専用）。RLS（can_see_sales）で見える範囲は守られる。
import type { SupabaseClient } from "@supabase/supabase-js";
import { monthEnd } from "@/lib/store-page";

export type CalendarDay = {
  date: string;
  amount: number | null;      // 日割りの行が無い日は null
  edited: boolean;
  closed: boolean;
  lockedByBudget: boolean;    // 目標：予算で休みの日（店長は外せない）
  ruleClosed: boolean;        // 定休日（店の定休日の決まりで休み）
  holiday: string | null;
  lastYear: number | null;    // 前年同日の売上（参考）
};

const lastYearOf = (ymd: string) => `${Number(ymd.slice(0, 4)) - 1}${ymd.slice(4)}`;

export async function loadDailyCalendar(
  supabase: SupabaseClient, kind: "budget" | "target", storeId: string, ms: string,
): Promise<CalendarDay[]> {
  const me = monthEnd(ms);
  const table = kind === "budget" ? "store_budget_daily" : "store_target_daily";
  const cols = kind === "budget" ? "business_date, amount, is_edited, is_closed, closed_by_rule" : "business_date, amount, is_edited, is_closed, closed_by_budget, closed_by_rule";
  const [{ data: rows }, { data: hol }, { data: ly }] = await Promise.all([
    supabase.from(table).select(cols).eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
    supabase.from("holidays").select("holiday_date, name").gte("holiday_date", ms).lte("holiday_date", me),
    supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", lastYearOf(ms)).lte("business_date", lastYearOf(me)),
  ]);
  type Row = { business_date: string; amount: number; is_edited: boolean; is_closed: boolean; closed_by_budget?: boolean; closed_by_rule?: boolean };
  const byDate = new Map(((rows ?? []) as unknown as Row[]).map((r) => [r.business_date, r]));
  const holMap = new Map(((hol ?? []) as { holiday_date: string; name: string | null }[]).map((h) => [h.holiday_date, h.name ?? "祝日"]));
  const lyMap = new Map(((ly ?? []) as { business_date: string; net_sales: number | null }[]).map((r) => [r.business_date, r.net_sales == null ? null : Number(r.net_sales)]));

  const days: CalendarDay[] = [];
  const last = Number(me.slice(8, 10));
  for (let i = 1; i <= last; i++) {
    const date = `${ms.slice(0, 8)}${String(i).padStart(2, "0")}`;
    const r = byDate.get(date);
    days.push({
      date,
      amount: r ? Number(r.amount) : null,
      edited: r?.is_edited === true,
      closed: r?.is_closed === true,
      lockedByBudget: r?.closed_by_budget === true,
      ruleClosed: r?.is_closed === true && r?.closed_by_rule === true,
      holiday: holMap.get(date) ?? null,
      lastYear: lyMap.get(lastYearOf(date)) ?? null,
    });
  }
  return days;
}
