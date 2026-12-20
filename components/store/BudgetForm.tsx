"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveBudget, saveWeekday } from "@/app/(main)/store/actions";
import StoreBg from "@/components/store/StoreBg";

const DOW = ["日", "月", "火", "水", "木", "金", "土", "祝"];

export default function BudgetForm(props: {
  storeId: string; storeName: string; month: string;
  initial: { sales: number | null; profit: number | null; costRate: number | null; guests: number | null } | null;
  weights: Record<number, number>;
  calendar?: React.ReactNode;
}) {
  const router = useRouter();
  const [sales, setSales] = useState(props.initial?.sales?.toString() ?? "");
  const [profit, setProfit] = useState(props.initial?.profit?.toString() ?? "");
  const [costRate, setCostRate] = useState(props.initial?.costRate?.toString() ?? "");
  const [guests, setGuests] = useState(props.initial?.guests?.toString() ?? "");
  const [weights, setWeights] = useState<Record<number, string>>(() => {
    const w: Record<number, string> = {};
    for (let i = 0; i <= 7; i++) w[i] = (props.weights[i] ?? 1).toString();
    return w;
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));

  async function save() {
    setBusy(true); setMsg(null);
    const r = await saveBudget(props.storeId, props.month, num(sales), num(profit),
      costRate.trim() === "" ? null : Number(costRate) / 100, guests.trim() === "" ? null : Number(guests));
    setBusy(false);
    setMsg(r.ok ? "予算を保存しました（日割りも更新）" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }
  async function saveW(wd: number) {
    const r = await saveWeekday(props.storeId, wd, Number(weights[wd] || "1"));
    setMsg(r.ok ? `${DOW[wd]}の重みを保存しました` : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4 md:max-w-2xl">
      <StoreBg />
      <Link href={`/store?s=${props.storeId}&tab=month`} className="text-sm text-white/60">‹ 店舗ページへ戻る</Link>
      <h1 className="mt-2 text-xl font-bold text-white">予算（本部）— {props.storeName}</h1>
      <p className="text-sm text-white/55">{props.month.slice(0, 7)} の予算</p>

      <div className="mt-4 space-y-3 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
        <Field label="売上予算（税抜・円）" value={sales} onChange={setSales} />
        <Field label="営業利益予算（円）" value={profit} onChange={setProfit} />
        <Field label="予算原価率（%）" value={costRate} onChange={setCostRate} />
        <Field label="客数予算（任意）" value={guests} onChange={setGuests} />
        <button onClick={save} disabled={busy} className="w-full rounded-xl bg-amber-400 py-3 font-semibold text-black disabled:opacity-50">
          {busy ? "保存中…" : "予算を保存"}
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
        <h2 className="mb-2 text-[15px] font-semibold text-white">曜日の重み（日割り）</h2>
        <p className="mb-3 text-xs text-white/50">初期はすべて1。祝日は「祝」で設定（初期は土日と同じ考え方）。変えると予算・目標の日割りが配分し直されます。</p>
        <div className="space-y-2">
          {[1, 2, 3, 4, 5, 6, 0, 7].map((wd) => (
            <div key={wd} className="flex items-center gap-2">
              <span className="w-8 text-sm text-white/80">{DOW[wd]}</span>
              <input inputMode="decimal" value={weights[wd]} onChange={(e) => setWeights({ ...weights, [wd]: e.target.value })}
                className="w-20 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-white" />
              <button onClick={() => saveW(wd)} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/80">保存</button>
            </div>
          ))}
        </div>
      </div>

      {msg && <p className="mt-3 text-sm text-amber-300">{msg}</p>}
      {props.calendar}
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="text-sm text-white/70">{label}</span>
      <input inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-white" />
    </label>
  );
}
