"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveAccessRule } from "@/app/platform/access/actions";

const LEVELS: [number, string][] = [
  [1, "アルバイト以上"], [2, "トップドリーマー以上"], [3, "社員以上"],
  [4, "店長以上"], [5, "SV・マネージャー以上"], [6, "本部だけ"],
];
// 画面に出す項目（key・名前・既定の自店/全店・PII床）
const KEYS: { key: string; label: string; own: number; all: number; floor: number; note?: string }[] = [
  { key: "store_sales", label: "店舗の売上・KPI", own: 2, all: 3, floor: 0 },
  { key: "store_pl", label: "店舗のPL", own: 2, all: 3, floor: 0 },
  { key: "people", label: "人材（人・他人の日報）", own: 4, all: 4, floor: 3, note: "安全：社員未満にはできません" },
  { key: "daily_report", label: "日報の閲覧", own: 4, all: 4, floor: 3, note: "安全：社員未満にはできません" },
  { key: "meeting_store", label: "店舗ミーティング全文", own: 3, all: 3, floor: 0 },
];

type Row = { key: string; see_own_min: number; see_all_min: number };

export default function AccessEditor({
  tenantId, tenantName, rules,
}: {
  tenantId: string; tenantName: string; rules: Row[];
}) {
  const router = useRouter();
  const byKey = new Map(rules.map((r) => [r.key, r]));
  const init = KEYS.map((k) => {
    const r = byKey.get(k.key);
    return { ...k, own: r?.see_own_min ?? k.own, all: r?.see_all_min ?? k.all };
  });
  const [state, setState] = useState(init);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ key: string; ok: boolean; text: string } | null>(null);

  const set = (key: string, field: "own" | "all", v: number) =>
    setState((s) => s.map((r) => (r.key === key ? { ...r, [field]: v } : r)));

  async function save(key: string) {
    const row = state.find((r) => r.key === key)!;
    setSavingKey(key); setMsg(null);
    const res = await saveAccessRule({ tenant_id: tenantId, key, label: row.label, see_own: row.own, see_all: row.all });
    setSavingKey(null);
    setMsg({ key, ok: res.ok, text: res.ok ? "保存しました" : res.error });
    if (res.ok) router.refresh();
  }

  const sel = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none";

  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">{tenantName} の「見られる人の設定」。立場：アルバイト＜トップドリーマー＜社員＜店長＜SV・マネージャー＜本部。変えるとすぐ効きます。</p>
      <div className="space-y-3">
        {state.map((r) => (
          <div key={r.key} className="rounded-2xl border border-white/12 bg-black/25 p-4">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">{r.label}</span>
              <button onClick={() => save(r.key)} disabled={savingKey === r.key} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-black text-black hover:bg-amber-300 disabled:opacity-50">
                {savingKey === r.key ? "保存中…" : "保存"}
              </button>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-xs text-white/60">自店なら
                <select className={`${sel} ml-2`} value={r.own} onChange={(e) => set(r.key, "own", Number(e.target.value))}>
                  {LEVELS.filter(([lv]) => lv >= r.floor).map(([lv, lb]) => <option key={lv} value={lv}>{lb}</option>)}
                </select>
              </label>
              <label className="text-xs text-white/60">全店なら
                <select className={`${sel} ml-2`} value={r.all} onChange={(e) => set(r.key, "all", Number(e.target.value))}>
                  {LEVELS.filter(([lv]) => lv >= r.floor).map(([lv, lb]) => <option key={lv} value={lv}>{lb}</option>)}
                </select>
              </label>
            </div>
            {r.note && <p className="mt-1 text-[11px] text-amber-200/70">{r.note}</p>}
            {msg?.key === r.key && <p className={`mt-1 text-xs ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
          </div>
        ))}
      </div>
      <p className="text-[11px] text-white/40">変えられるのは運営だけ（記録に残ります）。個人情報・応募者・給与は、この設定では広げられません。</p>
    </div>
  );
}
