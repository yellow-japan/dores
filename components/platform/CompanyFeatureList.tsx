"use client";
import FeatureCell from "@/components/platform/FeatureCell";
import StoreComponentsNested, { STORE_COMPONENT_KEYS } from "@/components/platform/StoreComponentsPanel";
import type { FeatureRow, TenantFeatureRow, LayerRow } from "@/lib/platform";

const stageLabel: Record<string, string> = { planning: "計画中", developing: "開発中", testing: "テスト中", done: "完成" };
const stageCls: Record<string, string> = {
  planning: "text-white/50 bg-white/5 border-white/15",
  developing: "text-sky-300 bg-sky-400/10 border-sky-400/25",
  testing: "text-violet-300 bg-violet-400/10 border-violet-400/25",
  done: "text-emerald-300 bg-emerald-400/10 border-emerald-400/25",
};

// 会社を選んだあとの画面：その会社で、全機能を層ごとに並べて1つずつ切り替える。
//  店舗ページ(store_page)の下には部品をタブ別に入れ子で出す（子キーは平らな一覧から除外）。
export default function CompanyFeatureList({
  tenantId, tenantName, features, matrix, layers,
}: { tenantId: string; tenantName: string; features: FeatureRow[]; matrix: TenantFeatureRow[]; layers: LayerRow[] }) {
  const cell = (key: string) => matrix.find((m) => m.tenant_id === tenantId && m.feature_key === key);
  const roadmapLayers = layers.filter((l) => l.layer !== "FOUNDATION");
  const layerOptions = roadmapLayers.length ? roadmapLayers : layers;
  // 平らな一覧からは、店舗ページの子部品（14個）を除く（store_page は残して下に入れ子）。
  const flat = (f: FeatureRow) => !STORE_COMPONENT_KEYS.has(f.key) || f.key === "store_page";
  const byLayer = layerOptions
    .map((l) => ({ layer: l, items: features.filter((f) => f.layer === l.layer && flat(f)) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-5">
      {byLayer.map((g) => (
        <section key={g.layer.layer}>
          <div className="mb-2 flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
            <h2 className="text-sm font-bold text-white/85">{g.layer.label}</h2>
            <span className="text-xs text-white/40">{g.layer.description}</span>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/10">
            {g.items.map((f) => {
              const c = cell(f.key);
              const isStore = f.key === "store_page";
              const parentOn = (c?.state ?? "hidden") === "available";
              return (
                <div key={f.key} className="border-b border-white/10 last:border-b-0">
                  <div className="flex items-start gap-2 bg-white/[0.03] px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-bold text-white">{f.name}</span>
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] ${stageCls[f.stage]}`}>{stageLabel[f.stage]}</span>
                      </div>
                      {f.description && <p className="mt-0.5 text-xs text-white/40">{f.description}</p>}
                    </div>
                    <div className="shrink-0">
                      {c ? <FeatureCell tenantId={tenantId} featureKey={f.key} state={c.state} version={c.enabled_version} latest={f.current_version} />
                        : <span className="text-[11px] text-white/30">未設定</span>}
                    </div>
                  </div>
                  {isStore && <StoreComponentsNested tenantId={tenantId} parentOn={parentOn} features={features} matrix={matrix} />}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p className="text-xs text-white/40">
        状態のボタンで「使える → 準備中 → 出さない」（運営・2段階認証のみ・記録に残ります）。{tenantName} の反映です。機能の追加・編集は上の「機能の管理」から。
      </p>
    </div>
  );
}
