"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setShiftStoreSetting, setShiftNeed } from "@/app/(main)/shift/actions";

export type Settings = {
  lunchStart: number; lunchEnd: number; dinnerStart: number; dinnerEnd: number;
  deadlineADay: number; deadlineBDay: number; useShifts: boolean; useTimecard: boolean;
  needWeekdayLunch: number; needWeekdayDinner: number; needHolidayLunch: number; needHolidayDinner: number;
};
const toT = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const num = (s: string) => Math.max(0, parseInt(s, 10) || 0); // 空＝0

// render の外で定義（毎回作り直さない＝フォーカスが外れない）。文字列で持ち、空欄も許す。−／＋つき。
function NumStepper({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const bump = (d: number) => onChange(String(Math.max(0, num(value) + d)));
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={() => bump(-1)} className="h-11 w-11 shrink-0 rounded-lg border border-white/20 bg-white/10 text-lg text-white">−</button>
      <input inputMode="numeric" pattern="[0-9]*" value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))}
        className="h-11 w-16 rounded-lg border border-white/25 bg-black/40 text-center text-base text-white" />
      <button type="button" onClick={() => bump(1)} className="h-11 w-11 shrink-0 rounded-lg border border-white/20 bg-white/10 text-lg text-white">＋</button>
    </span>
  );
}

export default function StoreShiftSettings({ storeId, shiftsOn, timecardOn, initial, useLastChanged }: { storeId: string; shiftsOn: boolean; timecardOn: boolean; initial: Settings; useLastChanged?: string }) {
  const router = useRouter();
  const [useShifts, setUseShifts] = useState(initial.useShifts);
  const [useTimecard, setUseTimecard] = useState(initial.useTimecard);
  const [lunchStart, setLunchStart] = useState(initial.lunchStart);
  const [lunchEnd, setLunchEnd] = useState(initial.lunchEnd);
  const [dinnerStart, setDinnerStart] = useState(initial.dinnerStart);
  const [dinnerEnd, setDinnerEnd] = useState(initial.dinnerEnd);
  // 数で打つ欄は文字列で持つ（空欄OK・保存時に数字に）
  const [da, setDa] = useState(String(initial.deadlineADay));
  const [db, setDb] = useState(String(initial.deadlineBDay));
  const [nWL, setNWL] = useState(String(initial.needWeekdayLunch));
  const [nWD, setNWD] = useState(String(initial.needWeekdayDinner));
  const [nHL, setNHL] = useState(String(initial.needHolidayLunch));
  const [nHD, setNHD] = useState(String(initial.needHolidayDinner));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // スイッチは押したときだけ保存（必要人数などの保存では use_* を送らない＝勝手に消えない）
  async function toggleUse(which: "shifts" | "timecard", on: boolean) {
    if (which === "shifts" && on && !initial.useShifts && !window.confirm("この店のアルバイト・社員にシフトの画面と通知が出ます。らくしふの貼り付けは使えなくなります。オンにしますか？")) return;
    if (which === "shifts") setUseShifts(on); else setUseTimecard(on);
    const r = await setShiftStoreSetting({ store: storeId, ...(which === "shifts" ? { use: on } : { useTc: on }) });
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "変えられませんでした" }); if (which === "shifts") setUseShifts(!on); else setUseTimecard(!on); }
    else { setMsg({ ok: true, text: on ? "オンにしました" : "オフにしました" }); router.refresh(); }
  }
  async function save() {
    setBusy(true); setMsg(null);
    const r = await setShiftStoreSetting({ store: storeId, ls: lunchStart, le: lunchEnd, ds: dinnerStart, de: dinnerEnd, da: num(da), db: num(db) }); // use_* は送らない
    if (!r.ok) { setBusy(false); setMsg({ ok: false, text: r.error ?? "保存できませんでした" }); return; }
    // 必要人数（4つ）。1つでも失敗したらエラー。
    const needs: [("weekday" | "holiday"), ("lunch" | "dinner"), number][] = [
      ["weekday", "lunch", num(nWL)], ["weekday", "dinner", num(nWD)],
      ["holiday", "lunch", num(nHL)], ["holiday", "dinner", num(nHD)],
    ];
    const results = await Promise.all(needs.map(([dow, slot, count]) => setShiftNeed({ store: storeId, dow, slot, count })));
    setBusy(false);
    const bad = results.find((x) => !x.ok);
    if (bad) { setMsg({ ok: false, text: bad.error ?? "必要人数を保存できませんでした" }); return; }
    setMsg({ ok: true, text: "保存しました" }); router.refresh();
  }

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl";
  const field = "rounded-lg border border-white/25 bg-black/40 px-2 py-1 text-white";

  return (
    <div className="mt-3 space-y-4">
      {/* スイッチ */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">この店で使う機能</p>
        <label className="mt-2 flex items-center gap-2 text-sm text-white/90">
          <input type="checkbox" disabled={!shiftsOn} checked={useShifts} onChange={(e) => toggleUse("shifts", e.target.checked)} className="h-4 w-4" />
          この店でシフト機能を使う{!shiftsOn && <span className="text-xs text-white/45">（会社でまだ使えません）</span>}
        </label>
        <label className="mt-1 flex items-center gap-2 text-sm text-white/90">
          <input type="checkbox" disabled={!timecardOn} checked={useTimecard} onChange={(e) => toggleUse("timecard", e.target.checked)} className="h-4 w-4" />
          この店でタイムカードを使う{!timecardOn && <span className="text-xs text-white/45">（会社でまだ使えません）</span>}
        </label>
        <p className="mt-1 text-[11px] text-white/45">スイッチは押すとすぐ切り替わります（下の「保存」は時間帯・締切・必要人数ぶん）。{useLastChanged}</p>
      </section>

      {/* 時間帯 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">時間帯</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-white">
          <label>ランチ <input type="time" value={toT(lunchStart)} onChange={(e) => setLunchStart(toMin(e.target.value))} className={field} /> 〜 <input type="time" value={toT(lunchEnd)} onChange={(e) => setLunchEnd(toMin(e.target.value))} className={field} /></label>
          <label>ディナー <input type="time" value={toT(dinnerStart)} onChange={(e) => setDinnerStart(toMin(e.target.value))} className={field} /> 〜 <input type="time" value={toT(dinnerEnd)} onChange={(e) => setDinnerEnd(toMin(e.target.value))} className={field} /></label>
        </div>
      </section>

      {/* 締切 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">提出の締切</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-white">
          <label className="flex items-center gap-1">1〜15日分：前月の <NumStepper value={da} onChange={setDa} /> 日</label>
          <label className="flex items-center gap-1">16〜末日分：当月の <NumStepper value={db} onChange={setDb} /> 日</label>
        </div>
      </section>

      {/* 必要人数 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">必要人数</p>
        <div className="mt-2 grid grid-cols-[auto_auto_auto] items-center gap-x-4 gap-y-2 text-sm text-white">
          <span></span><span className="text-center text-white/60">ランチ</span><span className="text-center text-white/60">ディナー</span>
          <span className="text-white/80">平日</span>
          <NumStepper value={nWL} onChange={setNWL} />
          <NumStepper value={nWD} onChange={setNWD} />
          <span className="text-white/80">土日祝</span>
          <NumStepper value={nHL} onChange={setNHL} />
          <NumStepper value={nHD} onChange={setNHD} />
        </div>
        <p className="mt-1 text-[11px] text-white/45">この人数をこえた時間帯は、希望のときに「人数オーバー」と出ます（止めません）。</p>
      </section>

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
      <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-black text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
    </div>
  );
}
