"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { resetMeetingTemplates } from "@/app/(main)/store/actions";

// 本部：ミーティングのひな形を既定（型つき）に入れ直す。既存の内容を上書きするので確認してから。
export default function MeetingTemplateReset() {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function run() {
    setBusy(true); setMsg("");
    const r = await resetMeetingTemplates();
    setBusy(false);
    if (!r.ok) { setMsg(r.error ?? "できませんでした"); return; }
    setConfirming(false); setMsg("既定のひな形に入れ直しました");
    router.refresh();
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-black/25 p-4">
      <h2 className="text-sm font-bold text-white">ミーティングのひな形</h2>
      <p className="mt-1 text-xs text-white/55">
        営業前・営業後・店舗ミーティング（月1）を、自動の数字・やること付きの<b className="text-white/80">既定のひな形</b>に入れ直します。
        今の3種類の内容は上書きされます（キャストフォーラム・社員ミーティングはそのまま）。
      </p>
      {!confirming ? (
        <button onClick={() => { setMsg(""); setConfirming(true); }} className="mt-3 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">
          既定のひな形に変える
        </button>
      ) : (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs text-amber-200">今の営業前/営業後/店舗ミーティングの内容を上書きします。よろしいですか？</span>
          <button onClick={run} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-black text-black disabled:opacity-50">{busy ? "…" : "入れ直す"}</button>
          <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white/70">やめる</button>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-emerald-300">{msg}</p>}
    </section>
  );
}
