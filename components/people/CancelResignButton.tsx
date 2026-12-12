"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelResign } from "@/app/(main)/store/actions";

// 退職を取り消す（本部だけ）。確認してから戻す。
export default function CancelResignButton({ personId, name }: { personId: string; name: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function run() {
    setBusy(true); setErr("");
    const res = await cancelResign(personId);
    setBusy(false);
    if (!res.ok) { setErr(res.error ?? "取り消せませんでした"); return; }
    setConfirming(false);
    router.refresh();
  }

  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white hover:bg-white/15">
        退職を取り消す
      </button>
    );
  }
  return (
    <div className="rounded-xl border border-white/15 bg-black/30 p-3">
      <p className="text-sm text-white/85">{name}さんの退職を取り消し、在籍にもどします。所属・役職も戻ります。</p>
      {err && <p className="mt-1 text-xs text-rose-300">{err}</p>}
      <div className="mt-2 flex gap-2">
        <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70">やめる</button>
        <button onClick={run} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">
          {busy ? "戻し中…" : "在籍にもどす"}
        </button>
      </div>
    </div>
  );
}
