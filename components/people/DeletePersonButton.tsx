"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deletePerson } from "@/app/(main)/store/actions";

// 登録前の人を「削除」する（本部だけ・まだログイン登録していない人だけ）。
// データが何も無ければ完全に消える。あれば関数側で断られ、理由をそのまま表示する。
export default function DeletePersonButton({ personId, name }: { personId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function run() {
    setBusy(true); setErr("");
    const res = await deletePerson(personId);
    setBusy(false);
    if (!res.ok) { setErr(res.error ?? "削除できませんでした"); return; }
    setOpen(false);
    router.push("/people");
    router.refresh();
  }

  return (
    <>
      <button
        onClick={() => { setErr(""); setOpen(true); }}
        className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-xs font-bold text-rose-200 hover:bg-rose-500/20"
      >
        削除
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4" onClick={() => !busy && setOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <div className="relative my-auto max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto overscroll-contain rounded-2xl border border-white/15 bg-neutral-900 p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-white">{name}さんを削除します</h3>
            <p className="mt-2 text-sm text-white/80">登録用のリンクも使えなくなります。</p>
            <p className="mt-1 text-[11px] text-white/45">
              日報・タスク・売上の入力・採用など、その人のデータが何も無いときだけ消せます。
              データがあるときは消せません（そのときは「退職にする」を使ってください）。
            </p>
            {err && (
              <div className="mt-3 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2">
                <p className="text-xs font-bold text-rose-200">削除できませんでした</p>
                <p className="mt-0.5 break-all text-[11px] text-rose-200/80">{err}</p>
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setOpen(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70">やめる</button>
              <button onClick={run} disabled={busy} className="rounded-lg bg-rose-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-400 disabled:opacity-50">
                {busy ? "削除中…" : "削除する"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
