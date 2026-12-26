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

  const field = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink";
  const label = "text-sm text-ink";
  return (
    <div className="mx-auto w-full max-w-md px-4 py-6">
      <h1 className="dores-title-cream text-xl font-bold text-ink">店舗を追加</h1>
      <p className="mt-1 text-xs text-ink-sub">本部だけが追加できます。追加した店舗は店舗ページと<b className="text-ink">採用の応募フォームの店舗選択</b>に自動で出ます。ダイニー実売上の紐づけは後から設定できます。</p>
      <div className="mt-4 space-y-3">
        <div><label className={label}>店名</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：yellow◯◯" className={field} /></div>
        <div><label className={label}>エリア（任意）</label>
          <input value={area} onChange={(e) => setArea(e.target.value)} list="area-list" placeholder="例：東京" className={field} />
          <datalist id="area-list">{areas.map((a) => <option key={a.id} value={a.name} />)}</datalist>
        </div>
        <div><label className={label}>運営形態</label>
          <div className="mt-1 flex gap-2">
            <button onClick={() => setOperation("direct")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${operation === "direct" ? "border-accent/40 bg-surface-soft text-accent-strong" : "border-line text-ink"}`}>直営</button>
            <button onClick={() => setOperation("fc")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${operation === "fc" ? "border-accent/40 bg-surface-soft text-accent-strong" : "border-line text-ink"}`}>FC</button>
          </div>
        </div>
        <div><label className={label}>状態</label>
          <div className="mt-1 flex gap-2">
            <button onClick={() => setStatus("preparing")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${status === "preparing" ? "border-accent/40 bg-surface-soft text-accent-strong" : "border-line text-ink"}`}>開店準備中</button>
            <button onClick={() => setStatus("open")} className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold ${status === "open" ? "border-accent/40 bg-surface-soft text-accent-strong" : "border-line text-ink"}`}>営業中</button>
          </div>
        </div>
        <button onClick={submit} disabled={busy} className="w-full rounded-xl bg-accent px-5 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "追加中…" : "店舗を追加する"}</button>
        {msg && <p className="text-sm text-accent-strong">{msg}</p>}
      </div>
    </div>
  );
}
