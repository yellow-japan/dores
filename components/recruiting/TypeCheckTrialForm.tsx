"use client";
import { useState } from "react";
import TypeCheckSection, { type TypeCheckAnswer } from "@/components/recruiting/TypeCheckSection";
import { submitTypeCheckTrial } from "@/app/(main)/type-check/actions";

// スタッフで試す画面。答えたら「ありがとうございました」だけ（結果は見せない）。
export default function TypeCheckTrialForm({ token, storeName, answered }: { token: string; storeName: string; answered: number }) {
  const [tc, setTc] = useState<TypeCheckAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true); setErr(null);
    if (!tc || tc.answered === 0) { setErr("1問以上答えてください。"); return; }
    const r = await submitTypeCheckTrial(token, tc.picks, tc.positions, tc.durationSec);
    setBusy(false);
    if (r.ok) setSent(true); else setErr(r.error ?? "送れませんでした");
  }

  if (sent) {
    return (
      <div className="mx-auto max-w-md px-4 pt-8 text-center">
        <p className="text-lg font-bold text-ink">ありがとうございました</p>
        <p className="mt-2 text-sm text-ink-sub">答えを受け取りました。この画面は閉じてかまいません。</p>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl px-4 pb-28 pt-4">
      <h1 className="dores-title-cream text-xl font-bold text-ink">タイプ診断（試し）</h1>
      <p className="mt-1 text-sm text-ink-sub">{storeName} のスタッフのみなさんに、新しい診断を試してもらっています。良い悪いはなく、評価にも使いません。目安4〜5分です。</p>
      {answered > 0 && <p className="mt-1 text-xs text-accent-strong">前にも答えています。もう一度答えると、新しい答えで記録します。</p>}
      <div className="mt-4"><TypeCheckSection onChange={setTc} /></div>
      {err && <p className="mt-3 text-sm text-danger">{err}</p>}
      <button type="button" onClick={send} disabled={busy || !tc || tc.answered === 0}
        className="mt-4 w-full rounded-xl bg-accent py-3 font-semibold text-white disabled:opacity-50">
        {busy ? "送信中…" : "送る"}
      </button>
    </div>
  );
}
