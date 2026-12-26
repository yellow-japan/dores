"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { registerDevice, revokeDevice, setTempPin, fixDay, closeMonth, exportRows } from "@/app/(main)/timecard/actions";

export type TRow = {
  personId: string; name: string;
  shift: { start: number; end: number } | null;
  day: { in_at: string | null; out_at: string | null; work_min: number; break_min: number; night_min: number } | null;
  offline?: boolean; // Wi‑Fi が切れていたときの打刻がある
};
export type TDevice = { id: string; label: string; lastUsed: string | null; revoked: boolean };

const hhmmFromMin = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const jstHM = (iso: string | null) => iso ? new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—";
const jstMin = (iso: string) => { const s = jstHM(iso); const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

export default function TimecardManage(props: { storeId: string; date: string; monthStart: string; monthClosed: boolean; devices: TDevice[]; rows: TRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [fixing, setFixing] = useState<string | null>(null);

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl";
  const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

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

  // 1人の状態（遅刻・早退・打ち忘れ・シフトにない）
  function flags(r: TRow): { text: string; cls: string }[] {
    const out: { text: string; cls: string }[] = [];
    const hasShift = !!r.shift, hasPunch = !!r.day && (r.day.in_at || r.day.out_at);
    if (hasShift && !hasPunch) out.push({ text: "打ち忘れ", cls: "bg-rose-500/25 text-rose-200" });
    if (!hasShift && hasPunch) out.push({ text: "シフトにない出勤", cls: "bg-orange-500/25 text-orange-200" });
    if (r.shift && r.day?.in_at && jstMin(r.day.in_at) > r.shift.start + 5) out.push({ text: "遅刻", cls: "bg-amber-500/25 text-amber-200" });
    if (r.shift && r.day?.out_at && jstMin(r.day.out_at) < r.shift.end - 5) out.push({ text: "早退", cls: "bg-sky-500/25 text-sky-200" });
    if (r.day?.in_at && !r.day?.out_at) out.push({ text: "退勤おし忘れ", cls: "bg-rose-500/25 text-rose-200" });
    if (r.offline) out.push({ text: "オフライン", cls: "bg-orange-400/25 text-orange-100" });
    return out;
  }

  const go = (delta: number) => { const n = new Date(props.date + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + delta); router.push(`/timecard?s=${props.storeId}&d=${n.toISOString().slice(0, 10)}`); };

  return (
    <div className="mt-3 space-y-4">
      {/* 端末 */}
      <section className={panel}>
        <p className="text-sm font-bold text-white">お店のiPad（打刻の端末）</p>
        <div className="mt-2 space-y-1">
          {props.devices.filter((d) => !d.revoked).map((d) => (
            <div key={d.id} className="flex items-center justify-between rounded-lg bg-black/25 px-3 py-1.5 text-sm text-white/85">
              <span>{d.label}<span className="ml-2 text-xs text-white/45">{d.lastUsed ? "最後に使用 " + jstHM(d.lastUsed) : "未使用"}</span></span>
              <button onClick={() => doRevoke(d.id)} disabled={busy === d.id} className="text-xs text-rose-300">取り消す</button>
            </div>
          ))}
          {props.devices.filter((d) => !d.revoked).length === 0 && <p className="text-xs text-white/55">まだ端末がありません。</p>}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="端末の名前（例：レジ横iPad）" className="flex-1 rounded-lg border border-white/20 bg-black/40 px-3 py-1.5 text-sm text-white" />
          <button onClick={doRegister} disabled={busy === "reg"} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">この端末を登録</button>
        </div>
        {newToken && (
          <div className="mt-2 rounded-lg border border-amber-300/40 bg-amber-400/10 p-2">
            <p className="text-xs text-amber-100">端末の鍵を発行しました（1回だけ表示）。このiPadで使うなら下のボタン、ほかのiPadなら鍵をコピーして貼り付け。</p>
            <p className="mt-1 break-all rounded bg-black/40 px-2 py-1 font-mono text-[11px] text-white/80">{newToken}</p>
            <div className="mt-1 flex gap-2">
              <button onClick={() => openOnThisDevice(newToken)} className="rounded bg-amber-400 px-2 py-1 text-xs font-bold text-black">このiPadを打刻画面にする</button>
              <button onClick={() => navigator.clipboard?.writeText(newToken)} className="rounded border border-white/20 px-2 py-1 text-xs text-white/80">鍵をコピー</button>
            </div>
          </div>
        )}
      </section>

      {/* 今日の勤怠 */}
      <section className={panel}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-white">勤怠（{md(props.date)}）</p>
          <div className="flex items-center gap-1">
            <button onClick={() => go(-1)} className="rounded border border-white/20 px-2 py-0.5 text-xs text-white/80">前の日</button>
            <input type="date" value={props.date} onChange={(e) => router.push(`/timecard?s=${props.storeId}&d=${e.target.value}`)} className="rounded border border-white/20 bg-black/40 px-2 py-0.5 text-xs text-white" />
            <button onClick={() => go(1)} className="rounded border border-white/20 px-2 py-0.5 text-xs text-white/80">次の日</button>
          </div>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead><tr className="text-left text-xs text-white/55">
              <th className="py-1 pr-2">名前</th><th className="pr-2">シフト</th><th className="pr-2">出勤</th><th className="pr-2">退勤</th><th className="pr-2">実働</th><th className="pr-2">状態</th><th></th>
            </tr></thead>
            <tbody>
              {props.rows.map((r) => {
                const fs = flags(r);
                return (
                  <tr key={r.personId} className="border-t border-white/8 align-top">
                    <td className="py-1.5 pr-2 text-white">{r.name}</td>
                    <td className="pr-2 text-white/70">{r.shift ? `${hhmmFromMin(r.shift.start)}〜${hhmmFromMin(r.shift.end)}` : "—"}</td>
                    <td className="pr-2 text-white/85">{r.day ? jstHM(r.day.in_at) : "—"}</td>
                    <td className="pr-2 text-white/85">{r.day ? jstHM(r.day.out_at) : "—"}</td>
                    <td className="pr-2 text-white/85">{r.day ? `${hm(r.day.work_min)}${r.day.break_min ? `（休${r.day.break_min}分）` : ""}` : "—"}</td>
                    <td className="pr-2"><span className="flex flex-wrap gap-1">{fs.map((f, i) => <span key={i} className={`rounded px-1 text-[10px] ${f.cls}`}>{f.text}</span>)}</span></td>
                    <td className="whitespace-nowrap text-right">
                      <button onClick={() => setFixing(fixing === r.personId ? null : r.personId)} className="text-xs text-amber-300">直す</button>
                      <button onClick={() => tempPin(r.personId, r.name)} disabled={busy === r.personId} className="ml-2 text-xs text-white/60">仮番号</button>
                    </td>
                  </tr>
                );
              })}
              {props.rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-white/55">この日の人がいません。</td></tr>}
            </tbody>
          </table>
        </div>
        {fixing && <FixForm row={props.rows.find((r) => r.personId === fixing)!} date={props.date} storeId={props.storeId} onDone={() => { setFixing(null); router.refresh(); }} />}
        {msg && <p className="mt-2 text-sm text-amber-300">{msg}</p>}
      </section>

      {/* 締め・書き出し */}
      <section className={`${panel} flex flex-wrap items-center gap-2`}>
        <span className="text-sm text-white/80">{props.monthStart.slice(0, 7)}：{props.monthClosed ? <b className="text-emerald-300">締めずみ</b> : <b className="text-white">作業中</b>}</span>
        <button onClick={() => doClose(!props.monthClosed)} disabled={busy === "close"} className="rounded-lg border border-white/20 px-3 py-1.5 text-sm text-white/85">{props.monthClosed ? "締めをもどす（本部）" : "この月を締める"}</button>
        <button onClick={downloadCsv} disabled={busy === "csv"} className="rounded-lg bg-white/10 px-3 py-1.5 text-sm font-bold text-white">給与用CSVを書き出す（この半月）</button>
      </section>
    </div>
  );
}

function FixForm({ row, date, storeId, onDone }: { row: TRow; date: string; storeId: string; onDone: () => void }) {
  const [inT, setInT] = useState(row.day?.in_at ? jstHM(row.day.in_at) : row.shift ? hhmmFromMin(Math.min(row.shift.start, 1439)) : "18:00");
  const [outT, setOutT] = useState(row.day?.out_at ? jstHM(row.day.out_at) : row.shift ? hhmmFromMin(Math.min(row.shift.end, 1439)) : "23:00");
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
    <div className="mt-2 rounded-xl border border-white/15 bg-black/30 p-3">
      <p className="text-sm font-bold text-white">{row.name} さんの勤怠を直す</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-white">
        <label>出勤 <input type="time" value={inT} onChange={(e) => setInT(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white" /></label>
        <label>退勤 <input type="time" value={outT} onChange={(e) => setOutT(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white" /></label>
        <label>休憩 <input type="number" value={brk} onChange={(e) => setBrk(e.target.value)} className="w-16 rounded border border-white/25 bg-black/45 px-1 py-0.5 text-right text-white" />分</label>
        <select value={reason} onChange={(e) => setReason(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-white">
          <option>打ち忘れ</option><option>押しまちがい</option><option>その他</option>
        </select>
        <button onClick={save} disabled={busy} className="rounded bg-amber-400 px-3 py-1 text-sm font-bold text-black">直す</button>
      </div>
      <p className="mt-1 text-[11px] text-white/45">直すと記録が残ります（誰が・いつ・前・後）。退勤が出勤より前のときは翌朝あつかいです。</p>
      {err && <p className="mt-1 text-xs text-rose-300">{err}</p>}
    </div>
  );
}
