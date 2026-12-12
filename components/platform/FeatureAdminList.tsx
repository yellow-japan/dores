"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import FeatureCell from "@/components/platform/FeatureCell";
import type { FeatureRow, TenantRow, TenantFeatureRow, LayerRow, CategoryRow } from "@/lib/platform";

const STAGES = [
  { key: "planning", label: "計画中" },
  { key: "developing", label: "開発中" },
  { key: "testing", label: "テスト中" },
  { key: "done", label: "完成" },
];
const stageLabel: Record<string, string> = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const stageCls: Record<string, string> = {
  planning: "text-white/50 bg-white/5 border-white/15",
  developing: "text-sky-300 bg-sky-400/10 border-sky-400/25",
  testing: "text-violet-300 bg-violet-400/10 border-violet-400/25",
  done: "text-emerald-300 bg-emerald-400/10 border-emerald-400/25",
};
const inputCls =
  "min-h-[42px] w-full rounded-lg border border-white/15 bg-white/[0.05] px-3 text-sm text-white placeholder-white/30 outline-none focus:border-white/40";

function randKey() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return "feature_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function StageButtons({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {STAGES.map((s) => (
        <button
          key={s.key}
          type="button"
          onClick={() => onChange(s.key)}
          className={`rounded-md border px-2 py-1 text-xs ${value === s.key ? stageCls[s.key] : "border-white/10 text-white/40 hover:text-white/70"}`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

export default function FeatureAdminList({
  layers,
  features,
  tenants,
  matrix,
  categories,
  manageOnly = false,
}: {
  layers: LayerRow[];
  features: FeatureRow[];
  tenants: TenantRow[];
  matrix: TenantFeatureRow[];
  categories: CategoryRow[];
  manageOnly?: boolean;
}) {
  const router = useRouter();
  const sb = () => createClient();
  const cell = (tid: string, key: string) => matrix.find((m) => m.tenant_id === tid && m.feature_key === key);
  const roadmapLayers = layers.filter((l) => l.layer !== "FOUNDATION");
  const layerOptions = roadmapLayers.length ? roadmapLayers : layers;
  const maxSort = features.reduce((m, f) => Math.max(m, f.sort_order || 0), 0);
  const catLabel: Record<string, string> = Object.fromEntries(categories.map((c) => [c.code, c.label]));

  const [filter, setFilter] = useState<string>("all");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // 追加
  const [adding, setAdding] = useState(false);
  const [aName, setAName] = useState("");
  const [aDesc, setADesc] = useState("");
  const [aLayer, setALayer] = useState(layerOptions[0]?.layer ?? "DOING");
  const [aStage, setAStage] = useState("planning");
  const [aCat, setACat] = useState(categories[0]?.code ?? "");
  const [aKey, setAKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!aName.trim()) {
      setErr("名前を入力してください。");
      return;
    }
    const key = showKey && aKey.trim() ? aKey.trim().toLowerCase() : randKey();
    if (!/^[a-z][a-z0-9_]*$/.test(key)) {
      setErr("key は英小文字で始め、英小文字・数字・_ のみです。");
      return;
    }
    setBusy(true);
    const { error } = await sb()
      .from("features")
      .insert({
        key,
        name: aName.trim(),
        description: aDesc.trim() || null,
        layer: aLayer,
        stage: aStage,
        category: aCat || null,
        current_version: "v1.0",
        sort_order: maxSort + 1,
      });
    if (error) {
      setErr(error.message.includes("duplicate") ? "その key は既にあります。" : "追加できませんでした（2段階認証/通信をご確認ください）。");
      setBusy(false);
      return;
    }
    setAdding(false);
    setAName("");
    setADesc("");
    setAKey("");
    setShowKey(false);
    setBusy(false);
    router.refresh();
  }

  // 編集
  const [editKey, setEditKey] = useState<string | null>(null);
  const [eName, setEName] = useState("");
  const [eDesc, setEDesc] = useState("");
  const [eLayer, setELayer] = useState("");
  const [eStage, setEStage] = useState("");
  const [eVer, setEVer] = useState("");
  const [eCat, setECat] = useState("");
  function openEdit(f: FeatureRow) {
    setEditKey(f.key);
    setEName(f.name);
    setEDesc(f.description ?? "");
    setELayer(f.layer ?? "");
    setEStage(f.stage);
    setEVer(f.current_version);
    setECat(f.category ?? "");
    setErr("");
  }
  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!eName.trim()) {
      setErr("名前を入力してください。");
      return;
    }
    setBusy(true);
    const { error } = await sb()
      .from("features")
      .update({
        name: eName.trim(),
        description: eDesc.trim() || null,
        layer: eLayer || null,
        stage: eStage,
        category: eCat || null,
        current_version: eVer.trim() || "v1.0",
      })
      .eq("key", editKey);
    if (error) {
      setErr("保存できませんでした（2段階認証/通信をご確認ください）。");
      setBusy(false);
      return;
    }
    setEditKey(null);
    setBusy(false);
    router.refresh();
  }

  const show = (f: FeatureRow) => filter === "all" || f.stage === filter;
  const byLayer = layerOptions
    .map((l) => ({ layer: l, items: features.filter((f) => f.layer === l.layer && show(f)) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!manageOnly && <h1 className="text-xl font-bold text-white">開発と反映</h1>}
        <button
          onClick={() => {
            setAdding((v) => !v);
            setErr("");
          }}
          className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white hover:bg-white/15"
        >
          ＋ 機能を追加
        </button>
      </div>

      {/* 段階フィルタ */}
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="text-white/40">段階：</span>
        {[{ key: "all", label: "すべて" }, ...STAGES].map((s) => (
          <button
            key={s.key}
            onClick={() => setFilter(s.key)}
            className={`rounded-md border px-2 py-1 ${filter === s.key ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-white/50 hover:text-white/80"}`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* 追加フォーム */}
      {adding && (
        <form onSubmit={submitAdd} className="space-y-3 rounded-2xl border border-white/15 bg-white/[0.03] p-4">
          <p className="text-sm font-bold text-white">機能を追加</p>
          <label className="block">
            <span className="mb-1 block text-xs text-white/60">名前</span>
            <input value={aName} onChange={(e) => setAName(e.target.value)} className={inputCls} placeholder="例：日報" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-white/60">ひとこと</span>
            <input value={aDesc} onChange={(e) => setADesc(e.target.value)} className={inputCls} placeholder="どんな機能か短く" />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="block">
              <span className="mb-1 block text-xs text-white/60">層</span>
              <select value={aLayer} onChange={(e) => setALayer(e.target.value)} className={inputCls + " min-w-[12rem]"}>
                {layerOptions.map((l) => (
                  <option key={l.layer} value={l.layer} className="bg-neutral-800">
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-white/60">まとまり（機能一覧の並び）</span>
              <select value={aCat} onChange={(e) => setACat(e.target.value)} className={inputCls + " min-w-[12rem]"}>
                <option value="" className="bg-neutral-800">（未設定）</option>
                {categories.map((c) => (
                  <option key={c.code} value={c.code} className="bg-neutral-800">
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="mb-1 block text-xs text-white/60">段階</span>
              <StageButtons value={aStage} onChange={setAStage} />
            </div>
          </div>
          <button type="button" onClick={() => setShowKey((v) => !v)} className="text-xs text-white/50 underline">
            {showKey ? "key を自動にする" : "詳しい設定（key を自分で決める）"}
          </button>
          {showKey && (
            <label className="block">
              <span className="mb-1 block text-xs text-white/60">key（英小文字・数字・_。空なら自動）</span>
              <input value={aKey} onChange={(e) => setAKey(e.target.value)} className={inputCls} placeholder="daily_report" />
            </label>
          )}
          {err && <p className="text-sm text-rose-300">{err}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-black disabled:opacity-60">
              {busy ? "追加中…" : "追加する"}
            </button>
            <button type="button" onClick={() => setAdding(false)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70">
              やめる
            </button>
          </div>
          <p className="text-[11px] text-white/40">追加すると、すべての会社に「出さない」で用意されます（記録に残ります）。</p>
        </form>
      )}

      {/* 機能一覧（層ごと・段階で絞り込み可） */}
      {byLayer.map((g) => (
        <section key={g.layer.layer}>
          <div className="mb-2 flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
            <h2 className="text-sm font-bold text-white/85">{g.layer.label}</h2>
            <span className="text-xs text-white/40">{g.layer.description}</span>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/10">
            {g.items.map((f) => (
              <div key={f.key} className="border-b border-white/10 last:border-b-0">
                <button
                  type="button"
                  onClick={() => (editKey === f.key ? setEditKey(null) : openEdit(f))}
                  className="flex w-full items-start gap-2 bg-white/[0.03] px-3 py-2.5 text-left hover:bg-white/[0.06]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-bold text-white">{f.name}</span>
                      <span className="text-[11px] text-white/40">{f.current_version}</span>
                      <span className={`rounded-md border px-1.5 py-0.5 text-[10px] ${stageCls[f.stage]}`}>{stageLabel[f.stage]}</span>
                      {f.category && catLabel[f.category] && (
                        <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-[10px] text-white/50">{catLabel[f.category]}</span>
                      )}
                    </div>
                    {f.description && <p className="mt-0.5 text-xs text-white/45">{f.description}</p>}
                  </div>
                  <span className="shrink-0 text-xs text-white/30">{editKey === f.key ? "閉じる" : "編集"}</span>
                </button>

                {/* 編集フォーム */}
                {editKey === f.key && (
                  <form onSubmit={submitEdit} className="space-y-3 border-t border-white/10 bg-black/20 p-4">
                    <label className="block">
                      <span className="mb-1 block text-xs text-white/60">名前</span>
                      <input value={eName} onChange={(e) => setEName(e.target.value)} className={inputCls} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs text-white/60">ひとこと</span>
                      <input value={eDesc} onChange={(e) => setEDesc(e.target.value)} className={inputCls} />
                    </label>
                    <div className="flex flex-wrap gap-4">
                      <label className="block">
                        <span className="mb-1 block text-xs text-white/60">層</span>
                        <select value={eLayer} onChange={(e) => setELayer(e.target.value)} className={inputCls + " min-w-[12rem]"}>
                          {layerOptions.map((l) => (
                            <option key={l.layer} value={l.layer} className="bg-neutral-800">
                              {l.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs text-white/60">まとまり（機能一覧の並び）</span>
                        <select value={eCat} onChange={(e) => setECat(e.target.value)} className={inputCls + " min-w-[12rem]"}>
                          <option value="" className="bg-neutral-800">（未設定）</option>
                          {categories.map((c) => (
                            <option key={c.code} value={c.code} className="bg-neutral-800">
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs text-white/60">今のバージョン</span>
                        <input value={eVer} onChange={(e) => setEVer(e.target.value)} className={inputCls + " w-28"} placeholder="v1.0" />
                      </label>
                    </div>
                    <div>
                      <span className="mb-1 block text-xs text-white/60">段階</span>
                      <StageButtons value={eStage} onChange={setEStage} />
                    </div>
                    {err && <p className="text-sm text-rose-300">{err}</p>}
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-black disabled:opacity-60">
                        {busy ? "保存中…" : "保存する"}
                      </button>
                      <button type="button" onClick={() => setEditKey(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70">
                        閉じる
                      </button>
                    </div>
                    <p className="text-[11px] text-white/40">key：{f.key}（変更できません）</p>
                  </form>
                )}

                {/* 会社ごとの状態（管理モードでは出さない。反映は会社えらびから） */}
                {!manageOnly && (
                  <div className="divide-y divide-white/5">
                    {tenants.map((t) => {
                      const c = cell(t.id, f.key);
                      return (
                        <div key={t.id} className="flex items-center gap-3 px-3 py-2">
                          <span className="w-28 shrink-0 truncate text-xs text-white/60">{t.display_name}</span>
                          {c ? (
                            <FeatureCell tenantId={t.id} featureKey={f.key} state={c.state} version={c.enabled_version} latest={f.current_version} />
                          ) : (
                            <span className="text-[11px] text-white/30">未設定</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}

      {byLayer.length === 0 && <p className="text-sm text-white/50">この段階の機能はありません。</p>}

      <p className="text-xs text-white/40">
        機能名を押すと編集できます。状態のボタンで「使える → 準備中 → 出さない」を切り替え（運営・2段階認証のみ・記録に残ります）。
      </p>
    </div>
  );
}
