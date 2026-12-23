import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { jstDate, monthStart } from "@/lib/store-page";
import { loadBudgetAdmin, loadBudgetChangeLog, loadCompanyPva, loadBudgetYear } from "@/lib/budget-admin";
import BudgetAdminView from "@/components/store/BudgetAdminView";

export const dynamic = "force-dynamic";

export default async function BudgetAdminPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "budget_admin") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">予算管理はまだ準備中です。</div>;
  }
  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const year = Number(month.slice(0, 4));
  const [{ rows, areas }, log, pva, yearData] = await Promise.all([
    loadBudgetAdmin(supabase, month),
    loadBudgetChangeLog(supabase, 50),
    loadCompanyPva(supabase, month),
    loadBudgetYear(supabase, year),
  ]);
  if (!rows.some((r) => r.canEdit)) {
    return <div className="mx-auto max-w-md p-6 text-white/80">予算を入力できるのは本部です（SVは本部の設定がONのとき担当の店）。</div>;
  }
  // key＝月：月を変えたら表の状態（入力中の数字）を作り直す（前の月の数字が残って保存されるのを防ぐ）
  return <BudgetAdminView key={month} month={month} rows={rows} areas={areas} log={log} pva={pva} yearData={yearData} storeBudgetAvailable={stateOf(states, "store_budget") === "available"} />;
}
