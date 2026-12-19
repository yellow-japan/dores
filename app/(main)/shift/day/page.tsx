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
    return <div className="mx-auto max-w-md p-6 text-white/80">シフトはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const selected = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = selected.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto max-w-md p-6 text-white/80">シフトを作れるのは店長以上・SV・本部だけです。</div>;
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : jstDate();
  const p = await loadLaborDay(supabase, storeId, date);
  if (!p.useShifts) {
    return (
      <div className="mx-auto max-w-md space-y-3 p-6 text-white/80">
        <p>このお店（{selected.name}）はまだシフト機能を使っていません。</p>
        <Link href={`/shift/settings?s=${storeId}`} className="inline-block rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">店の設定でオンにする</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/shift/build?s=${storeId}`} className="text-sm text-white/60">‹ 半月の表</Link>
        <h1 className="text-xl font-bold text-white">シフト作成（{selected.name}）</h1>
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
        useShifts={p.useShifts} dayRequests={p.dayRequests} need={p.need} dayAsks={p.dayAsks}
      />
    </div>
  );
}
