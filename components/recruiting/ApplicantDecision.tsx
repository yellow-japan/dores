"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { AppStatus } from "@/lib/recruiting";
import { rc } from "./ui";

// 採用／不採用（採用部・本部）。基本はプルダウンで閉じておく。採用は確認してから。
export default function ApplicantDecision({ applicationId, status, hiredPersonId }: { applicationId: string; status: AppStatus; hiredPersonId: string | null }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [choice, setChoice] = useState("");   // "" | "hired" | "rejected"

  async function apply() {
    setErr(""); setBusy(true);
    const { error } = choice === "hired"
      ? await sb.rpc("hire_applicant", { p_app: applicationId })
      : await sb.rpc("reject_application", { p_app: applicationId });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    setChoice(""); router.refresh();
  }

  if (status === "hired") {
    return (
      <div className="rounded-xl border border-emerald-500/50 bg-emerald-200/70 p-3 text-sm">
        <p className="font-bold text-emerald-900">採用済み。名簿に登録しました（YA番号・所属店舗つき）。</p>
        {hiredPersonId && <Link href={`/people/person/${hiredPersonId}`} className="mt-1 inline-block font-bold text-black underline">人材ページで登録リンクを発行する →</Link>}
      </div>
    );
  }
  if (status === "rejected") {
    return <div className="rounded-xl border border-black/15 bg-amber-100/55 p-3 text-sm text-black/70">不採用にしました。</div>;
  }

  return (
    <div className={`space-y-2 ${rc.card}`}>
      <p className={`text-xs ${rc.sub}`}>合否</p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={choice} onChange={(e) => { setChoice(e.target.value); setErr(""); }} className={rc.field + " w-auto"}>
          <option value="">合否を選ぶ…</option>
          <option value="hired">採用する</option>
          <option value="rejected">不採用にする</option>
        </select>
        {choice && (
          <button onClick={apply} disabled={busy}
            className={choice === "hired" ? "rounded-lg bg-emerald-600 px-4 py-2 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-60" : "rounded-lg bg-black px-4 py-2 text-sm font-black text-white hover:bg-black/85 disabled:opacity-60"}>
            {busy ? "処理中…" : choice === "hired" ? "名簿に登録して採用" : "不採用にする"}
          </button>
        )}
      </div>
      {choice === "hired" && <p className={`text-xs ${rc.sub}`}>採用すると、この子がアルバイトとして名簿に入り、YA番号と所属店舗ができます。</p>}
      {err && <p className={rc.err}>{err}</p>}
    </div>
  );
}
