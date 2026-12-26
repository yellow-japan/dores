"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { requestFix, cancelFixRequest } from "@/app/(main)/timecard/actions";
import { TC, TcPage, jstHM, shiftText, mdw, brkText, isoOf, cardStyle, inputCls, inputStyle, btnPrimary, btnGhost } from "@/components/timecard/tc-ui";

export type MyTcDay = {
  store_id: string; store_name: string; business_date: string; shift_start: number | null; shift_end: number | null;
  in_at: string | null; out_at: string | null; break_min: number | null; work_min: number | null; closed: boolean;
  req_id: string | null; req_status: "pending" | "approved" | "rejected" | null; req_kind: string | null; decision_note: string | null;
};
const KINDS: [string, string][] = [["out_missed", "退勤を押し忘れた"], ["in_missed", "出勤を押し忘れた"], ["break_wrong", "休憩をまちがえた"], ["other", "そのほか"]];

// 本人：自分の打刻（日ごと）。退勤がない日は赤。「この日を直してください」→ 店長に送る。
export default function TimecardMyDays({ name, days, focus, loadError }: { name: string; days: MyTcDay[]; focus: string | null; loadError: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(() => {
    const f = focus ? days.find((d) => d.business_date === focus && d.req_status !== "pending" && !d.closed) : null;
    return f ? `${f.store_id}:${f.business_date}` : null;
  });
  const stores = new Set(days.map((d) => d.store_id));
  // 営業日（朝5時くぎり）の今日と、今日の0時からの分。今日でシフトの終わり前なら「勤務中」
  const [clock] = useState(() => { const j = new Date(Date.now() + 9 * 3600e3); const h = j.getUTCHours(); if (h < 5) j.setUTCDate(j.getUTCDate() - 1); return { today: j.toISOString().slice(0, 10), min: (h < 5 ? h + 24 : h) * 60 + j.getUTCMinutes() }; });
  return (
    <TcPage back={{ href: "/me", label: "マイページ" }} title="自分の打刻" sub={`${name}さん・この45日`}>
      {loadError && <p className="text-sm" style={{ color: TC.red }}>{loadError}</p>}
      {days.length === 0 && !loadError && <p className="text-sm" style={{ color: TC.sub }}>まだ打刻がありません。</p>}
      {days.map((d) => {
        const key = `${d.store_id}:${d.business_date}`;
        const atWork = !!d.in_at && !d.out_at && d.business_date === clock.today && (d.shift_end == null || clock.min < d.shift_end);
        const noOut = !!d.in_at && !d.out_at && !atWork;
        const noPunch = !d.in_at && !d.out_at;
        return (
          <div key={key} id={`d-${d.business_date}`} className="flex flex-col gap-1.5 px-3.5 py-3" style={cardStyle(noOut || focus === d.business_date ? TC.accent : undefined)}>
            <div className="flex items-baseline justify-between">
              <span className="text-[15px] font-bold">{mdw(d.business_date)}{stores.size > 1 && <span className="ml-1 text-xs font-normal" style={{ color: TC.sub }}>{d.store_name}</span>}</span>
              <span className="text-xs" style={{ color: TC.sub }}>シフト {shiftText(d.shift_start, d.shift_end)}</span>
            </div>
            <span className="text-sm" style={{ color: "#333" }}>
              出勤 {jstHM(d.in_at) ?? <b style={{ color: noPunch ? TC.red : undefined }}>なし</b>} ／ 休憩 {d.in_at ? brkText(d.break_min) : "—"} ／ 退勤 <b style={{ color: noOut || noPunch ? TC.red : TC.text }}>{jstHM(d.out_at) ?? (atWork ? "勤務中" : "まだ押していません")}</b>
            </span>
            {d.req_status === "pending" && (
              <div className="flex items-center gap-2">
                <span className="rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ color: "#7E3507", background: "#FBDDC0" }}>直してくださいを送りました・店長の確認待ち</span>
                <button onClick={async () => { if (window.confirm("取り下げますか？")) { await cancelFixRequest({ id: d.req_id! }); router.refresh(); } }} className="text-xs underline" style={{ color: TC.sub }}>取り下げる</button>
              </div>
            )}
            {d.req_status === "approved" && <span className="text-xs font-bold" style={{ color: TC.green }}>店長が直しました{d.decision_note ? `（${d.decision_note}）` : ""}</span>}
            {d.req_status === "rejected" && <span className="text-xs font-bold" style={{ color: TC.sub }}>見送りになりました{d.decision_note ? `：${d.decision_note}` : ""}</span>}
            {d.req_status !== "pending" && (d.closed
              ? <span className="text-xs" style={{ color: TC.sub }}>この月は締めました。直したいときは本部に相談してください。</span>
              : open !== key && <button onClick={() => setOpen(key)} className="min-h-10 self-start rounded-xl border px-3.5 text-sm font-bold" style={{ borderColor: TC.accent, color: TC.accentDark }}>この日を直してください</button>)}
            {open === key && !d.closed && d.req_status !== "pending" && <RequestForm day={d} onDone={() => { setOpen(null); router.refresh(); }} onCancel={() => setOpen(null)} />}
          </div>
        );
      })}
    </TcPage>
  );
}

function RequestForm({ day, onDone, onCancel }: { day: MyTcDay; onDone: () => void; onCancel: () => void }) {
  const [kind, setKind] = useState(day.in_at && !day.out_at ? "out_missed" : !day.in_at ? "in_missed" : "other");
  const [inT, setInT] = useState(jstHM(day.in_at) ?? (day.shift_start != null ? hm(day.shift_start) : "18:00"));
  const [outT, setOutT] = useState(jstHM(day.out_at) ?? (day.shift_end != null ? hm(day.shift_end) : "23:00"));
  const [brk, setBrk] = useState(String(day.break_min ?? 0));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const showIn = kind === "in_missed" || kind === "other";
  const showOut = kind === "out_missed" || kind === "other";
  const showBrk = kind === "break_wrong" || kind === "other";
  async function send() {
    setBusy(true); setErr("");
    const r = await requestFix({
      store: day.store_id, date: day.business_date, kind,
      inAt: showIn ? isoOf(day.business_date, inT) : null,
      outAt: showOut ? isoOf(day.business_date, outT) : null,
      breakMin: showBrk ? Math.max(0, Number(brk) || 0) : null, note,
    });
    setBusy(false);
    if (r.ok) onDone(); else setErr(r.error ?? "送れませんでした");
  }
  return (
    <div className="mt-1 flex flex-col gap-3 rounded-[18px] p-4" style={{ background: TC.card, border: `2px solid ${TC.accent}`, boxShadow: "0 12px 32px rgba(91,41,8,0.1)" }}>
      <span className="text-[17px] font-bold">{mdw(day.business_date)}を直してください</span>
      <span className="text-[13px]" style={{ color: TC.sub }}>何をまちがえましたか？</span>
      <div className="grid grid-cols-2 gap-2">
        {KINDS.map(([id, label]) => (
          <button key={id} onClick={() => setKind(id)} aria-pressed={kind === id} className="min-h-[46px] rounded-xl text-sm font-bold"
            style={kind === id ? btnPrimary : btnGhost}>{label}</button>
        ))}
      </div>
      {showIn && <TimeField label="正しい出勤の時刻" value={inT} onChange={setInT} />}
      {showOut && <TimeField label="正しい退勤の時刻" value={outT} onChange={setOutT} />}
      {showBrk && (
        <label className="flex flex-col gap-1 text-[13px]" style={{ color: TC.sub }}>正しい休憩（分）
          <input type="number" min={0} inputMode="numeric" value={brk} onChange={(e) => setBrk(e.target.value)} className={`${inputCls} text-xl font-bold`} style={inputStyle} />
        </label>
      )}
      <label className="flex flex-col gap-1 text-[13px]" style={{ color: TC.sub }}>ひとこと（なくてもOK）
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="rounded-xl border px-3 py-2 text-sm" style={inputStyle} />
      </label>
      {err && <p className="text-sm font-bold" style={{ color: TC.red }}>{err}</p>}
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <button onClick={send} disabled={busy} className="min-h-[52px] rounded-2xl text-base font-bold disabled:opacity-50" style={btnPrimary}>店長に送る</button>
        <button onClick={onCancel} className="min-h-[52px] rounded-2xl px-4 text-sm font-bold" style={btnGhost}>やめる</button>
      </div>
      <span className="text-xs leading-relaxed" style={{ color: TC.sub }}>店長が「OK」を押すと直ります。月の締めのあとは送れません（本部に相談してください）。朝5時より前の時刻は、次の日の朝として送ります。</span>
    </div>
  );
}
const hm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-[13px]" style={{ color: TC.sub }}>{label}
      <input type="time" value={value} onChange={(e) => onChange(e.target.value)} className="min-h-[52px] rounded-xl border px-3.5 text-[22px] font-bold" style={inputStyle} />
    </label>
  );
}
