"use server";
import { createClient } from "@/lib/supabase/server";
import { monthStart } from "@/lib/store-page";

export type BudgetInput = { store_id: string; sales: number | null; cost: number | null; labor: number | null; profit: number | null; guests: number | null };

// 全店まとめ保存（変更した行だけ渡す）。原価率は原価÷売上で自動（DB側で計算）。
export async function saveBudgetAdminBatch(month: string, rows: BudgetInput[], fullRebuild: boolean) {
  const supabase = await createClient();
  const ms = monthStart(month);
  let saved = 0, changed = 0;
  const errors: { store_id: string; error: string }[] = [];
  for (const r of rows) {
    const { data, error } = await supabase.rpc("save_budget_admin", {
      p_store: r.store_id, p_month: ms,
      p_sales: r.sales, p_profit: r.profit, p_cost: r.cost, p_labor: r.labor,
      p_guests: r.guests, p_full_rebuild: fullRebuild,
    });
    if (error) errors.push({ store_id: r.store_id, error: error.message.replace(/^.*:\s*/, "") });
    else { saved++; changed += (data as { changed?: number } | null)?.changed ?? 0; }
  }
  return { ok: errors.length === 0, saved, changed, errors };
}
