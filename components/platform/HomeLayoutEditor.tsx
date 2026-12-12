"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveHomeLayout, type HomeItem } from "@/app/platform/home/actions";

const WIDGET_LABEL: Record<string, string> = {
  notices: "お知らせ", calendar: "カレンダー", myStore: "担当店舗", shift: "シフト",
  task: "タスク", dailyReport: "今日の日報", myPeoplePower: "わたしの人材力",
  apps: "機能一覧", store: "店舗ページ", people: "人材", recruiting: "採用", peopleAnalytics: "人材分析",
};
// 置ける部品の全一覧（保存済みが一部でも、ここにあるものは全部編集できる）
const CATALOG = ["notices", "calendar", "myStore", "shift", "task", "dailyReport", "myPeoplePower", "apps", "store", "people", "recruiting", "peopleAnalytics"];
const SIZE_LABEL: [string, string][] = [["small", "小"], ["medium", "中"], ["large", "大"]];

export default function HomeLayoutEditor({
  tenantId, tenantName, level, levelLabel, items,
}: {
  tenantId: string; tenantName: string; level: number; levelLabel: string; items: HomeItem[];
}) {
  const router = useRouter();
  // 保存済みの並び＋カタログの未登録部品（OFFで末尾に追加）＝全部編集できる
  const merged: HomeItem[] = (() => {
    const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order);
    const have = new Set(sorted.map((r) => r.widget_key));
    const extra = CATALOG.filter((k) => !have.has(k)).map((k, i) => ({ widget_key: k, size: "small" as const, sort_order: sorted.length + i + 1, enabled: false }));
    return [...sorted, ...extra];
  })();
  const [rows, setRows] = useState<HomeItem[]>(merged);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const move = (i: number, d: -1 | 1) => setRows((r) => {
    const j = i + d; if (j < 0 || j >= r.length) return r;
    const n = [...r]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const setField = (i: number, k: "enabled" | "size", v: boolean | string) =>
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, [k]: v } : row)));

  async function save() {
    setSaving(true); setMsg(null);
    const res = await saveHomeLayout(tenantId, level, rows);
    setSaving(false);
    setMsg({ ok: res.ok, text: res.ok ? "保存しました" : res.error });
    if (res.ok) router.refresh();
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-white/70">{tenantName} ・ <span className="font-bold text-white">{levelLabel}</span> のホームの並び。上から順に表示。小中大で大きさ。</p>
      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={row.widget_key} className={`flex items-center gap-2 rounded-xl border p-2.5 ${row.enabled ? "border-white/12 bg-black/25" : "border-white/8 bg-black/10 opacity-60"}`}>
            <div className="flex flex-col">
              <button onClick={() => move(i, -1)} disabled={i === 0} className="px-1 text-white/60 disabled:opacity-20">▲</button>
              <button onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="px-1 text-white/60 disabled:opacity-20">▼</button>
            </div>
            <span className="min-w-0 flex-1 truncate font-bold text-white">{WIDGET_LABEL[row.widget_key] ?? row.widget_key}</span>
            <select value={row.size} onChange={(e) => setField(i, "size", e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-xs text-white">
              {SIZE_LABEL.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs text-white/70">
              <input type="checkbox" checked={row.enabled} onChange={(e) => setField(i, "enabled", e.target.checked)} className="h-4 w-4" />出す
            </label>
          </div>
        ))}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
      <button onClick={save} disabled={saving} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">{saving ? "保存中…" : "この立場の並びを保存"}</button>
      <p className="text-[11px] text-white/40">使えない機能の部品は、ONにしても本人の画面には出ません（使える機能だけ）。本人は並べ替えできません。</p>
    </div>
  );
}
