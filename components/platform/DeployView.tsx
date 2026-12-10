"use client";
import { useState } from "react";
import FeatureAdminList from "@/components/platform/FeatureAdminList";
import CompanyFeatureList from "@/components/platform/CompanyFeatureList";
import type { FeatureRow, TenantRow, TenantFeatureRow, LayerRow, CategoryRow } from "@/lib/platform";

// 「開発と反映」：まず会社を選ぶ → その会社で全機能を層ごとに1つずつ切り替える。
//  機能の追加・編集は「機能の管理」で（会社の列は出さない）。
export default function DeployView({
  layers, features, tenants, matrix, categories,
}: {
  layers: LayerRow[]; features: FeatureRow[]; tenants: TenantRow[]; matrix: TenantFeatureRow[]; categories: CategoryRow[];
}) {
  const [tenant, setTenant] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const selected = tenants.find((t) => t.id === tenant) ?? null;

  if (manage) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <button onClick={() => setManage(false)} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/80">‹ 会社えらびへ</button>
          <h1 className="text-xl font-bold text-white">機能の管理（追加・編集）</h1>
        </div>
        <FeatureAdminList layers={layers} features={features} tenants={tenants} matrix={matrix} categories={categories} manageOnly />
      </div>
    );
  }

  if (selected) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => setTenant(null)} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/80">‹ 会社えらびへ</button>
          <h1 className="text-xl font-bold text-white">{selected.display_name} の反映</h1>
        </div>
        <CompanyFeatureList tenantId={selected.id} tenantName={selected.display_name} features={features} matrix={matrix} layers={layers} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-white">開発と反映</h1>
        <button onClick={() => setManage(true)} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white hover:bg-white/15">機能の管理（追加・編集）</button>
      </div>
      <p className="text-sm text-white/55">会社を選ぶと、その会社で使う機能を1つずつ「使える／準備中／出さない」に切り替えられます。</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {tenants.map((t) => (
          <button key={t.id} onClick={() => setTenant(t.id)}
            className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/25 px-4 py-3 text-left hover:bg-black/35">
            <span className="font-bold text-white">{t.display_name}</span>
            <span className="text-xs text-white/40">反映する ›</span>
          </button>
        ))}
        {tenants.length === 0 && <p className="text-sm text-white/50">会社がありません。</p>}
      </div>
    </div>
  );
}
