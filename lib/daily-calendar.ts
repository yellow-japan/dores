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
  budget?: number | null;     // 目標のとき：本部の予算（その日の日割り）
  avg4w?: number | null;      // 目標のとき：直近4週の同じ曜日の売上の平均（参考）
};

// 直近4週（28日）の同じ曜日の売上の平均。基準日は「今日」（過ぎた月を見るときは、その月の1日）。曜日 0=日〜6=土。
export async function loadRecent4wAvg(supabase: SupabaseClient, storeId: string, ms: string): Promise<Record<number, number | null>> {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const base = ms > today ? today : ms.slice(0, 7) === today.slice(0, 7) ? today : ms; // 今月・これからの月＝今日、過ぎた月＝その月の1日
  const from = new Date(new Date(base + "T00:00:00Z").getTime() - 28 * 86400000).toISOString().slice(0, 10);
  const to = new Date(new Date(base + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10);
  const { data } = await supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", from).lte("business_date", to);
  const by: Record<number, number[]> = {};
  for (const r of (data ?? []) as { business_date: string; net_sales: number | null }[]) {
    if (r.net_sales == null) continue;
    const w = new Date(r.business_date + "T00:00:00Z").getUTCDay();
    (by[w] ??= []).push(Number(r.net_sales));
  }
  const out: Record<number, number | null> = {};
  for (let w = 0; w < 7; w++) out[w] = by[w]?.length ? by[w].reduce((a, b) => a + b, 0) / by[w].length : null;
  return out;
}

const lastYearOf = (ymd: string) => `${Number(ymd.slice(0, 4)) - 1}${ymd.slice(4)}`;

export async function loadDailyCalendar(
  supabase: SupabaseClient, kind: "budget" | "target", storeId: string, ms: string,
): Promise<CalendarDay[]> {
  const me = monthEnd(ms);
  const table = kind === "budget" ? "store_budget_daily" : "store_target_daily";
  const cols = kind === "budget" ? "business_date, amount, is_edited, is_closed, closed_by_rule" : "business_date, amount, is_edited, is_closed, closed_by_budget, closed_by_rule";
  const [{ data: rows }, { data: hol }, { data: ly }, budRes, avg] = await Promise.all([
    supabase.from(table).select(cols).eq("store_id", storeId).gte("business_date", ms).lte("business_date", me),
    supabase.from("holidays").select("holiday_date, name").gte("holiday_date", ms).lte("holiday_date", me),
    supabase.from("store_daily_sales").select("business_date, net_sales").eq("store_id", storeId).gte("business_date", lastYearOf(ms)).lte("business_date", lastYearOf(me)),
    // 目標のときだけ：本部の予算（日割り）と、直近4週の同じ曜日の平均
    kind === "target" ? supabase.from("store_budget_daily").select("business_date, amount, is_closed").eq("store_id", storeId).gte("business_date", ms).lte("business_date", me) : Promise.resolve({ data: [] }),
    kind === "target" ? loadRecent4wAvg(supabase, storeId, ms) : Promise.resolve(null),
  ]);
  const budMap = new Map(((budRes.data ?? []) as { business_date: string; amount: number; is_closed: boolean }[]).map((r) => [r.business_date, r.is_closed ? 0 : Number(r.amount)]));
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
      ...(kind === "target" ? { budget: budMap.get(date) ?? null, avg4w: avg ? avg[new Date(date + "T00:00:00Z").getUTCDay()] : null } : {}),
    });
  }
  return days;
}
