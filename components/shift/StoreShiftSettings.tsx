"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setShiftStoreSetting, setShiftNeed, setShiftPartRule } from "@/app/(main)/shift/actions";

export type Settings = {
  lunchStart: number; lunchEnd: number; dinnerStart: number; dinnerEnd: number;
  deadlineADay: number; deadlineBDay: number; useShifts: boolean; useTimecard: boolean;
  needWeekdayLunch: number; needWeekdayDinner: number; needHolidayLunch: number; needHolidayDinner: number;
  partRuleOn: boolean; partStarts: number[]; partEnd: number;
};
const START_PALETTE = [540, 570, 600, 630, 660, 690, 1020, 1080]; // 9:00〜18:00
const toT = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

export default function StoreShiftSettings({ storeId, shiftsOn, timecardOn, initial }: { storeId: string; shiftsOn: boolean; timecardOn: boolean; initial: Settings }) {
  const router = useRouter();
  const [s, setS] = useState<Settings>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));

  async function save() {
    // シフトを新しくオンにするときだけ確認
    if (s.useShifts && !initial.useShifts && !window.confirm("この店のアルバイト・社員にシフトの画面と通知が出ます。らくしふの貼り付けは使えなくなります。オンにしますか？")) return;
    setBusy(true); setMsg(null);
    const r = await setShiftStoreSetting({ store: storeId, ls: s.lunchStart, le: s.lunchEnd, ds: s.dinnerStart, de: s.dinnerEnd, da: s.deadlineADay, db: s.deadlineBDay, use: s.useShifts, useTc: s.useTimecard });
    if (!r.ok) { setBusy(false); setMsg({ ok: false, text: r.error ?? "保存できませんでした" }); return; }
    // 必要人数（4つ）
    const needs: [("weekday" | "holiday"), ("lunch" | "dinner"), number][] = [
      ["weekday", "lunch", s.needWeekdayLunch], ["weekday", "dinner", s.needWeekdayDinner],
      ["holiday", "lunch", s.needHolidayLunch], ["holiday", "dinner", s.needHolidayDinner],
    ];
    for (const [dow, slot, count] of needs) await setShiftNeed({ store: storeId, dow, slot, count });
    // B: アルバイトの提出の時間ルール
    const pr = await setShiftPartRule({ store: storeId, on: s.partRuleOn, starts: [...s.partStarts].sort((a, b) => a - b), end: s.partEnd });
    setBusy(false);
    if (!pr.ok) { setMsg({ ok: false, text: pr.error ?? "保存できませんでした" }); return; }
    setMsg({ ok: true, text: "保存しました" }); router.refresh();
  }

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-4 backdrop-blur-xl";
  const field = "rounded-lg border border-white/25 bg-black/40 px-2 py-1 text-white";
  const Num = ({ v, on }: { v: number; on: (n: number) => void }) => <input type="number" min={0} value={v} onChange={(e) => on(Math.max(0, Number(e.target.value) || 0))} className={`${field} w-16 text-right`} />;

  return (
    <div className="mt-3 space-y-4">
      {/* スイッチ */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">この店で使う機能</p>
        <label className="mt-2 flex items-center gap-2 text-sm text-white/90">
          <input type="checkbox" disabled={!shiftsOn} checked={s.useShifts} onChange={(e) => set("useShifts", e.target.checked)} className="h-4 w-4" />
          この店でシフト機能を使う{!shiftsOn && <span className="text-xs text-white/45">（会社でまだ使えません）</span>}
        </label>
        <label className="mt-1 flex items-center gap-2 text-sm text-white/90">
          <input type="checkbox" disabled={!timecardOn} checked={s.useTimecard} onChange={(e) => set("useTimecard", e.target.checked)} className="h-4 w-4" />
          この店でタイムカードを使う{!timecardOn && <span className="text-xs text-white/45">（会社でまだ使えません）</span>}
        </label>
        <p className="mt-1 text-[11px] text-white/45">シフトをオンにすると、この店のアルバイト・社員にシフトの画面と通知が出ます。らくしふの貼り付けは使えなくなります。</p>
      </section>

      {/* 時間帯 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">時間帯</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-white">
          <label>ランチ <input type="time" value={toT(s.lunchStart)} onChange={(e) => set("lunchStart", toMin(e.target.value))} className={field} /> 〜 <input type="time" value={toT(s.lunchEnd)} onChange={(e) => set("lunchEnd", toMin(e.target.value))} className={field} /></label>
          <label>ディナー <input type="time" value={toT(s.dinnerStart)} onChange={(e) => set("dinnerStart", toMin(e.target.value))} className={field} /> 〜 <input type="time" value={toT(s.dinnerEnd)} onChange={(e) => set("dinnerEnd", toMin(e.target.value))} className={field} /></label>
        </div>
      </section>

      {/* 締切 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">提出の締切</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-white">
          <label>1〜15日分：前月の <Num v={s.deadlineADay} on={(n) => set("deadlineADay", n)} /> 日</label>
          <label>16〜末日分：当月の <Num v={s.deadlineBDay} on={(n) => set("deadlineBDay", n)} /> 日</label>
        </div>
      </section>

      {/* 必要人数 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">必要人数</p>
        <div className="mt-2 grid grid-cols-[auto_1fr_1fr] items-center gap-x-3 gap-y-2 text-sm text-white">
          <span></span><span className="text-center text-white/60">ランチ</span><span className="text-center text-white/60">ディナー</span>
          <span className="text-white/80">平日</span>
          <span className="text-center"><Num v={s.needWeekdayLunch} on={(n) => set("needWeekdayLunch", n)} /></span>
          <span className="text-center"><Num v={s.needWeekdayDinner} on={(n) => set("needWeekdayDinner", n)} /></span>
          <span className="text-white/80">土日祝</span>
          <span className="text-center"><Num v={s.needHolidayLunch} on={(n) => set("needHolidayLunch", n)} /></span>
          <span className="text-center"><Num v={s.needHolidayDinner} on={(n) => set("needHolidayDinner", n)} /></span>
        </div>
        <p className="mt-1 text-[11px] text-white/45">この人数をこえた時間帯は、希望のときに「人数オーバー」と出ます（止めません）。</p>
      </section>

      {/* B: アルバイトの提出の時間ルール */}
      <section className={panel}>
        <label className="flex items-center gap-2 text-sm font-bold text-white">
          <input type="checkbox" checked={s.partRuleOn} onChange={(e) => set("partRuleOn", e.target.checked)} className="h-4 w-4" />
          アルバイトの提出の時間を決める
        </label>
        <p className="mt-1 text-[11px] text-white/45">オンにすると、アルバイトは決まった時間（開始を選ぶだけ・終わりは固定）で出します。中抜けや自由入力は出しません。</p>
        {s.partRuleOn && (
          <div className="mt-2 space-y-2 text-sm text-white">
            <div>
              <p className="mb-1 text-xs text-white/60">開始（選べる時間・複数可）</p>
              <div className="flex flex-wrap gap-1.5">
                {START_PALETTE.map((m) => {
                  const on = s.partStarts.includes(m);
                  return <button key={m} type="button" onClick={() => set("partStarts", on ? s.partStarts.filter((x) => x !== m) : [...s.partStarts, m])}
                    className={`rounded-lg border px-2.5 py-1 text-sm ${on ? "border-amber-300 bg-amber-400/20 text-amber-100" : "border-white/20 text-white/70"}`}>{toT(m)}</button>;
                })}
              </div>
            </div>
            <label>終わり（固定）<input type="time" value={toT(s.partEnd)} onChange={(e) => set("partEnd", toMin(e.target.value))} className={`ml-1 ${field}`} /></label>
          </div>
        )}
      </section>

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-300" : "text-rose-300"}`}>{msg.text}</p>}
      <button onClick={save} disabled={busy} className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-black text-black disabled:opacity-50">{busy ? "保存中…" : "保存する"}</button>
    </div>
  );
}
