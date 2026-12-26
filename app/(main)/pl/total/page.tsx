import { createClient } from "@/lib/supabase/server";
import { getViewableStores, jstDate, monthStart } from "@/lib/store-page";
import { featureStates, stateOf } from "@/lib/widgets";
import { PL_ACCOUNTS } from "@/lib/pl";
import { buildPlStatement, aggregateStatement } from "@/lib/pl-statement";
import PlStatement from "@/components/store/PlStatement";

export const dynamic = "force-dynamic";

export default async function PlTotalPage({ searchParams }: { searchParams: Promise<{ m?: string; fc?: string }> }) {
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
  const { data: meta } = await supabase.from("stores").select("id, operation_type").in("id", ids);
  const direct = new Set(((meta ?? []) as { id: string; operation_type: string }[]).filter((m) => m.operation_type === "direct").map((m) => m.id));
  const stores = viewable.filter((s) => (fc ? true : direct.has(s.id)));

  const list = await Promise.all(stores.map((s) => buildPlStatement(supabase, s.id, month)));
  const data = aggregateStatement(list, month);

  const { data: accRows } = await supabase.from("pl_account").select("key, name, is_rate, in_pl");
  const accounts: Record<string, { name: string; is_rate: boolean; in_pl: boolean }> = {};
  const rows = (accRows ?? []) as { key: string; name: string; is_rate: boolean; in_pl: boolean }[];
  if (rows.length) for (const a of rows) accounts[a.key] = { name: a.name, is_rate: a.is_rate, in_pl: a.in_pl };
  else for (const a of PL_ACCOUNTS) accounts[a.key] = { name: a.name, is_rate: a.is_rate, in_pl: a.in_pl };

  return (
    <PlStatement data={data} accounts={accounts} storeName={`全店合計${fc ? "（FC含む）" : "（直営）"}`} month={month}
      navPath="/pl/total" navQuery={fc ? "fc=1" : ""} canExport={true} backHref={`/pl?m=${month.slice(0, 7)}${fc ? "&fc=1" : ""}`} />
  );
}
