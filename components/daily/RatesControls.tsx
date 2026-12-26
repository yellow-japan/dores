"use client";

import { useRouter } from "next/navigation";
import type { PeriodOpt } from "@/lib/daily-report";

// 提出率の期間（今月/先月/期）と店の切り替え。
export default function RatesControls({
  periods, activePeriod, stores, activeStore, allLabel, single,
}: {
  periods: PeriodOpt[]; activePeriod: string;
  stores: { id: string; name: string }[]; activeStore: string;
  allLabel: string; single: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const go = (period: string, store: string) => {
    const p = new URLSearchParams();
    if (period) p.set("period", period);
    if (store) p.set("store", store);
    router.push("/report/rates" + (p.toString() ? "?" + p.toString() : ""));
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {periods.map((o) => (
          <button key={o.key} onClick={() => go(o.key, activeStore)}
            className={`rounded-full border px-3 py-1 text-xs ${activePeriod === o.key ? "border-line bg-[#F7E3CC] text-ink" : "border-line bg-surface-soft text-ink-sub hover:text-ink"}`}>
            {o.label}
          </button>
        ))}
      </div>
      {single ? (
        <span className="inline-block min-h-[40px] rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm text-ink">{single.name}</span>
      ) : (
        <select value={activeStore} onChange={(e) => go(activePeriod, e.target.value)}
          className="min-h-[40px] rounded-lg border border-line bg-white/[0.06] px-2 text-sm text-ink outline-none focus:border-line">
          <option value="" className="bg-white text-ink">{allLabel}</option>
          {stores.map((s) => <option key={s.id} value={s.id} className="bg-white text-ink">{s.name}</option>)}
        </select>
      )}
    </div>
  );
}
