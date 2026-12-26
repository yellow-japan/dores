import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import TargetForm from "@/components/store/TargetForm";
import DailyCalendar from "@/components/store/DailyCalendar";
import { loadDailyCalendar } from "@/lib/daily-calendar";

export const dynamic = "force-dynamic";

export default async function TargetPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  const { data: can } = await supabase.rpc("can_edit_target", { p_store_id: storeId });
  if (can !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">目標売上を入力できるのは店長（自店）です。</div>;

  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const [{ data: store }, { data: tgt }, { data: bud }, days] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("store_target").select("target_sales").eq("store_id", storeId).eq("month", month).maybeSingle(),
    supabase.from("store_budget").select("sales_budget").eq("store_id", storeId).eq("month", month).maybeSingle(),
    loadDailyCalendar(supabase, "target", storeId, month),
  ]);
  // 月の見込み（直近4週の同じ曜日の平均 × その月の営業日）。日割りの行がまだ無い月は、定休日の決まりを見ずに全部の日で数える。
  const hasRows = days.some((d) => d.amount != null || d.closed);
  const avgVals = days.filter((d) => !(hasRows && d.closed)).map((d) => d.avg4w ?? null);
  const avg4wMonth = avgVals.some((v) => v != null) ? avgVals.reduce<number>((s, v) => s + (v ?? 0), 0) : null;
  return (
    <TargetForm
      key={`${storeId}:${month}`}  // 店・月を変えたら入力欄を作り直す
      storeId={storeId} storeName={store?.name ?? "店舗"} month={month}
      initial={tgt?.target_sales ?? null} budget={bud?.sales_budget ?? null} avg4wMonth={avg4wMonth}
      calendar={<DailyCalendar kind="target" storeId={storeId} month={month}
        monthAmount={tgt?.target_sales != null ? Number(tgt.target_sales) : null} days={days} />}
    />
  );
}
