"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setShiftWorkType } from "@/app/(main)/shift/actions";

export type WorkType = { key: string; label: string; color: string; counts_sph: boolean; counts_labor: boolean; sort_order: number; hidden: boolean };

// 本部：仕事の種類（営業・ミーティング…）を足す/直す/隠す。
export default function WorkTypesEditor({ types }: { types: WorkType[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [sph, setSph] = useState(false);

  async function save(t: WorkType) {
    setBusy(t.key); setMsg("");
    const r = await setShiftWorkType({ key: t.key, label: t.label, color: t.color, countsSph: t.counts_sph, countsLabor: t.counts_labor, sort: t.sort_order, hidden: t.hidden });
    setBusy(""); if (r.ok) router.refresh(); else setMsg(r.error ?? "");
  }
  async function add() {
    if (!/^[a-z0-9_]{1,24}$/.test(key)) { setMsg("キーは英小文字・数字・_（例 training）"); return; }
    if (!label.trim()) { setMsg("名前を入れてください"); return; }
    setBusy("add"); setMsg("");
    const r = await setShiftWorkType({ key, label, color: "slate", countsSph: sph, countsLabor: true, sort: 100 + types.length, hidden: false });
    setBusy(""); if (r.ok) { setKey(""); setLabel(""); setSph(false); router.refresh(); } else setMsg(r.error ?? "");
  }

  return (
    <section className="rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl">
      <p className="text-sm font-bold text-white">仕事の種類（会社ぜんたい）</p>
      <p className="mt-0.5 text-[11px] text-white/45">シフトの時間ごとに選ぶ種類です。「人時売上に入れる」は営業だけオンにします。</p>
      <div className="mt-2 space-y-1">
        {types.map((t) => (
          <div key={t.key} className="flex flex-wrap items-center gap-2 rounded-lg bg-black/25 px-2 py-1.5 text-sm text-white/90">
            <input value={t.label} onChange={(e) => save({ ...t, label: e.target.value })} className="w-28 rounded border border-white/20 bg-black/40 px-2 py-0.5" />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={t.counts_sph} onChange={(e) => save({ ...t, counts_sph: e.target.checked })} />人時売上に入れる</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={t.hidden} onChange={(e) => save({ ...t, hidden: e.target.checked })} />使わない</label>
            {busy === t.key && <span className="text-[11px] text-white/50">保存中…</span>}
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2 text-sm text-white">
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="名前（例：面接）" className="w-28 rounded border border-white/20 bg-black/40 px-2 py-1" />
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="キー（例 interview）" className="w-32 rounded border border-white/20 bg-black/40 px-2 py-1" />
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={sph} onChange={(e) => setSph(e.target.checked)} />人時売上</label>
        <button onClick={add} disabled={busy === "add"} className="rounded-lg bg-amber-400 px-3 py-1 text-sm font-bold text-black">足す</button>
      </div>
      {msg && <p className="mt-1 text-xs text-rose-300">{msg}</p>}
    </section>
  );
}
