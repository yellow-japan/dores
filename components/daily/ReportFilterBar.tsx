"use client";

import { useRouter } from "next/navigation";

// 日報の読む一覧の絞り込み（店・日付・2以下）。URLに入れてサーバーで絞る。
export default function ReportFilterBar({
  stores, storeId, date, onlyLow, allLabel, single,
}: {
  stores: { id: string; name: string }[];
  storeId: string; date: string; onlyLow: boolean;
  allLabel: string; single: { id: string; name: string } | null;
}) {
  const router = useRouter();
  function go(next: { store?: string; date?: string; low?: boolean }) {
    const p = new URLSearchParams();
    const s = next.store ?? storeId, d = next.date ?? date, l = next.low ?? onlyLow;
    if (s) p.set("store", s);
    if (d) p.set("date", d);
    if (l) p.set("low", "1");
    router.push("/report/read" + (p.toString() ? "?" + p.toString() : ""));
  }
  const inputCls = "min-h-11 rounded-lg border border-line bg-white/[0.06] px-2 text-sm text-ink outline-none focus:border-line";
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[18px] border border-line bg-surface p-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      {single ? (
        <span className="min-h-11 rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm text-ink">{single.name}</span>
      ) : (
        <select value={storeId} onChange={(e) => go({ store: e.target.value })} className={inputCls}>
          <option value="" className="bg-white text-ink">{allLabel}</option>
          {stores.map((s) => <option key={s.id} value={s.id} className="bg-white text-ink">{s.name}</option>)}
        </select>
      )}
      <input type="date" value={date} onChange={(e) => go({ date: e.target.value })} className={inputCls} />
      <button
        onClick={() => go({ low: !onlyLow })}
        className={`min-h-11 rounded-lg border px-3 text-sm ${onlyLow ? "border-danger/40 bg-[#FBE9E4] text-danger" : "border-line bg-surface-soft text-ink-sub hover:text-ink"}`}
      >
        2以下だけ
      </button>
      {(storeId || date || onlyLow) && (
        <button onClick={() => router.push("/report/read")} className="text-xs text-ink-sub underline">絞り込みを消す</button>
      )}
    </div>
  );
}
