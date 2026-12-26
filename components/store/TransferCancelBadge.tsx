"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { transferPartCancel } from "@/app/(main)/store/actions";

// 所属変更の予約バッジ。店長以上なら押して「取り消す」。
export default function TransferCancelBadge({ reservationId, label, canCancel, plain }: {
  reservationId: string; label: string; canCancel: boolean; plain?: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    const r = await transferPartCancel(reservationId);
    setBusy(false); setConfirming(false);
    if (r.ok) router.refresh();
  }

  const cls = plain
    ? "text-[11px] text-[#2F5D8A] underline underline-offset-2 hover:text-[#2F5D8A]"
    : "rounded-full border border-sky-400/30 bg-[#E3ECF5] px-2 py-0.5 text-[10px] font-bold text-[#2F5D8A]";

  if (!canCancel) return <span className={cls}>{label}</span>;
  if (!confirming) return <button onClick={() => setConfirming(true)} className={cls}>{label}</button>;
  return (
    <span className="inline-flex items-center gap-1 text-[11px]">
      <span className="text-[#333333]">取り消す？</span>
      <button onClick={cancel} disabled={busy} className="rounded bg-rose-500 px-1.5 py-0.5 font-bold text-white">はい</button>
      <button onClick={() => setConfirming(false)} className="text-[#5E5E5E]">やめる</button>
    </span>
  );
}
