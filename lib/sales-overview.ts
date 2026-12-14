import type { SupabaseClient } from "@supabase/supabase-js";

export type OverviewRow = {
  store_id: string; store_name: string; area_id: string | null; area_name: string | null; store_status?: string;
  day_sales: number | null; day_budget: number | null; day_budget_rate: number | null; day_prevyear: number | null; day_prevyear_rate: number | null;
  mtd_sales: number | null; mtd_budget: number | null; mtd_budget_rate: number | null;
  forecast_sales: number | null; forecast_budget_rate: number | null; forecast_target_rate: number | null; month_budget: number | null; month_target: number | null;
  day_guests: number | null; mtd_guests: number | null; day_aov: number | null; mtd_aov: number | null;
  day_labor: number | null; mtd_labor: number | null; day_sph: number | null; mtd_sph: number | null;
  day_food: number | null; day_drink: number | null; mtd_purchase: number | null; day_cost_rate: number | null; mtd_cost_rate: number | null;
  budget_cost_rate: number | null;
};

export type OverviewThresholds = { budget_good: number; budget_bad: number };

export async function loadSalesOverview(supabase: SupabaseClient, date: string): Promise<{ rows: OverviewRow[]; thresholds: OverviewThresholds }> {
  const [ov, cfg] = await Promise.all([
    supabase.rpc("sales_overview", { p_date: date }),
    supabase.rpc("sales_overview_config_for"),
  ]);
  const c = (Array.isArray(cfg.data) ? cfg.data[0] : null) as { budget_good: number; budget_bad: number } | null;
  return {
    rows: (ov.data ?? []) as OverviewRow[],
    thresholds: { budget_good: Number(c?.budget_good ?? 1.0), budget_bad: Number(c?.budget_bad ?? 0.95) },
  };
}
