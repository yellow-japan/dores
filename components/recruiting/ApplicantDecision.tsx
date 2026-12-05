"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { AppStatus } from "@/lib/recruiting";

// 採用／不採用を押す（採用部・本部）。採用で名簿＋YA＋所属店舗。誰が押したか残る。
export default function ApplicantDecision({ applicationId, status, hiredPersonId }: { applicationId: string; status: AppStatus; hiredPersonId: string | null }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirmHire, setConfirmHire] = useState(false);

  async function hire() {
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("hire_applicant", { p_app: applicationId });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }
  async function reject() {
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("reject_application", { p_app: applicationId });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }

  if (status === "hired") {
    return (
      <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm">
        <p className="font-bold text-emerald-100">採用済み。名簿に登録しました（YA番号・所属店舗つき）。</p>
        {hiredPersonId && <Link href={`/people/person/${hiredPersonId}`} className="mt-1 inline-block text-sky-300 underline">人材ページで登録リンクを発行する →</Link>}
      </div>
    );
  }
  if (status === "rejected") {
    return <div className="rounded-xl border border-white/12 bg-white/5 p-3 text-sm text-white/70">不採用にしました。</div>;
  }

  return (
    <div className="space-y-2 rounded-xl border border-white/12 bg-white/5 p-3">
      <p className="text-xs text-white/55">合否</p>
      <div className="flex gap-2">
        {confirmHire ? (
          <>
            <button onClick={hire} disabled={busy} className="flex-1 rounded-lg bg-emerald-500/80 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-60">名簿に登録して採用</button>
            <button onClick={() => setConfirmHire(false)} disabled={busy} className="rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm text-white hover:bg-white/20">やめる</button>
          </>
        ) : (
          <>
            <button onClick={() => setConfirmHire(true)} disabled={busy} className="flex-1 rounded-lg border border-emerald-400/50 bg-emerald-400/15 px-3 py-2 text-sm font-bold text-emerald-100 hover:bg-emerald-400/25">採用する</button>
            <button onClick={reject} disabled={busy} className="flex-1 rounded-lg border border-rose-400/50 bg-rose-400/15 px-3 py-2 text-sm font-bold text-rose-100 hover:bg-rose-400/25">不採用にする</button>
          </>
        )}
      </div>
      {confirmHire && <p className="text-xs text-white/55">採用すると、この子がアルバイトとして名簿に入り、YA番号と所属店舗ができます。</p>}
      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
    </div>
  );
}
