import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import { PL_ACCOUNTS } from "@/lib/pl";
import { buildPlStatement } from "@/lib/pl-statement";
import PlStatement from "@/components/store/PlStatement";

export const dynamic = "force-dynamic";

export default async function PlViewPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  const { data: canSee } = await supabase.rpc("can_see_sales", { p_store_id: storeId });
  if (canSee !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この店のPLは見られません。</div>;

  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const { data: store } = await supabase.from("stores").select("name").eq("id", storeId).maybeSingle();

  // 科目名・率表示・表示可否は会社の設定(pl_account)。無ければコード既定。
  const { data: accRows } = await supabase.from("pl_account").select("key, name, is_rate, in_pl");
  const accounts: Record<string, { name: string; is_rate: boolean; in_pl: boolean }> = {};
  const rows = (accRows ?? []) as { key: string; name: string; is_rate: boolean; in_pl: boolean }[];
  if (rows.length) for (const a of rows) accounts[a.key] = { name: a.name, is_rate: a.is_rate, in_pl: a.in_pl };
  else for (const a of PL_ACCOUNTS) accounts[a.key] = { name: a.name, is_rate: a.is_rate, in_pl: a.in_pl };

  const data = await buildPlStatement(supabase, storeId, month);

  return (
    <PlStatement data={data} accounts={accounts} storeName={store?.name ?? "店舗"} month={month} navPath="/store/pl/view" navQuery={`s=${storeId}`} canExport={true} backHref={`/store?s=${storeId}&tab=month`} />
  );
}
