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
  if (!storeId) return <div className="p-6 text-white/80">店舗が指定されていません。</div>;
  const { data: can } = await supabase.rpc("can_edit_target", { p_store_id: storeId });
  if (can !== true) return <div className="mx-auto max-w-md p-6 text-white/80">目標売上を入力できるのは店長（自店）です。</div>;

  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const [{ data: store }, { data: tgt }, { data: bud }, days] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("store_target").select("target_sales").eq("store_id", storeId).eq("month", month).maybeSingle(),
    supabase.from("store_budget").select("sales_budget").eq("store_id", storeId).eq("month", month).maybeSingle(),
    loadDailyCalendar(supabase, "target", storeId, month),
  ]);
  return (
    <TargetForm
      key={`${storeId}:${month}`}  // 店・月を変えたら入力欄を作り直す
      storeId={storeId} storeName={store?.name ?? "店舗"} month={month}
      initial={tgt?.target_sales ?? null} budget={bud?.sales_budget ?? null}
      calendar={<DailyCalendar kind="target" storeId={storeId} month={month}
        monthAmount={tgt?.target_sales != null ? Number(tgt.target_sales) : null} days={days} />}
    />
  );
}
