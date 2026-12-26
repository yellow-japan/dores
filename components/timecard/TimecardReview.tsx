"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { fixOut, askOut, decideFix, checkFlag, decideOffline } from "@/app/(main)/timecard/actions";
import { TC, TcPage, jstHM, hmMin, shiftText, mdw, brkText, isoOf, KIND_LABEL, cardStyle, inputCls, inputStyle, btnPrimary, btnGhost } from "@/components/timecard/tc-ui";

export type MissedRow = { person_id: string; name: string; in_at: string; shift_start: number | null; shift_end: number | null; suggest_out: string | null; asked: boolean };
type Val = { in_at: string | null; out_at: string | null; break_min: number | null };
export type ReqRow = { id: string; person_id: string; name: string; business_date: string; kind: string; current_val: Val; requested: Val; note: string | null; shift_start: number | null; shift_end: number | null; closed: boolean };
export type PendingRow = { id: string; person_id: string; name: string; kind: string; device_at: string; reason: string };
export type FlagRow = { person_id: string; name: string; business_date: string; flag: string; detail: string; checked: boolean };

const PUNCH_LABEL: Record<string, string> = { in: "出勤", break_in: "休憩に入る", break_out: "休憩から戻る", out: "退勤" };
const FLAG: Record<string, { tag: string; fg: string; bg: string }> = {
  shift_gap: { tag: "シフトずれ", fg: "#FFFFFF", bg: TC.accentDark },
  offline: { tag: "オフライン", fg: "#7E3507", bg: "#FBDDC0" },
  long_break: { tag: "休憩が長い", fg: TC.text, bg: "#F3D2B0" },
  no_shift: { tag: "シフトなし", fg: "#FFFFFF", bg: "#5B2908" },
};
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// 今の値 → 頼まれた値（種類ごとに見せる所を変える）
function beforeAfter(r: ReqRow): [string, string] {
  const c = r.current_val ?? {}, q = r.requested ?? {};
  const t = (v: string | null | undefined) => jstHM(v) ?? "まだ";
  if (r.kind === "out_missed") return [`退勤 ${t(c.out_at)}`, `退勤 ${t(q.out_at)}`];
  if (r.kind === "in_missed") return [`出勤 ${t(c.in_at)}`, `出勤 ${t(q.in_at)}`];
  if (r.kind === "break_wrong") return [`休憩 ${brkText(c.break_min ?? 0)}`, `休憩 ${brkText(q.break_min ?? 0)}`];
  return [`${t(c.in_at)}〜${t(c.out_at)}・休憩${brkText(c.break_min ?? 0)}`, `${t(q.in_at)}〜${t(q.out_at)}・休憩${brkText(q.break_min ?? 0)}`];
}

export default function TimecardReview(props: { storeId: string; storeName: string; date: string; today: string; missed: MissedRow[]; reqs: ReqRow[]; pending: PendingRow[]; flags: FlagRow[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [showChecked, setShowChecked] = useState(false);
  const [now] = useState(() => Date.now());
  // 今日は、シフトの終わりがまだ来ていない人（勤務中）は押し忘れに出さない
  const working = props.date === props.today ? props.missed.filter((r) => r.suggest_out && new Date(r.suggest_out).getTime() > now) : [];
  const missed = props.missed.filter((r) => !working.includes(r));
  const flags = props.flags.filter((f) => showChecked || !f.checked);
  const unchecked = props.flags.filter((f) => !f.checked).length;
  const run = async (p: Promise<{ ok: boolean; error: string | null }>, done?: string) => {
    setMsg(""); const r = await p;
    if (!r.ok) setMsg(r.error ?? "できませんでした"); else { if (done) setMsg(done); router.refresh(); }
    return r.ok;
  };

  return (
    <TcPage back={{ href: `/timecard?s=${props.storeId}`, label: `タイムカード（${props.storeName}）` }} badge="店長" title="確かめること">
      {msg && <p className="rounded-xl px-3 py-2 text-sm font-bold" style={{ background: TC.card, color: TC.accentDark }}>{msg}</p>}

      {/* ② 退勤の押し忘れ */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-bold">退勤の押し忘れ（{missed.length}）</h2>
          <div className="flex items-center gap-1 text-xs">
            <Link href={`/timecard/review?s=${props.storeId}&d=${addDays(props.date, -1)}`} className="rounded-lg px-2 py-1" style={btnGhost}>前の日</Link>
            <span className="font-bold">{md(props.date)}</span>
            {props.date < props.today && <Link href={`/timecard/review?s=${props.storeId}&d=${addDays(props.date, 1)}`} className="rounded-lg px-2 py-1" style={btnGhost}>次の日</Link>}
          </div>
        </div>
        {missed.length === 0 && <p className="text-[13px]" style={{ color: TC.sub }}>{mdw(props.date)}：退勤を押していない人はいません。</p>}
        {missed.map((r) => <MissedCard key={r.person_id} r={r} storeId={props.storeId} date={props.date} run={run} />)}
        {working.length > 0 && <p className="text-xs" style={{ color: TC.sub }}>勤務中：{working.map((r) => `${r.name}さん（〜${jstHM(r.suggest_out)}）`).join("、")}。シフトの終わりが来たら、ここに出ます。</p>}
        {missed.length > 0 && <p className="text-xs leading-relaxed" style={{ color: TC.sub }}>「本人に聞く」を押すと、本人に「退勤を押し忘れていませんか？」とお知らせが届きます。本人が時刻を送ると、下の「直してください」に出ます。</p>}
      </section>

      {/* ④ 直してください */}
      <section className="flex flex-col gap-2.5">
        <h2 className="mt-1 text-[17px] font-bold">直してください（{props.reqs.length}）</h2>
        {props.reqs.length === 0 && <p className="text-[13px]" style={{ color: TC.sub }}>いまはありません。</p>}
        {props.reqs.map((r) => <ReqCard key={r.id} r={r} run={run} />)}
      </section>

      {/* オフラインの確認待ち */}
      {props.pending.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="mt-1 text-[17px] font-bold">オフライン打刻の確認待ち（{props.pending.length}）</h2>
          <p className="-mt-1.5 text-xs" style={{ color: TC.sub }}>Wi‑Fi が切れていたときの打刻で、そのまま入れなかったものです。入れるか見送るかを決めます。</p>
          {props.pending.map((p) => (
            <div key={p.id} className="flex flex-col gap-2 p-3.5" style={cardStyle()}>
              <div className="flex items-baseline justify-between">
                <span className="text-[15px] font-bold">{p.name}</span>
                <span className="text-xs" style={{ color: TC.sub }}>{md(new Date(new Date(p.device_at).getTime() + 9 * 3600e3).toISOString().slice(0, 10))} {jstHM(p.device_at)}</span>
              </div>
              <span className="text-sm">{PUNCH_LABEL[p.kind] ?? p.kind}（iPad で押した時刻）</span>
              <span className="text-xs" style={{ color: TC.red }}>{p.reason}</span>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => run(decideOffline({ id: p.id, accept: true }), "打刻に入れました")} className="min-h-[44px] rounded-xl text-sm font-bold" style={btnPrimary}>打刻に入れる</button>
                <button onClick={() => run(decideOffline({ id: p.id, accept: false }), "見送りました")} className="min-h-[44px] rounded-xl text-sm font-bold" style={btnGhost}>見送る</button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* ④ あやしい打刻 */}
      <section className="flex flex-col gap-2.5">
        <div className="mt-1 flex items-center justify-between">
          <h2 className="text-[17px] font-bold">あやしい打刻（{unchecked}）</h2>
          <button onClick={() => setShowChecked((v) => !v)} className="text-xs underline" style={{ color: TC.sub }}>{showChecked ? "確認ずみをかくす" : "確認ずみも見る"}</button>
        </div>
        <p className="-mt-1.5 text-xs" style={{ color: TC.sub }}>この2週間。まちがいとは限りません。見て、問題なければ「確認した」を押します。</p>
        {flags.length === 0 && <p className="text-[13px]" style={{ color: TC.sub }}>いまはありません。</p>}
        {flags.map((f) => {
          const s = FLAG[f.flag] ?? FLAG.shift_gap;
          return (
            <div key={`${f.person_id}:${f.business_date}:${f.flag}`} className="flex items-center gap-3 px-3.5 py-3" style={cardStyle()}>
              <span className="w-16 flex-none rounded-lg px-1.5 py-1 text-center text-[11px] font-bold" style={{ color: s.fg, background: s.bg }}>{s.tag}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-bold">{f.name}・{md(f.business_date)}</span>
                <span className="text-[13px]" style={{ color: "#333" }}>{f.detail}</span>
              </div>
              {f.checked
                ? <span className="flex-none rounded-xl px-2.5 py-2 text-xs font-bold" style={{ background: "#E6EBD2" }}>✓ 確認ずみ</span>
                : <button onClick={() => run(checkFlag({ store: props.storeId, person: f.person_id, date: f.business_date, flag: f.flag }))} className="min-h-10 flex-none rounded-xl px-2.5 text-xs font-bold" style={btnGhost}>確認した</button>}
            </div>
          );
        })}
      </section>
    </TcPage>
  );
}

type Run = (p: Promise<{ ok: boolean; error: string | null }>, done?: string) => Promise<boolean>;

function MissedCard({ r, storeId, date, run }: { r: MissedRow; storeId: string; date: string; run: Run }) {
  const [mode, setMode] = useState<"suggest" | "input">(r.suggest_out ? "suggest" : "input");
  const [t, setT] = useState(r.shift_end != null ? hmMin(r.shift_end % 1440) : "23:00");
  const [busy, setBusy] = useState(false);
  const outAt = mode === "suggest" && r.suggest_out ? r.suggest_out : isoOf(date, t);
  return (
    <div id={`p-${r.person_id}`} className="flex flex-col gap-2.5 p-3.5" style={cardStyle(TC.accent)}>
      <div className="flex items-baseline justify-between">
        <span className="text-[17px] font-bold">{r.name}</span>
        <span className="text-[13px]" style={{ color: TC.sub }}>シフト {shiftText(r.shift_start, r.shift_end)}</span>
      </div>
      <span className="text-sm" style={{ color: "#333" }}>出勤 {jstHM(r.in_at)}　→　退勤 <b style={{ color: TC.red }}>まだ押していません</b></span>
      <label className="flex flex-col gap-1 text-[13px]" style={{ color: TC.sub }}>退勤の時刻
        <select value={mode} onChange={(e) => setMode(e.target.value as "suggest" | "input")} className={inputCls} style={inputStyle}>
          {r.suggest_out && <option value="suggest">{jstHM(r.suggest_out)}（シフトの終わり）</option>}
          <option value="input">時刻を入れる</option>
        </select>
      </label>
      {mode === "input" && <input type="time" value={t} onChange={(e) => setT(e.target.value)} className={`${inputCls} text-lg font-bold`} style={inputStyle} />}
      <div className="grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={async () => { setBusy(true); await run(fixOut({ store: storeId, person: r.person_id, date, outAt }), `${r.name}さんの退勤を入れました（店長が直した記録が残ります）`); setBusy(false); }}
          className="min-h-[46px] rounded-xl text-sm font-bold disabled:opacity-50" style={btnPrimary}>この時刻で退勤にする</button>
        <button disabled={busy || r.asked} onClick={async () => { setBusy(true); await run(askOut({ store: storeId, person: r.person_id, date }), `${r.name}さんに聞きました`); setBusy(false); }}
          className="min-h-[46px] rounded-xl text-sm font-bold disabled:opacity-50" style={btnGhost}>{r.asked ? "本人に聞きました" : "本人に聞く"}</button>
      </div>
    </div>
  );
}

function ReqCard({ r, run }: { r: ReqRow; run: Run }) {
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = r.requested ?? {};
  const [inT, setInT] = useState(jstHM(q.in_at) ?? (r.shift_start != null ? hmMin(r.shift_start % 1440) : "18:00"));
  const [outT, setOutT] = useState(jstHM(q.out_at) ?? (r.shift_end != null ? hmMin(r.shift_end % 1440) : "23:00"));
  const [brk, setBrk] = useState(String(q.break_min ?? 0));
  const [before, after] = beforeAfter(r);
  const go = async (p: Promise<{ ok: boolean; error: string | null }>, done: string) => { setBusy(true); await run(p, done); setBusy(false); };
  return (
    <div id={`req-${r.id}`} className="flex flex-col gap-2 p-3.5" style={cardStyle(TC.accent)}>
      <div className="flex items-baseline justify-between">
        <span className="text-base font-bold">{r.name}</span>
        <span className="text-xs" style={{ color: TC.sub }}>{mdw(r.business_date)}</span>
      </div>
      <span className="text-sm font-bold" style={{ color: TC.accentDark }}>{KIND_LABEL[r.kind] ?? r.kind}</span>
      <div className="flex flex-wrap items-center gap-2.5 text-[15px]">
        <span style={{ color: TC.sub }}>今 {before}</span><span aria-hidden="true">→</span><b className="text-lg">{after}</b>
      </div>
      {r.note && <span className="text-[13px] leading-relaxed" style={{ color: "#333" }}>「{r.note}」</span>}
      <span className="text-xs" style={{ color: TC.sub }}>シフト {shiftText(r.shift_start, r.shift_end)}</span>
      {r.closed && <span className="text-xs font-bold" style={{ color: TC.red }}>締めた月の日です。直せるのは本部だけです。</span>}
      {edit && (
        <div className="grid grid-cols-3 gap-2 text-[13px]" style={{ color: TC.sub }}>
          <label className="flex flex-col gap-1">出勤<input type="time" value={inT} onChange={(e) => setInT(e.target.value)} className={inputCls} style={inputStyle} /></label>
          <label className="flex flex-col gap-1">退勤<input type="time" value={outT} onChange={(e) => setOutT(e.target.value)} className={inputCls} style={inputStyle} /></label>
          <label className="flex flex-col gap-1">休憩(分)<input type="number" min={0} value={brk} onChange={(e) => setBrk(e.target.value)} className={inputCls} style={inputStyle} /></label>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {edit
          ? <button disabled={busy} onClick={() => go(decideFix({ id: r.id, action: "change", inAt: isoOf(r.business_date, inT), outAt: isoOf(r.business_date, outT), breakMin: Math.max(0, Number(brk) || 0) }), `${r.name}さんの打刻を直しました`)}
              className="min-h-[46px] rounded-xl text-sm font-bold disabled:opacity-50" style={btnPrimary}>この時間で直す</button>
          : <button disabled={busy} onClick={() => go(decideFix({ id: r.id, action: "ok" }), `${r.name}さんの打刻を直しました（本人に知らせます）`)}
              className="min-h-[46px] rounded-xl text-[15px] font-bold disabled:opacity-50" style={btnPrimary}>OK</button>}
        <button disabled={busy} onClick={() => setEdit((v) => !v)} className="min-h-[46px] rounded-xl text-sm font-bold" style={btnGhost}>{edit ? "もどす" : "時間を変える"}</button>
        <button disabled={busy} onClick={() => { const note = window.prompt("見送る理由（なくてもOK）") ; if (note === null) return; go(decideFix({ id: r.id, action: "reject", note }), "見送りました（本人に知らせます）"); }}
          className="min-h-[46px] rounded-xl text-sm font-bold" style={btnGhost}>見送り</button>
      </div>
    </div>
  );
}
