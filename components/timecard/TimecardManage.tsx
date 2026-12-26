"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { registerDevice, revokeDevice, setTempPin, fixDay, closeMonth, exportRows } from "@/app/(main)/timecard/actions";
import { TC, TcPage, jstHM, hmMin, mdw, brkText, cardStyle, inputCls, inputStyle, btnPrimary, btnGhost } from "@/components/timecard/tc-ui";

export type TPunch = { kind: "in" | "break_in" | "break_out" | "out"; punched_at: string; offline: boolean };
export type TRow = {
  personId: string; name: string;
  shift: { start: number; end: number } | null;
  day: { in_at: string | null; out_at: string | null; work_min: number; break_min: number; night_min: number } | null;
  punches: TPunch[];
};
export type TDevice = { id: string; label: string; lastUsed: string | null; revoked: boolean };
type Status = "yet" | "work" | "break" | "done" | "noout";

const STATUS: Record<Status, { label: string; fg: string; bg: string }> = {
  yet: { label: "まだ", fg: "#FFFFFF", bg: TC.sub },
  work: { label: "勤務中", fg: "#FFFFFF", bg: TC.accent },
  break: { label: "休憩中", fg: TC.text, bg: "#F3D2B0" },
  done: { label: "退勤", fg: "#333333", bg: "#EFE0D0" },
  noout: { label: "退勤なし", fg: "#FFFFFF", bg: TC.red }, // 前の日で、退勤を押していない
};
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// 営業日0時（JST）からの分
const minOf = (date: string, iso: string) => Math.round((new Date(iso).getTime() - Date.parse(`${date}T00:00:00+09:00`)) / 60000);

// 打刻から、今の状態と（今日なら今までの）実働・休憩を出す
function summarize(r: TRow, date: string, nowMin: number | null) {
  const ps = r.punches;
  const last = ps[ps.length - 1]?.kind;
  const cur: Status = !last ? (r.day?.in_at ? "work" : "yet") : last === "out" ? "done" : last === "break_in" ? "break" : "work";
  // 前の日を見ているのに、まだ勤務中・休憩中のまま＝退勤なし
  const status: Status = nowMin == null && (cur === "work" || cur === "break") ? "noout" : cur;
  let work = 0, brk = 0, open: number | null = null, bOpen: number | null = null;
  for (const p of ps) {
    const m = minOf(date, p.punched_at);
    if (p.kind === "in" || p.kind === "break_out") { if (p.kind === "break_out" && bOpen != null) { brk += m - bOpen; bOpen = null; } open = m; }
    else { if (open != null) { work += m - open; open = null; } if (p.kind === "break_in") bOpen = m; }
  }
  if (nowMin != null) { if (open != null) work += Math.max(0, nowMin - open); if (bOpen != null) brk += Math.max(0, nowMin - bOpen); }
  if (ps.length === 0 && r.day) { work = r.day.work_min; brk = r.day.break_min; }
  return { status, work, brk, offline: ps.some((p) => p.offline) };
}

export default function TimecardManage(props: {
  storeId: string; storeName: string; date: string; today: string; monthStart: string; monthClosed: boolean;
  devices: TDevice[]; rows: TRow[]; isMas: boolean; toCheck: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [fixing, setFixing] = useState<string | null>(null);
  // 今の時刻（営業日0時からの分）。今日を見ているときだけ使う
  const [clockMin] = useState(() => minOf(props.today, new Date().toISOString()));
  const isToday = props.date === props.today;
  const isPast = props.date < props.today;
  const nowMin = isToday ? clockMin : null;

  const rows = props.rows.map((r) => ({ r, s: summarize(r, props.date, nowMin) }))
    .sort((a, b) => (a.r.shift ? a.r.shift.start : 99999) - (b.r.shift ? b.r.shift.start : 99999) || a.r.name.localeCompare(b.r.name, "ja"));
  const cnt = (st: Status) => rows.filter((x) => x.s.status === st && (st !== "yet" || x.r.shift)).length;
  // シフトも打刻もない人は、下にたたんで出す
  const active = rows.filter((x) => x.r.shift || x.r.punches.length > 0 || x.r.day);
  const idle = rows.filter((x) => !active.includes(x));

  // 印：時間がすぎてから出す（シフトの始まり前に「打ち忘れ」、終わり前に「退勤おし忘れ」と出さない）
  function flags(r: TRow, s: ReturnType<typeof summarize>): { text: string; fg: string; bg: string }[] {
    const out: { text: string; fg: string; bg: string }[] = [];
    const red = { fg: "#FFFFFF", bg: TC.red }, warn = { fg: "#FFFFFF", bg: TC.accentDark }, soft = { fg: "#7E3507", bg: "#FBDDC0" };
    const passed = (m: number) => isPast || (isToday && clockMin >= m);
    const inAt = r.day?.in_at ?? r.punches.find((p) => p.kind === "in")?.punched_at ?? null;
    const outAt = r.day?.out_at ?? [...r.punches].reverse().find((p) => p.kind === "out")?.punched_at ?? null;
    if (r.shift && !inAt && !outAt && passed(r.shift.start + 10)) out.push({ text: isPast ? "打刻なし" : "シフトの時間をすぎています", ...red });
    if (!r.shift && (inAt || outAt)) out.push({ text: "シフトにない出勤", ...warn });
    if (r.shift && inAt && minOf(props.date, inAt) > r.shift.start + 5) out.push({ text: `遅刻 ${minOf(props.date, inAt) - r.shift.start}分`, ...soft });
    if (r.shift && outAt && minOf(props.date, outAt) < r.shift.end - 5) out.push({ text: `早退 ${r.shift.end - minOf(props.date, outAt)}分`, ...soft });
    if (inAt && !outAt && (r.shift ? passed(r.shift.end + 15) : isPast)) out.push({ text: "退勤おし忘れ", ...red });
    if (s.offline) out.push({ text: "オフライン", ...soft });
    return out;
  }

  function card(r: TRow, s: ReturnType<typeof summarize>) {
    const st = STATUS[s.status];
    const fs = flags(r, s);
    const inAt = r.day?.in_at ?? r.punches.find((p) => p.kind === "in")?.punched_at ?? null;
    const outAt = r.day?.out_at ?? null;
    return (
      <div key={r.personId} className={`flex flex-col gap-2 p-3.5 ${fixing === r.personId ? "sm:col-span-2" : ""}`} style={cardStyle(fs.some((f) => f.bg === TC.red) ? TC.accent : undefined)}>
        <div className="flex items-start justify-between gap-2">
          <span className="text-[17px] font-bold">{r.name}</span>
          <span className="whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ color: st.fg, background: st.bg }}>{st.label}</span>
        </div>
        <span className="text-[13px]" style={{ color: TC.sub }}>シフト {r.shift ? `${hmMin(r.shift.start)}〜${hmMin(r.shift.end)}` : "なし"}</span>
        <div className="grid grid-cols-4 gap-1 text-center text-[13px]">
          {[["出勤", jstHM(inAt) ?? "—"], ["休憩", inAt ? brkText(s.brk) : "—"], ["退勤", jstHM(outAt) ?? "—"], [s.status === "work" || s.status === "break" ? "今まで" : "実働", inAt && s.status !== "noout" ? hm(s.work) : "—"]].map(([l, v]) => (
            <div key={l} className="flex flex-col rounded-lg py-1" style={{ background: TC.bg }}>
              <span className="text-[10px]" style={{ color: TC.sub }}>{l}</span><b className="text-[15px]">{v}</b>
            </div>
          ))}
        </div>
        {fs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {fs.map((f, i) => <span key={i} className="rounded-md px-1.5 py-0.5 text-[11px] font-bold" style={{ color: f.fg, background: f.bg }}>{f.text}</span>)}
          </div>
        )}
        <div className="flex gap-2">
          <button onClick={() => setFixing(fixing === r.personId ? null : r.personId)} className="min-h-10 flex-1 rounded-xl text-sm font-bold" style={btnGhost}>{fixing === r.personId ? "閉じる" : "直す"}</button>
          <button onClick={() => tempPin(r.personId, r.name)} disabled={busy === r.personId} className="min-h-10 rounded-xl px-3 text-sm" style={btnGhost}>仮番号</button>
        </div>
        {fixing === r.personId && <FixForm row={r} date={props.date} storeId={props.storeId} onDone={() => { setFixing(null); router.refresh(); }} />}
      </div>
    );
  }

  async function doRegister() {
    setBusy("reg"); setMsg(""); setNewToken(null);
    const r = await registerDevice({ store: props.storeId, label });
    setBusy("");
    if (r.ok && r.token) { setNewToken(r.token); setLabel(""); router.refresh(); } else setMsg(r.error ?? "登録できませんでした");
  }
  function openOnThisDevice(token: string) {
    try { localStorage.setItem("dores_timecard_token", token); } catch { /* ignore */ }
    window.open("/timecard/kiosk", "_blank");
  }
  async function doRevoke(id: string) {
    if (!window.confirm("この端末を取り消すと、打刻できなくなります。よろしいですか？")) return;
    setBusy(id); const r = await revokeDevice({ id }); setBusy(""); if (r.ok) router.refresh(); else setMsg(r.error ?? "");
  }
  async function tempPin(person: string, name: string) {
    const pin = window.prompt(`${name} さんの仮の暗証番号（数字4桁）`); if (!pin) return;
    setBusy(person); const r = await setTempPin({ person, pin }); setBusy("");
    setMsg(r.ok ? `${name} さんに仮番号を出しました（本人が次に変えます）` : (r.error ?? ""));
  }
  async function doClose(close: boolean) {
    if (!window.confirm(close ? `${props.monthStart.slice(0, 7)} を締めますか？（締めたあとは本部だけが直せます）` : "締めをもどしますか？")) return;
    setBusy("close"); const r = await closeMonth({ store: props.storeId, month: props.monthStart, close }); setBusy("");
    if (r.ok) router.refresh(); else setMsg(r.error ?? "");
  }
  async function downloadCsv() {
    // この日が入っている半月（1〜15／16〜末）
    const d = Number(props.date.slice(8, 10));
    const from = d <= 15 ? props.date.slice(0, 7) + "-01" : props.date.slice(0, 7) + "-16";
    const to = d <= 15 ? props.date.slice(0, 7) + "-15" : new Date(Date.UTC(Number(props.date.slice(0, 4)), Number(props.date.slice(5, 7)), 0)).toISOString().slice(0, 10);
    setBusy("csv"); const r = await exportRows({ store: props.storeId, from, to }); setBusy("");
    if (!r.ok) { setMsg(r.error ?? "書き出せませんでした"); return; }
    const head = ["番号", "ニックネーム", "日", "出勤", "退勤", "休憩(分)", "実働(分)", "深夜(分)"];
    const lines = [head.join(",")].concat(r.rows.map((x) => [x.employee_code, x.name, x.business_date, x.in_at ?? "", x.out_at ?? "", x.break_min, x.work_min, x.night_min].join(",")));
    const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = `timecard_${from}_${to}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  const go = (d: string) => router.push(`/timecard?s=${props.storeId}&d=${d}`);
  const activeDevices = props.devices.filter((d) => !d.revoked);

  return (
    <TcPage wide back={{ href: "/store", label: "店舗" }} badge="店長" title="タイムカード" sub={props.storeName}>
      {/* 入り口 */}
      <div className="flex flex-wrap gap-2">
        <Link href={`/timecard/review?s=${props.storeId}`} className="flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold" style={btnPrimary}>
          確かめること{props.toCheck > 0 && <span className="rounded-full bg-white px-2 py-0.5 text-xs" style={{ color: TC.accentDark }}>{props.toCheck}</span>}
        </Link>
        {props.isMas && <Link href="/timecard/fixes" className="flex min-h-11 items-center rounded-xl px-4 text-sm font-bold" style={btnGhost}>直した記録（本部）</Link>}
        <Link href={`/shift/settings?s=${props.storeId}`} className="flex min-h-11 items-center rounded-xl px-4 text-sm font-bold" style={btnGhost}>店の設定</Link>
      </div>

      {/* 日を選ぶ */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[17px] font-bold">{mdw(props.date)}{isToday && <span className="ml-1 text-xs" style={{ color: TC.accentDark }}>今日</span>}</span>
        <div className="ml-auto flex items-center gap-1.5 text-sm">
          <button onClick={() => go(addDays(props.date, -1))} aria-label="前の日" className="min-h-10 whitespace-nowrap rounded-xl px-3" style={btnGhost}>‹<span className="hidden sm:inline"> 前の日</span></button>
          <input type="date" value={props.date} onChange={(e) => e.target.value && go(e.target.value)} className={inputCls} style={inputStyle} aria-label="日を選ぶ" />
          <button onClick={() => go(addDays(props.date, 1))} aria-label="次の日" className="min-h-10 whitespace-nowrap rounded-xl px-3" style={btnGhost}><span className="hidden sm:inline">次の日 </span>›</button>
          {!isToday && <button onClick={() => go(props.today)} className="min-h-10 whitespace-nowrap rounded-xl px-3 font-bold" style={btnGhost}>今日</button>}
        </div>
      </div>

      {/* この日の出勤 */}
      <div className="grid grid-cols-4 gap-2">
        {(["work", "break", "yet", "done"] as Status[]).map((st) => (
          <div key={st} className="flex flex-col rounded-[14px] px-3 py-2.5" style={{ background: TC.card }}>
            <span className="text-[11px]" style={{ color: TC.sub }} title={st === "yet" ? "シフトがあって、まだ出勤していない人" : undefined}>{STATUS[st].label}</span>
            <span className="text-[22px] font-bold">{cnt(st)}</span>
          </div>
        ))}
      </div>

      {msg && <p className="rounded-xl px-3 py-2 text-sm font-bold" style={{ background: TC.card, color: TC.accentDark }}>{msg}</p>}

      {/* 人ごと */}
      <div className="grid gap-3 sm:grid-cols-2">
        {active.map(({ r, s }) => card(r, s))}
        {active.length === 0 && <p className="text-sm" style={{ color: TC.sub }}>この日シフトや打刻のある人はいません。</p>}
      </div>
      {idle.length > 0 && (
        <details className="rounded-[14px] px-3.5 py-2.5" style={{ background: TC.card }}>
          <summary className="cursor-pointer text-sm font-bold">この日シフトのない人（{idle.length}人）</summary>
          <p className="mt-1 text-xs" style={{ color: TC.sub }}>打刻を入れ忘れた人は、ここから「直す」で入れられます。</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">{idle.map(({ r, s }) => card(r, s))}</div>
        </details>
      )}

      {/* 月の締め・書き出し */}
      <section className="flex flex-col gap-2.5 p-3.5" style={cardStyle()}>
        <div className="flex items-center justify-between">
          <span className="text-[15px] font-bold">{Number(props.monthStart.slice(5, 7))}月の締め</span>
          <span className="rounded-full px-2.5 py-0.5 text-xs font-bold" style={props.monthClosed ? { color: "#FFFFFF", background: TC.green } : { color: TC.text, background: "#EFE0D0" }}>{props.monthClosed ? "締めずみ" : "作業中"}</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <button onClick={() => doClose(!props.monthClosed)} disabled={busy === "close"} className="min-h-11 rounded-xl text-sm font-bold disabled:opacity-50" style={btnGhost}>{props.monthClosed ? "締めをもどす（本部だけ）" : "この月を締める"}</button>
          <button onClick={downloadCsv} disabled={busy === "csv"} className="min-h-11 rounded-xl text-sm font-bold disabled:opacity-50" style={btnPrimary}>給与用CSVを書き出す（この半月）</button>
        </div>
        <span className="text-xs" style={{ color: TC.sub }}>締めたあとは、本部だけが直せます。</span>
      </section>

      {/* お店の iPad */}
      <section className="flex flex-col gap-2.5 p-3.5" style={cardStyle()}>
        <span className="text-[15px] font-bold">お店の iPad（打刻の端末）</span>
        {activeDevices.map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded-xl px-3 py-2 text-sm" style={{ background: TC.bg }}>
            <span>{d.label}<span className="ml-2 text-xs" style={{ color: TC.sub }}>{d.lastUsed ? `最後に使用 ${jstHM(d.lastUsed)}` : "未使用"}</span></span>
            <button onClick={() => doRevoke(d.id)} disabled={busy === d.id} className="text-xs font-bold" style={{ color: TC.red }}>取り消す</button>
          </div>
        ))}
        {activeDevices.length === 0 && <span className="text-[13px]" style={{ color: TC.sub }}>まだ端末がありません。</span>}
        <div className="flex flex-wrap gap-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="端末の名前（例：レジ横iPad）" className={`${inputCls} min-w-0 flex-1`} style={inputStyle} />
          <button onClick={doRegister} disabled={busy === "reg"} className="min-h-11 rounded-xl px-4 text-sm font-bold disabled:opacity-50" style={btnPrimary}>この端末を登録</button>
        </div>
        {newToken && (
          <div className="flex flex-col gap-2 rounded-xl p-3" style={{ background: "#FBDDC0" }}>
            <span className="text-xs" style={{ color: "#7E3507" }}>端末の鍵を発行しました（1回だけ表示）。このiPadで使うなら下のボタン、ほかのiPadなら鍵をコピーして貼り付けます。</span>
            <span className="break-all rounded-lg px-2 py-1 font-mono text-[11px]" style={{ background: TC.card }}>{newToken}</span>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => openOnThisDevice(newToken)} className="min-h-10 rounded-xl px-3 text-sm font-bold" style={btnPrimary}>このiPadを打刻画面にする</button>
              <button onClick={() => navigator.clipboard?.writeText(newToken)} className="min-h-10 rounded-xl px-3 text-sm" style={btnGhost}>鍵をコピー</button>
            </div>
          </div>
        )}
      </section>
    </TcPage>
  );
}

function FixForm({ row, date, storeId, onDone }: { row: TRow; date: string; storeId: string; onDone: () => void }) {
  const [inT, setInT] = useState(row.day?.in_at ? jstHM(row.day.in_at)! : row.shift ? hmMin(Math.min(row.shift.start, 1439)) : "18:00");
  const [outT, setOutT] = useState(row.day?.out_at ? jstHM(row.day.out_at)! : row.shift ? hmMin(row.shift.end % 1440) : "23:00");
  const [brk, setBrk] = useState(String(row.day?.break_min ?? 0));
  const [reason, setReason] = useState("打ち忘れ");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function save() {
    setBusy(true); setErr("");
    const inAt = `${date}T${inT}:00+09:00`;
    // 退勤が出勤より前＝翌朝（24時またぎ）
    let outDate = date; if (outT <= inT) { const n = new Date(date + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); outDate = n.toISOString().slice(0, 10); }
    const outAt = `${outDate}T${outT}:00+09:00`;
    const r = await fixDay({ person: row.personId, date, store: storeId, inAt, outAt, breakMin: Number(brk) || 0, reason });
    setBusy(false); if (r.ok) onDone(); else setErr(r.error ?? "直せませんでした");
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl p-3" style={{ background: TC.bg, border: `1px solid ${TC.accent}` }}>
      <span className="text-sm font-bold">{row.name} さんの勤怠を直す</span>
      <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4" style={{ color: TC.sub }}>
        <label className="flex flex-col gap-1">出勤<input type="time" value={inT} onChange={(e) => setInT(e.target.value)} className={inputCls} style={inputStyle} /></label>
        <label className="flex flex-col gap-1">退勤<input type="time" value={outT} onChange={(e) => setOutT(e.target.value)} className={inputCls} style={inputStyle} /></label>
        <label className="flex flex-col gap-1">休憩（分）<input type="number" min={0} value={brk} onChange={(e) => setBrk(e.target.value)} className={inputCls} style={inputStyle} /></label>
        <label className="flex flex-col gap-1">理由
          <select value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} style={inputStyle}>
            <option>打ち忘れ</option><option>押しまちがい</option><option>その他</option>
          </select>
        </label>
      </div>
      <button onClick={save} disabled={busy} className="min-h-11 rounded-xl text-sm font-bold disabled:opacity-50" style={btnPrimary}>この時間で直す</button>
      <span className="text-[11px]" style={{ color: TC.sub }}>直すと記録が残ります（だれが・いつ・前・後）。退勤が出勤より前のときは翌朝あつかいです。</span>
      {err && <span className="text-xs font-bold" style={{ color: TC.red }}>{err}</span>}
    </div>
  );
}
