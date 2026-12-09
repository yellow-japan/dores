import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isMas, getStoreMap, getStoreOptions, getImportLogs, buildSuggestions } from "@/lib/sales";
import StoreMapEditor from "@/components/sales/StoreMapEditor";
import { sc } from "@/components/sales/ui";

export default async function SalesStoresPage() {
  const supabase = await createClient();
  if (!(await isMas(supabase))) {
    return <div className="space-y-4"><h1 className={sc.h1}>店名の対応表</h1><p className={sc.item + " text-sm text-white/80"}>これを使えるのは本部だけです。</p></div>;
  }

  const [maps, stores, logs] = await Promise.all([getStoreMap(supabase), getStoreOptions(supabase), getImportLogs(supabase)]);
  const suggestions = buildSuggestions(logs, maps, stores);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className={sc.h1}>店名の対応表</h1>
        <Link href="/sales/import" className={sc.btnSub}>取り込みにもどる</Link>
      </div>
      <p className="text-xs text-white/55">ダイニーの店名（CSVの表記）と DO&rsquo;reS の店をつなぎます。対応表にない店名の行は取り込まれず「保留」になります。</p>
      <StoreMapEditor maps={maps} stores={stores} suggestions={suggestions} />
    </div>
  );
}
