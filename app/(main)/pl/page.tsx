import { createClient } from "@/lib/supabase/server";
import { getViewableStores, jstDate, monthStart } from "@/lib/store-page";
import { featureStates, stateOf } from "@/lib/widgets";
import { rateOfSales } from "@/lib/pl";
import { buildPlStatement } from "@/lib/pl-statement";
import PlAllStores, { type PlRow } from "@/components/store/PlAllStores";

export const dynamic = "force-dynamic";

export default async function PlAllStoresPage({ searchParams }: { searchParams: Promise<{ m?: string; fc?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "pl") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">PLはまだ使えません。</div>;
  }
  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const { data: isMas } = await supabase.rpc("is_mas");
  const fc = sp.fc === "1" && isMas === true;

  const viewable = await getViewableStores(supabase);
  if (viewable.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const ids = viewable.map((s) => s.id);
  const { data: meta } = await supabase.from("stores").select("id, area_id, operation_type, areas(name)").in("id", ids);
  const metaById = new Map(((meta ?? []) as unknown as { id: string; area_id: string | null; operation_type: string; areas: { name: string } | null }[]).map((m) => [m.id, m]));

  const stores = viewable.filter((s) => { const m = metaById.get(s.id); return fc ? true : (m?.operation_type ?? "direct") === "direct"; });

  const rows: PlRow[] = await Promise.all(stores.map(async (s) => {
    const data = await buildPlStatement(supabase, s.id, month);
    const c = data.cur;
    const m = metaById.get(s.id);
    return {
      storeId: s.id, name: s.name, areaId: m?.area_id ?? "none", areaName: m?.areas?.name ?? "エリア未設定",
      sales: c.sales, salesYoY: c.salesYoY,
      costRate: rateOfSales(c.computed.cost ?? null, c.sales), laborRate: rateOfSales(c.computed.labor_cost ?? null, c.sales),
      flRate: c.computed.fl_rate ?? null, op: c.computed.operating_profit ?? null, opRate: rateOfSales(c.computed.operating_profit ?? null, c.sales),
      status: c.status,
    };
  }));

  return <PlAllStores rows={rows} month={month} isMas={isMas === true} fc={fc} />;
}
