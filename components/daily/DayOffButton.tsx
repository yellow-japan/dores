"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// 休みの登録／取り消し（register_day_off 経由・7日以内・提出済みの日は不可）
export default function DayOffButton({ date, isOff }: { date: string; isOff: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function toggle() {
    setErr(""); setBusy(true);
    const { error } = await createClient().rpc("register_day_off", { p_date: date, p_on: !isOff });
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); setBusy(false); return; }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={toggle} disabled={busy}
        className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${isOff ? "border-amber-300/40 bg-amber-300/15 text-amber-100" : "border-white/15 bg-white/10 text-white/80 hover:bg-white/15"} disabled:opacity-60`}>
        {busy ? "…" : isOff ? "休みを取り消す" : "この日は休み"}
      </button>
      {err && <span className="text-xs text-rose-300">{err}</span>}
    </div>
  );
}
