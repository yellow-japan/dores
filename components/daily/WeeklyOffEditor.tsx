"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setWeeklyDayOff } from "@/app/(main)/report/actions";
import { chipCls } from "@/components/ui/cream";

const WD = ["日", "月", "火", "水", "木", "金", "土"];

// 毎週の休み（くり返し）。押すと今日から効く。やめても前の分は休みのまま。
export default function WeeklyOffEditor({ initial }: { initial: number[] }) {
  const router = useRouter();
  const [on, setOn] = useState<Set<number>>(new Set(initial));
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function toggle(w: number) {
    const next = !on.has(w);
    setBusy(w); setMsg(null);
    const r = await setWeeklyDayOff(null, w, next);
    setBusy(null);
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "できませんでした" }); return; }
    setOn((s) => { const n = new Set(s); if (next) n.add(w); else n.delete(w); return n; });
    setMsg({ ok: true, text: next ? `毎週${WD[w]}曜日を休みにしました` : `毎週${WD[w]}曜日の休みをやめました` });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="毎週の休み">
        {WD.map((l, w) => (
          <button key={w} type="button" aria-pressed={on.has(w)} disabled={busy !== null} onClick={() => toggle(w)} className={`${chipCls(on.has(w))} justify-center px-0 disabled:opacity-60`}>{l}</button>
        ))}
      </div>
      {msg && <p className={`m-0 text-xs ${msg.ok ? "text-[#4E6B2E]" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
