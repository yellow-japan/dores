import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getAreas, getViewableStores, jstDate, monthStart } from "@/lib/store-page";
import TurnoverAnalytics from "@/components/people/TurnoverAnalytics";

export const dynamic = "force-dynamic";

// 人材分析（本部・エリア長など）：退職率の推移と店の並び。中身は退職率から。
export default async function PeopleAnalyticsPage({ searchParams }: { searchParams: Promise<{ scope?: string; id?: string; kind?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const { data: isManager } = await supabase.rpc("is_people_manager");

  if (stateOf(states, "people_analytics") !== "available" || isManager !== true) {
    return (
      <div className="space-y-3">
        <h1 className="dores-title-cream text-xl font-black text-ink">人材分析</h1>
        <p className="text-sm text-ink-sub">この画面は本部・エリア長などが使えます（人材分析が使える会社）。</p>
        <Link href="/people" className="text-sm text-ink-sub underline">人材へ戻る</Link>
      </div>
    );
  }

  const scope = ["all", "area", "store"].includes(sp.scope ?? "") ? (sp.scope as string) : "all";
  const scopeId = sp.id ?? null;
  const kind = sp.kind === "part_time" ? "part_time" : "employee";
  const curMs = monthStart(jstDate());

  const [ser, rank, areas, stores] = await Promise.all([
    supabase.rpc("turnover_series_scope", { p_scope: scope, p_scope_id: scopeId, p_kind: kind, p_months: 12 }),
    supabase.rpc("turnover_ranking", { p_scope: scope, p_scope_id: scopeId, p_kind: kind, p_month: curMs }),
    getAreas(supabase),
    getViewableStores(supabase),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="dores-title-cream text-xl font-black text-ink">人材分析｜退職率</h1>
        <Link href="/people" className="text-sm text-ink-sub underline">人材へ</Link>
      </div>
      <TurnoverAnalytics
        scope={scope} scopeId={scopeId} kind={kind}
        series={(ser.data ?? []) as { month: string; denom: number; leavers: number; rate: number | null }[]}
        ranking={(rank.data ?? []) as { store_id: string; store_name: string; denom: number; leavers: number; rate: number | null }[]}
        areas={areas as { id: string; name: string }[]}
        stores={(stores as { id: string; name: string }[])}
      />
    </div>
  );
}
