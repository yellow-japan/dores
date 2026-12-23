"use server";
import { createClient } from "@/lib/supabase/server";
import { monthStart } from "@/lib/store-page";
import { loadDailyCalendar } from "@/lib/daily-calendar";
import { loadClosedDays } from "@/lib/closed-days";
import { jstDate } from "@/lib/store-page";

// 原価・人件費は％（0〜100）で受け取り、DB側で 売上×率 の金額にする。
export type BudgetInput = { store_id: string; sales: number | null; costPct: number | null; laborPct: number | null; profit: number | null; guests: number | null; avgSpend: number | null; guestsMode: "by_aov" | "by_guests" };

export async function saveBudgetAdminBatch(month: string, rows: BudgetInput[], fullRebuild: boolean) {
  const supabase = await createClient();
  const ms = monthStart(month);
  let saved = 0, changed = 0;
  const errors: { store_id: string; error: string }[] = [];
  for (const r of rows) {
    const { data, error } = await supabase.rpc("save_budget_admin", {
      p_store: r.store_id, p_month: ms,
      p_sales: r.sales, p_profit: r.profit,
      p_cost_rate: r.costPct == null ? null : r.costPct / 100,
      p_labor_rate: r.laborPct == null ? null : r.laborPct / 100,
      p_guests: r.guests, p_avg_spend: r.avgSpend, p_guests_mode: r.guestsMode, p_full_rebuild: fullRebuild,
    });
    if (error) errors.push({ store_id: r.store_id, error: error.message.replace(/^.*:\s*/, "") });
    else { saved++; changed += (data as { changed?: number } | null)?.changed ?? 0; }
  }
  return { ok: errors.length === 0, saved, changed, errors };
}

// 予算管理のドロワー：その店のその月の日割り（DailyCalendar に渡す形）。見られる範囲は RLS（can_see_sales）。
export async function loadBudgetDays(storeId: string, month: string) {
  const supabase = await createClient();
  const ms = monthStart(month);
  const [days, { data: bud }, closed] = await Promise.all([
    loadDailyCalendar(supabase, "budget", storeId, ms),
    supabase.from("store_budget").select("sales_budget").eq("store_id", storeId).eq("month", ms).maybeSingle(),
    loadClosedDays(supabase, storeId, jstDate(-31)),
  ]);
  return { days, monthAmount: bud?.sales_budget != null ? Number(bud.sales_budget) : null, closed };
}
