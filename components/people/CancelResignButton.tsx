"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelResign } from "@/app/(main)/store/actions";
import ModalPortal from "@/components/ui/ModalPortal";

// 退職を取り消す（本部だけ）。確認してから戻す。ポップアップは共通部品で画面全体に出す。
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

  return (
    <>
      <button
        onClick={() => { setErr(""); setConfirming(true); }}
        className="rounded-lg border border-line bg-surface-soft px-3 py-1.5 text-sm font-bold text-ink hover:bg-[#F7E3CC]"
      >
        退職を取り消す
      </button>

      {confirming && (
        <ModalPortal onClose={() => !busy && setConfirming(false)}>
          <div>
            <h3 className="text-base font-bold text-ink">退職を取り消します</h3>
            <p className="mt-2 text-sm text-ink">{name}さんの退職を取り消し、在籍にもどします。所属・役職も戻ります。</p>
            {err && (
              <div className="mt-3 rounded-lg border border-danger/40 bg-[#FBE9E4] px-3 py-2">
                <p className="text-xs font-bold text-danger">取り消せませんでした</p>
                <p className="mt-0.5 break-all text-[11px] text-danger">{err}</p>
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink-sub">やめる</button>
              <button onClick={run} disabled={busy} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-black text-white hover:bg-accent-strong disabled:opacity-50">
                {busy ? "戻し中…" : "在籍にもどす"}
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
