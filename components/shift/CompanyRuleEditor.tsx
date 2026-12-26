"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setShiftCompanyRule } from "@/app/(main)/shift/actions";

const toT = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const START_PALETTE = [540, 570, 600, 630, 660, 690, 1020, 1080]; // 9:00〜18:00

// 会社ぜんたいのアルバイト提出の時間ルール。本部は編集、ほかは表示だけ。
export default function CompanyRuleEditor({ canEdit, initial }: { canEdit: boolean; initial: { on: boolean; starts: number[]; end: number } }) {
  const router = useRouter();
  const [on, setOn] = useState(initial.on);
  const [starts, setStarts] = useState<number[]>(initial.starts);
  const [end, setEnd] = useState(initial.end);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl";

  async function save() {
    setBusy(true); setMsg(null);
    const r = await setShiftCompanyRule({ on, starts: [...starts].sort((a, b) => a - b), end });
    setBusy(false);
    if (r.ok) { setMsg({ ok: true, text: "保存しました" }); router.refresh(); } else setMsg({ ok: false, text: r.error ?? "保存できませんでした" });
  }

  if (!canEdit) {
    return (
      <section className={panel}>
        <p className="text-sm font-bold text-white">会社ぜんたい：アルバイトの提出の時間</p>
        {on
          ? <p className="mt-1 text-sm text-white/85">{starts.map(toT).join(" か ")} から {toT(end)} まで を含む時間で出す（本部が決めています）</p>
          : <p className="mt-1 text-sm text-white/70">自由な時間（ルールなし）</p>}
      </section>
    );
  }
  return (
    <section className={panel}>
      <label className="flex items-center gap-2 text-sm font-bold text-white">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="h-4 w-4" />
        会社ぜんたい：アルバイトの提出の時間を決める
      </label>
      <p className="mt-1 text-[11px] text-white/60">オンにすると、全店のアルバイトは「決めた開始より前に始まり、決めた終わり以降まで」を含む時間でしか出せません（中抜け・短すぎはなし）。</p>
      {on && (
        <div className="mt-2 space-y-2 text-sm text-white">
          <div>
            <p className="mb-1 text-xs text-white/60">開始の候補（遅くともこの時間までに始める・複数可）</p>
            <div className="flex flex-wrap gap-1.5">
              {START_PALETTE.map((m) => {
                const sel = starts.includes(m);
                return <button key={m} type="button" onClick={() => setStarts(sel ? starts.filter((x) => x !== m) : [...starts, m])}
                  className={`rounded-lg border px-2.5 py-1 text-sm ${sel ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/70"}`}>{toT(m)}</button>;
              })}
            </div>
          </div>
          <label>終わり（これ以降まで入る）<input type="time" value={toT(end)} onChange={(e) => setEnd(toMin(e.target.value))} className="ml-1 rounded-lg border border-white/25 bg-black/40 px-2 py-1 text-white" /></label>
        </div>
      )}
      {msg && <p className={`mt-1 text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
      <button onClick={save} disabled={busy} className="mt-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black disabled:opacity-50">会社のルールを保存</button>
    </section>
  );
}
