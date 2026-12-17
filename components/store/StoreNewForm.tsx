"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { addStore } from "@/app/(main)/store/actions";

// 本部が店舗を追加する。店名・エリア・直営/FC・状態。追加すると採用の店舗選択にも自動で出る。
export default function StoreNewForm({ areas }: { areas: { id: string; name: string }[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [operation, setOperation] = useState<"direct" | "fc">("direct");
  const [status, setStatus] = useState<"preparing" | "open">("preparing");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit() {
    if (!name.trim()) { setMsg("店名を入れてください"); return; }
    setBusy(true); setMsg("");
    const r = await addStore({ name: name.trim(), area: area.trim(), operation, status });
    setBusy(false);
    if (r.ok) { setMsg("追加しました。店舗ページと採用の店舗選択に出ます。"); setTimeout(() => router.push(`/store?s=${r.id}`), 700); }
    else setMsg(r.error ?? "追加に失敗しました");
  }

  const field = "mt-1 w-full rounded-lg border border-white/25 bg-black/45 px-3 py-2 text-white";
  const label = "text-sm text-white/80";
  return (
    <div className="mx-auto w-full max-w-md px-4 py-6">
      <h1 className="text-xl font-bold text-white">店舗を追加</h1>
      <p className="mt-1 text-xs text-white/70">本部だけが追加できます。追加した店舗は店舗ページと<b className="text-white">採用の応募フォームの店舗選択</b>に自動で出ます。ダイニー実売上の紐づけは後から設定できます。</p>
      <div className="mt-4 space-y-3">
        <div><label className={label}>店名</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：yellow◯◯" className={field} /></div>
        <div><label className={label}>エリア（任意）</label>
          <input value={area} onChange={(e) => setArea(e.target.value)} list="area-list" placeholder="例：東京" className={field} />
          <datalist id="area-list">{areas.map((a) => <option key={a.id} value={a.name} />)}</datalist>
        </div>
        <div><label className={label}>運営形態</label>
          <div className="mt-1 flex gap-2">
            <button onClick={() => setOperation("direct")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${operation === "direct" ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/80"}`}>直営</button>
            <button onClick={() => setOperation("fc")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${operation === "fc" ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/80"}`}>FC</button>
          </div>
        </div>
        <div><label className={label}>状態</label>
          <div className="mt-1 flex gap-2">
            <button onClick={() => setStatus("preparing")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${status === "preparing" ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/80"}`}>開店準備中</button>
            <button onClick={() => setStatus("open")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${status === "open" ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/80"}`}>営業中</button>
          </div>
        </div>
        <button onClick={submit} disabled={busy} className="w-full rounded-xl bg-amber-400 px-5 py-2.5 font-semibold text-black disabled:opacity-50">{busy ? "追加中…" : "店舗を追加する"}</button>
        {msg && <p className="text-sm text-amber-300">{msg}</p>}
      </div>
    </div>
  );
}
