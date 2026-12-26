import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getAreas, jstDate } from "@/lib/store-page";
import { loadSalesOverview } from "@/lib/sales-overview";
import SalesOverview from "@/components/sales/SalesOverview";

export const dynamic = "force-dynamic";

// 売上管理：全店の数字を一覧。初期＝昨日（ダイニーは翌日に入るため）。
export default async function SalesOverviewPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "sales_overview") !== "available") {
    return (
      <div className="space-y-3">
        <h1 className="dores-title-cream text-xl font-black text-ink">売上管理</h1>
        <p className="text-sm text-ink-sub">この会社ではまだ使えません（開発と反映で「使える」にすると出ます）。</p>
      </div>
    );
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.d ?? "") ? sp.d! : jstDate(-1);
  const [{ rows, thresholds }, areas] = await Promise.all([loadSalesOverview(supabase, date), getAreas(supabase)]);

  return (
    <div className="space-y-4">
      <h1 className="dores-title-cream text-xl font-black text-ink">売上管理</h1>
      <SalesOverview date={date} rows={rows} thresholds={thresholds} areas={areas as { id: string; name: string }[]} />
    </div>
  );
}
