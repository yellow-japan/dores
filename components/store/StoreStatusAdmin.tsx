"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export type StoreStatusRow = {
  store_id: string; store_name: string; area_name: string | null;
  status: string; opened_on: string | null;
};

const STATUS: { value: string; label: string }[] = [
  { value: "preparing", label: "準備中（オープン前）" },
  { value: "open", label: "営業中" },
  { value: "suspended", label: "休業" },
  { value: "closed", label: "閉店" },
];
const label = (v: string) => STATUS.find((s) => s.value === v)?.label ?? v;

export default function StoreStatusAdmin({ initial, today }: { initial: StoreStatusRow[]; today: string }) {
  const router = useRouter();
  const sb = createClient();
  const [rows, setRows] = useState<StoreStatusRow[]>(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [savedId, setSavedId] = useState<string | null>(null);

  function setLocal(id: string, patch: Partial<StoreStatusRow>) {
    setRows((rs) => rs.map((r) => (r.store_id === id ? { ...r, ...patch } : r)));
  }

  async function save(r: StoreStatusRow) {
    setErr(""); setBusyId(r.store_id); setSavedId(null);
    const { error } = await sb.rpc("set_store_status", { p_store: r.store_id, p_status: r.status, p_opened_on: r.opened_on || null });
    setBusyId(null);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return; }
    setSavedId(r.store_id); setTimeout(() => setSavedId((x) => (x === r.store_id ? null : x)), 1500);
    router.refresh();
  }

  // エリアごとにまとめる
  const areas = [...new Map(rows.map((r) => [r.area_name ?? "エリア未設定", 0])).keys()];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link href="/store" className="text-sm text-white/70 hover:text-white">← 全店一覧</Link>
        <h1 className="dores-title text-xl font-black text-white">店の状態・オープン日</h1>
      </div>
      <p className="rounded-xl border border-white/10 bg-black/85 px-3 py-2 text-xs text-white/75">準備中（オープン前）の店は全店一覧の合計に入りません。営業中にすると一覧に出ます。変えられるのは本部だけです。</p>
      {err && <p className="rounded-lg bg-rose-600/90 px-3 py-2 text-sm text-white">{err}</p>}

      {areas.map((an) => (
        <section key={an} className="space-y-2">
          <h2 className="dores-label text-xs font-bold text-white/85">{an}</h2>
          <div className="space-y-2">
            {rows.filter((r) => (r.area_name ?? "エリア未設定") === an).map((r) => {
              const overdue = r.status === "preparing" && r.opened_on && r.opened_on < today;
              return (
                <div key={r.store_id} className="rounded-xl border border-white/10 bg-black/25 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">{r.store_name}</span>
                    <span className="text-[11px] text-white/60">今：{label(r.status)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select value={r.status} onChange={(e) => setLocal(r.store_id, { status: e.target.value })}
                      className="rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 text-sm text-white">
                      {STATUS.map((s) => <option key={s.value} value={s.value} className="bg-neutral-800">{s.label}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs text-white/60">オープン予定日
                      <input type="date" value={r.opened_on ?? ""} onChange={(e) => setLocal(r.store_id, { opened_on: e.target.value })}
                        className="rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-sm text-white" />
                    </label>
                    <button onClick={() => save(r)} disabled={busyId === r.store_id}
                      className="rounded-lg bg-black px-3 py-1.5 text-sm font-black text-white hover:bg-black/85 disabled:opacity-50">
                      {busyId === r.store_id ? "保存中…" : savedId === r.store_id ? "保存した" : "保存"}
                    </button>
                  </div>
                  {overdue && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2">
                      <span className="text-xs text-amber-100">オープン日（{r.opened_on?.replaceAll("-", "/")}）を過ぎています。営業中にしますか？</span>
                      <button onClick={() => save({ ...r, status: "open" })} disabled={busyId === r.store_id}
                        className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-black text-black hover:bg-amber-300 disabled:opacity-50">営業中にする</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
