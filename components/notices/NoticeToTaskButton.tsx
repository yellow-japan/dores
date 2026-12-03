"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// お知らせから「全店一斉タスク」を作る導線（本部だけ）。お知らせの発生元として記録する。
export default function NoticeToTaskButton({ noticeId, title }: { noticeId: string; title: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function make() {
    setErr(""); setBusy(true);
    const { data, error } = await createClient().rpc("create_task", {
      p_kind: "broadcast", p_title: title, p_body: null, p_due: null,
      p_assignee: null, p_store: null, p_department: null,
      p_checklist: [], p_target_stores: null, p_source_meeting: null, p_source_notice: noticeId,
    });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "作れませんでした。"); return; }
    if (typeof data === "string") router.push(`/tasks/${data}`);
  }

  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={make} disabled={busy}
        className="flex min-h-[44px] items-center rounded-xl border border-amber-300/40 bg-amber-300/15 px-4 text-sm font-bold text-amber-100 transition hover:bg-amber-300/25 disabled:opacity-60">
        {busy ? "作成中…" : "全店一斉タスクにする"}
      </button>
      {err && <span className="text-xs text-rose-300">{err}</span>}
    </div>
  );
}
