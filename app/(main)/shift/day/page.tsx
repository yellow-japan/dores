import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { featureStates, stateOf } from "@/lib/widgets";
import { type LaborLine } from "@/lib/labor";
import { loadLaborDay } from "@/lib/labor-day";
import LaborSim from "@/components/store/LaborSim";

export const dynamic = "force-dynamic";

// シフト作成の④1日の表（シフト専用。売上A/B/Cの選択は出さない・保存は shifts へ）。
export default async function ShiftDayPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "shifts") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフトはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const selected = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = selected.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフトを作れるのは店長以上・SV・本部だけです。</div>;
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : jstDate();
  const p = await loadLaborDay(supabase, storeId, date);
  // ここは「シフト作成の1日」なので、保存は常にシフトへ（useShifts=true で LaborSim を動かす）

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/shift/build?s=${storeId}`} className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 半月の表</Link>
        <h1 className="dores-title-cream text-xl font-bold text-ink">シフト作成（{selected.name}）</h1>
      </div>
      <LaborSim
        key={storeId}
        storeId={storeId} storeName={selected.name} date={date} shiftMode
        stores={stores.map((s) => ({ id: s.id, name: s.name }))}
        markerMap={p.markerMap} excludeWords={p.excludeWords} workWords={p.workWords}
        setting={p.setting} members={p.members} holidays={p.holidays} wages={p.wages} timees={p.timees}
        initialLines={p.initialLines as LaborLine[]} initialHelp={p.initialHelp as never}
        initialSalesMode={p.initialSalesMode} initialManualSales={p.initialManualSales}
        daySales={p.daySales} canEdit={p.canEdit} isMas={p.isMas}
        useShifts dayRequests={p.dayRequests} need={p.need} dayAsks={p.dayAsks} slots={p.slots}
      />
    </div>
  );
}
