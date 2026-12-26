import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import BudgetForm from "@/components/store/BudgetForm";
import DailyCalendar from "@/components/store/DailyCalendar";
import { loadDailyCalendar } from "@/lib/daily-calendar";

export const dynamic = "force-dynamic";

export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  const { data: can } = await supabase.rpc("can_edit_budget", { p_store_id: storeId });
  if (can !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">予算を入力できるのは本部です。</div>;

  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const [{ data: store }, { data: bud }, { data: wk }, days] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("store_budget").select("sales_budget, operating_profit_budget, budget_cost_rate, guests_budget").eq("store_id", storeId).eq("month", month).maybeSingle(),
    supabase.from("store_budget_weekday").select("weekday, weight").eq("store_id", storeId),
    loadDailyCalendar(supabase, "budget", storeId, month),
  ]);
  const weights: Record<number, number> = {};
  for (const w of (wk ?? []) as { weekday: number; weight: number }[]) weights[w.weekday] = Number(w.weight);

  return (
    <BudgetForm
      key={`${storeId}:${month}`}  // 店・月を変えたら入力欄を作り直す
      storeId={storeId} storeName={store?.name ?? "店舗"} month={month}
      initial={bud ? {
        sales: bud.sales_budget, profit: bud.operating_profit_budget,
        costRate: bud.budget_cost_rate != null ? Number(bud.budget_cost_rate) * 100 : null, guests: bud.guests_budget,
      } : null}
      weights={weights}
      calendar={<DailyCalendar kind="budget" storeId={storeId} month={month}
        monthAmount={bud?.sales_budget != null ? Number(bud.sales_budget) : null} days={days} />}
    />
  );
}
