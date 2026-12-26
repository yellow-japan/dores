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
    <section className="rounded-2xl border border-line bg-surface p-4">
      <h2 className="text-sm font-bold text-ink">ミーティングのひな形</h2>
      <p className="mt-1 text-xs text-ink-sub">
        営業前・営業後・店舗ミーティング（月1）を、自動の数字・やること付きの<b className="text-ink">既定のひな形</b>に入れ直します。
        今の3種類の内容は上書きされます（キャストフォーラム・社員ミーティングはそのまま）。
      </p>
      {!confirming ? (
        <button onClick={() => { setMsg(""); setConfirming(true); }} className="mt-3 rounded-lg border border-line bg-surface-soft px-3 py-1.5 text-xs font-bold text-ink hover:bg-[#F7E3CC]">
          既定のひな形に変える
        </button>
      ) : (
        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs text-accent-strong">今の営業前/営業後/店舗ミーティングの内容を上書きします。よろしいですか？</span>
          <button onClick={run} disabled={busy} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-black text-white disabled:opacity-50">{busy ? "…" : "入れ直す"}</button>
          <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-xs text-ink-sub">やめる</button>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-[#4E6B2E]">{msg}</p>}
    </section>
  );
}
