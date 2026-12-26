"use client";
import { useState } from "react";
import Link from "next/link";
import { setMyPin } from "@/app/(main)/timecard/actions";

export type MyDay = { business_date: string; in_at: string | null; out_at: string | null; work_min: number; break_min: number };
const jstHM = (iso: string | null) => iso ? new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—";
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

export default function TimecardMe({ days }: { days: MyDay[] }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  async function save() {
    if (!/^[0-9]{4}$/.test(pin)) { setMsg("数字4桁で入れてください"); return; }
    setBusy(true); setMsg("");
    const r = await setMyPin({ pin }); setBusy(false);
    setMsg(r.ok ? "暗証番号を決めました。お店のiPadで使えます。" : (r.error ?? "決められませんでした")); if (r.ok) setPin("");
  }
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm text-ink-sub">お店のiPadで打刻するときの、自分の4桁の暗証番号を決めます（ほかの人には見えません）。</p>
        <div className="mt-2 flex items-center gap-2">
          <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="4桁" className="w-24 rounded-lg border border-line bg-surface px-3 py-2 text-center tracking-widest text-ink" />
          <button onClick={save} disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-black text-white disabled:opacity-50">決める</button>
        </div>
        {msg && <p className="mt-1 text-xs text-ink-sub">{msg}</p>}
      </div>
      <Link href="/timecard/me" className="inline-block rounded-lg border border-accent/40 px-3 py-1.5 text-sm font-bold text-accent-strong">自分の打刻・直してください ›</Link>
      {days.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold text-ink-sub">最近の打刻</p>
          <ul className="space-y-0.5 text-sm text-ink">
            {days.map((d) => (
              <li key={d.business_date} className="flex justify-between">
                <span>{md(d.business_date)}</span>
                <span className="text-ink-sub">{jstHM(d.in_at)}〜{jstHM(d.out_at)}　実働{hm(d.work_min)}{d.break_min ? `（休${d.break_min}分）` : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
