import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import { PL_ACCOUNTS } from "@/lib/pl";
import type { PlEntryLoad, PlEntryStatus } from "@/lib/pl-entry";
import PlEntryForm from "@/components/store/PlEntryForm";
import { Card } from "@/components/ui/cream";

export const dynamic = "force-dynamic";

// PL の入力（1店×1月）。入れられる人は can_edit_pl（本部=全店／SV=担当エリア／店長=自店／本部が任せた人=全店）。
export default async function PlPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  if (!sp.s) redirect("/pl/entry");
  const storeId = sp.s;

  const [{ data: can }, { data: isMas }, { data: loadData, error }, { data: statusData }, { data: accRows }, { data: aliasRows }] = await Promise.all([
    supabase.rpc("can_edit_pl", { p_store: storeId }),
    supabase.rpc("is_mas"),
    supabase.rpc("pl_entry_load", { p_store: storeId, p_month: month }),
    supabase.rpc("pl_entry_status", { p_from: month, p_to: month, p_fc: true }),
    supabase.from("pl_account").select("key, name"),
    supabase.from("pl_account_alias").select("alias, account_key"),
  ]);
  if (can !== true || error || !loadData) {
    return <Card className="mx-auto mt-2 max-w-md">このお店のPLを入れられるのは、店長・SV・本部と、本部が入力を任せた人です。</Card>;
  }

  const load = loadData as PlEntryLoad;
  const names: Record<string, string> = {};
  for (const a of PL_ACCOUNTS) names[a.key] = a.name;
  for (const a of (accRows ?? []) as { key: string; name: string }[]) names[a.key] = a.name;
  const status = (statusData ?? { stores: [] }) as PlEntryStatus;
  const stores = status.stores.map((s) => ({ id: s.id, name: s.name, area_name: s.area_name }));

  return (
    <PlEntryForm key={`${storeId}:${month}:${load.statement?.status ?? ""}:${load.statement?.updated_at ?? ""}`} load={load} stores={stores} names={names}
      aliases={(aliasRows ?? []) as { alias: string; account_key: string }[]} isMas={isMas === true} />
  );
}
