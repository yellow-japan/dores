"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setMyDayOff } from "@/app/(main)/report/actions";

// 休みの登録／取り消し（本人・1回押すだけ・7日前まで・出した日は不可）。今日なら「今日は休み」。
export default function DayOffButton({ date, isOff, isToday = false }: { date: string; isOff: boolean; isToday?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function toggle() {
    setErr(""); setBusy(true);
    const r = await setMyDayOff(date, !isOff);
    setBusy(false);
    if (!r.ok) { setErr(r.error || "できませんでした。"); return; }
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={toggle} disabled={busy}
        className={`min-h-11 rounded-xl border px-4 text-sm font-bold ${isOff ? "border-accent/40 bg-surface-soft text-accent-strong" : "border-line bg-surface-soft text-ink hover:bg-[#F7E3CC]"} disabled:opacity-60`}>
        {busy ? "…" : isOff ? "休みを取り消す" : isToday ? "今日は休み" : "この日は休み"}
      </button>
      {err && <span className="text-xs text-danger">{err}</span>}
    </div>
  );
}
