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
  const inputCls = "min-h-[40px] rounded-lg border border-white/15 bg-white/[0.06] px-2 text-sm text-white outline-none focus:border-white/40";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {single ? (
        <span className="min-h-[40px] rounded-lg border border-white/12 bg-white/5 px-3 py-2 text-sm text-white/80">{single.name}</span>
      ) : (
        <select value={storeId} onChange={(e) => go({ store: e.target.value })} className={inputCls}>
          <option value="" className="bg-neutral-800">{allLabel}</option>
          {stores.map((s) => <option key={s.id} value={s.id} className="bg-neutral-800">{s.name}</option>)}
        </select>
      )}
      <input type="date" value={date} onChange={(e) => go({ date: e.target.value })} className={inputCls} />
      <button
        onClick={() => go({ low: !onlyLow })}
        className={`min-h-[40px] rounded-lg border px-3 text-sm ${onlyLow ? "border-rose-300/40 bg-rose-400/15 text-rose-200" : "border-white/15 bg-white/5 text-white/70 hover:text-white"}`}
      >
        2以下だけ
      </button>
      {(storeId || date || onlyLow) && (
        <button onClick={() => router.push("/report/read")} className="text-xs text-white/50 underline">絞り込みを消す</button>
      )}
    </div>
  );
}
