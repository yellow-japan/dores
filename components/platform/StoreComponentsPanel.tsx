"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import FeatureCell from "@/components/platform/FeatureCell";
import type { FeatureRow, TenantFeatureRow } from "@/lib/platform";

// 店舗ページの部品とタブ（2-6）。この並びが既定。会社ごとに並び替えられる。
const STORE_COMPONENTS: { key: string; tab: string }[] = [
  { key: "store_forecast", tab: "共通" },
  { key: "store_sales_daily", tab: "今日" },
  { key: "store_today_tasks", tab: "今日" },
  { key: "store_daily_report", tab: "今日" },
  { key: "store_sales_week", tab: "今週" },
  { key: "store_week_kpi", tab: "今週" },
  { key: "store_budget", tab: "今月" },
  { key: "store_target", tab: "今月" },
  { key: "store_sales_calendar", tab: "今月" },
  { key: "store_pl", tab: "今月" },
  { key: "store_yleague", tab: "今月" },
  { key: "store_staff_list", tab: "人材" },
  { key: "store_people_power", tab: "人材" },
  { key: "meeting_notes", tab: "ミーティング" },
];
const TABS = ["共通", "今日", "今週", "今月", "人材", "ミーティング"];
export const STORE_COMPONENT_KEYS = new Set<string>([...STORE_COMPONENTS.map((c) => c.key), "store_page"]);

// 1社ぶん：親「店舗ページ」の下に、タブごとに部品を並べる（切り替え＋並び替え）。
export default function StoreComponentsNested({
  tenantId, parentOn, features, matrix,
}: { tenantId: string; parentOn: boolean; features: FeatureRow[]; matrix: TenantFeatureRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const featureByKey = new Map(features.map((f) => [f.key, f]));
  const cell = (key: string) => matrix.find((m) => m.tenant_id === tenantId && m.feature_key === key);
  const stateOf = (key: string) => cell(key)?.state ?? "hidden";
  const orderOf = (key: string) => cell(key)?.sort_order ?? featureByKey.get(key)?.sort_order ?? 0;

  async function move(tab: string, key: string, dir: -1 | 1) {
    const inTab = STORE_COMPONENTS.filter((c) => c.tab === tab).map((c) => c.key).sort((a, b) => orderOf(a) - orderOf(b));
    const i = inTab.indexOf(key), j = i + dir;
    if (j < 0 || j >= inTab.length) return;
    const b = inTab[j], oa = orderOf(key), ob = orderOf(b);
    setBusy(true);
    const supabase = createClient();
    await supabase.from("tenant_features").update({ sort_order: ob }).eq("tenant_id", tenantId).eq("feature_key", key);
    await supabase.from("tenant_features").update({ sort_order: oa }).eq("tenant_id", tenantId).eq("feature_key", b);
    setBusy(false);
    router.refresh();
  }

  // 元の機能（requires_key）が available か。無ければ「◯◯が必要」を出す。
  function requiresNote(f: FeatureRow): string | null {
    if (!f.requires_key) return null;
    const keys = f.requires_key.split(",").map((k) => k.trim()).filter(Boolean);
    const met = keys.some((k) => stateOf(k) === "available");
    if (met) return null;
    const names = keys.map((k) => featureByKey.get(k)?.name ?? k);
    return `${names.join("か")}が必要`;
  }

  return (
    <div className={`border-t border-white/10 ${parentOn ? "" : "opacity-40"}`}>
      {!parentOn && <div className="px-3 pt-2 text-[11px] text-amber-300/80">親「店舗ページ」が出ていないので、部品は出ません（薄く表示）。</div>}
      {TABS.map((tab) => {
        const keys = STORE_COMPONENTS.filter((c) => c.tab === tab).map((c) => c.key).sort((a, b) => orderOf(a) - orderOf(b));
        return (
          <div key={tab} className="border-t border-white/8 px-3 py-2 first:border-t-0">
            <div className="mb-1 text-[11px] font-bold text-white/45">{tab}</div>
            <div className="space-y-1">
              {keys.map((key, idx) => {
                const f = featureByKey.get(key);
                const c = cell(key);
                if (!f) return null;
                const note = requiresNote(f);
                return (
                  <div key={key} className="flex items-center gap-2">
                    <div className="flex flex-col">
                      <button disabled={busy || idx === 0} onClick={() => move(tab, key, -1)} className="text-[10px] leading-none text-white/40 disabled:opacity-20">▲</button>
                      <button disabled={busy || idx === keys.length - 1} onClick={() => move(tab, key, 1)} className="text-[10px] leading-none text-white/40 disabled:opacity-20">▼</button>
                    </div>
                    <span className="text-sm text-white/85">{f.name}</span>
                    {note && <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] text-amber-200">{note}</span>}
                    <div className="ml-auto">
                      {c ? <FeatureCell tenantId={tenantId} featureKey={key} state={c.state} version={c.enabled_version} latest={f.current_version} />
                        : <span className="text-[11px] text-white/30">未設定</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
