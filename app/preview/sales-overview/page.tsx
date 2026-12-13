import SalesOverview from "@/components/sales/SalesOverview";
import type { OverviewRow } from "@/lib/sales-overview";

// 開発中プレビュー（見本データ・Supabase不要）。スマホ幅の確認用。
const mk = (name: string, areaId: string, areaName: string, ds: number, ms: number, fs: number, withExtra: boolean): OverviewRow => ({
  store_id: "s_" + name, store_name: name, area_id: areaId, area_name: areaName,
  day_sales: ds, day_budget: ds * 0.9, day_budget_rate: ds / (ds * 0.9), day_prevyear: ds * 0.95, day_prevyear_rate: ds / (ds * 0.95),
  mtd_sales: ms, mtd_budget: ms * 1.02, mtd_budget_rate: ms / (ms * 1.02),
  forecast_sales: fs, forecast_budget_rate: 1.05, forecast_target_rate: 0.98, month_budget: fs / 1.05, month_target: fs / 0.98,
  day_guests: 120, mtd_guests: 2400, day_aov: Math.round(ds / 120), mtd_aov: Math.round(ms / 2400),
  day_labor: withExtra ? 40 : null, mtd_labor: withExtra ? 800 : null, day_sph: withExtra ? Math.round(ds / 40) : null, mtd_sph: withExtra ? Math.round(ms / 800) : null,
  day_food: withExtra ? ds * 0.2 : null, day_drink: withExtra ? ds * 0.1 : null, mtd_purchase: withExtra ? ms * 0.31 : null,
  day_cost_rate: withExtra ? 0.3 : null, mtd_cost_rate: withExtra ? 0.31 : null, budget_cost_rate: 0.3,
});

export default function Preview() {
  const rows: OverviewRow[] = [
    mk("秋葉原店", "a1", "東京", 520000, 9800000, 15800000, true),
    mk("表参道店", "a1", "東京", 410000, 7200000, 12100000, false),
    mk("博多店", "a2", "福岡", 300000, 6400000, 10500000, true),
  ];
  return (
    <div className="min-h-dvh bg-neutral-900 p-4 text-white">
      <SalesOverview date="2026-12-12" rows={rows} thresholds={{ budget_good: 1.0, budget_bad: 0.95 }} areas={[{ id: "a1", name: "東京" }, { id: "a2", name: "福岡" }]} />
    </div>
  );
}
