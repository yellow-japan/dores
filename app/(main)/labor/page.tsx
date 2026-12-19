import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { featureStates, stateOf } from "@/lib/widgets";
import { type LaborLine } from "@/lib/labor";
import { loadLaborDay } from "@/lib/labor-day";
import LaborSim from "@/components/store/LaborSim";

export const dynamic = "force-dynamic";

export default async function LaborPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "labor_sim") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">人時売上シミュレーターはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const selected = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = selected.id;
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : jstDate();
  const p = await loadLaborDay(supabase, storeId, date);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="text-sm text-white/60">‹ 店舗</Link>
        <h1 className="text-xl font-bold text-white">人時売上シミュレーター</h1>
      </div>
      {/* シフト機能オンの店は、シフトを作るのは「シフト作成」から（ここは数字を見る用） */}
      {p.useShifts && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
          <span>この店はシフト機能を使っています。シフトを作るのは「シフト作成」から。</span>
          <Link href={`/shift/build?s=${storeId}`} className="rounded-lg bg-amber-400 px-2.5 py-1 font-bold text-black">シフト作成へ</Link>
        </div>
      )}
      <LaborSim
        key={storeId}
        storeId={storeId} storeName={selected.name} date={date}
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
