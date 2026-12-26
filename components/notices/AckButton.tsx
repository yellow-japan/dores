"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

function fmt(ts: string) {
  const d = new Date(ts);
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export default function AckButton({
  noticeId,
  personId,
  initialAckedAt,
}: {
  noticeId: string;
  personId: string;
  initialAckedAt: string | null;
}) {
  const [ackedAt, setAckedAt] = useState<string | null>(initialAckedAt);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function confirm() {
    setBusy(true);
    setErr("");
    const supabase = createClient();
    const { data, error } = await supabase
      .from("notice_acks")
      .insert({ notice_id: noticeId, person_id: personId })
      .select("acked_at")
      .single();
    if (error) {
      setErr("確認を記録できませんでした。");
      setBusy(false);
      return;
    }
    setAckedAt(data.acked_at);
    setBusy(false);
  }

  if (ackedAt) {
    return (
      <div className="rounded-2xl border border-[#4E6B2E]/40 bg-[#E6EDDC] px-4 py-4 text-center">
        <p className="text-sm font-bold text-[#4E6B2E]">確認済み</p>
        <p className="mt-0.5 text-xs text-ink-sub">{fmt(ackedAt)}</p>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={confirm}
        disabled={busy}
        className="min-h-[52px] w-full rounded-2xl bg-accent text-base font-black text-white transition hover:bg-accent-strong disabled:opacity-60"
      >
        {busy ? "記録中…" : "確認しました"}
      </button>
      {err && <p className="mt-2 text-center text-sm text-danger">{err}</p>}
    </div>
  );
}
