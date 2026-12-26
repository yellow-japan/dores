"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { previewMerge, doMerge, undoMerge, type MergePreviewRow } from "@/app/(main)/people/actions";

// 表の名前 → 画面のことば（移る件数の確認画面用）
const TABLE_LABEL: Record<string, string> = {
  shifts: "シフト", shift_requests: "シフトの希望", shift_day_off: "休み希望", shift_submissions: "シフトの提出", daily_reports: "日報",
  tasks: "タスク", timecard_punches: "打刻", timecard_days: "タイムカード", notification_prefs: "通知の設定", push_subscriptions: "スマホ通知",
  shift_member_order: "シフト表の並び順", labor_name_map: "名前の対応", rank_history: "ランク", y_league_points: "Yリーグ", labor_help: "ヘルプ",
  assignment_reservations: "所属の予約", person_type_check: "タイプ診断", calendar_attendance: "カレンダーの出欠",
};
const label = (what: string) => TABLE_LABEL[what.split(".")[0]] ?? what;

export type MergedInfo = { mergeId: string; keepId: string; keepCode: string; keepName: string; conflicts: { t: string; why: string; date?: string }[] };
export type MergedChild = { mergeId: string; dupId: string; dupCode: string };

// 人のページ（本部だけ）：この人と同じ人（重複）をまとめる／まとめたのを元にもどす
export default function MergePersonCard({ personId, personCode, merged, mergedChildren: kids = [] }: { personId: string; personCode: string; merged: MergedInfo | null; mergedChildren?: MergedChild[] }) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [pv, setPv] = useState<{ dup: { id: string; name: string; code: string; registered: boolean }; rows: MergePreviewRow[] } | null>(null);
  // ほかのカードと同じく背景をぼかす（写真の上でも読めるように）。下のドックに隠れないよう、下に余白
  const panel = "mb-28 rounded-2xl border border-white/15 bg-black/55 p-4 backdrop-blur-md";
  const confirmRef = useRef<HTMLDivElement>(null);
  // 「移るものを確かめる」のあと、確認の箱（「まとめる」ボタン）を画面のまん中に出す
  useEffect(() => { if (pv) confirmRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [pv]);

  async function undo(mergeId: string, ids: string[]) {
    if (!window.confirm("まとめたのを元にもどします。よろしいですか？")) return;
    setBusy(true); setErr("");
    const r = await undoMerge(mergeId, ids);
    setBusy(false);
    if (!r.ok) setErr(r.error); else window.location.reload();
  }

  // この人がまとめられた重複のとき
  if (merged) {
    return (
      <section className={panel}>
        <p className="text-sm font-bold text-white">この人は重複としてまとめました</p>
        <p className="mt-1 text-sm text-white/80">本物：<Link href={`/people/person/${merged.keepId}`} className="text-amber-300 underline">{merged.keepName}（{merged.keepCode}）</Link>。一覧・人数・名簿の取り込みには出ません。</p>
        {merged.conflicts.length > 0 && (
          <div className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
            <p className="font-bold">移さずに、この人に残っているもの（{merged.conflicts.length}件）</p>
            <ul className="mt-1 list-disc pl-4">{merged.conflicts.map((c, i) => <li key={i}>{label(c.t)}：{c.why}{c.date ? `（${String(c.date).slice(0, 10)}）` : ""}</li>)}</ul>
          </div>
        )}
        <button onClick={() => undo(merged.mergeId, [personId, merged.keepId])} disabled={busy} className="mt-3 rounded-lg border border-white/25 px-3 py-1.5 text-xs text-white/85 disabled:opacity-50">元にもどす</button>
        {err && <p className="mt-2 text-xs text-rose-300">{err}</p>}
      </section>
    );
  }

  async function check(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(""); setMsg(""); setPv(null);
    const r = await previewMerge(personId, code);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setPv({ dup: r.dup, rows: r.rows });
  }
  async function run() {
    if (!pv) return;
    setBusy(true); setErr("");
    const r = await doMerge(personId, pv.dup.id, note);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setPv(null); setCode("");
    setMsg(`まとめました（${r.moved}件を移しました${r.conflicts.length ? `・${r.conflicts.length}件は移さずに残しました` : ""}）`);
    window.location.reload();
  }

  return (
    <section className={panel}>
      <p className="text-sm font-bold text-white">この人と同じ人としてまとめる（本部だけ）</p>
      <p className="mt-1 text-xs text-white/60">同じ人が2人分いるとき、重複の方の番号を入れます。重複の方のデータはこの人（{personCode}）へ移り、重複の方は一覧から消えます（消さないので、元にもどせます）。</p>
      {kids.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-white/80">
          {kids.map((k) => (
            <li key={k.mergeId} className="flex items-center gap-2">まとめた重複：<Link href={`/people/person/${k.dupId}`} className="text-amber-300 underline">{k.dupCode}</Link>
              <button onClick={() => undo(k.mergeId, [personId, k.dupId])} disabled={busy} className="rounded border border-white/25 px-2 py-0.5 text-[11px] text-white/80">元にもどす</button></li>
          ))}
        </ul>
      )}
      <form onSubmit={check} className="mt-3 flex flex-wrap items-center gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="重複の方の番号（例 Y00054）" className="w-56 rounded-lg border border-white/20 bg-black/35 px-2 py-1.5 text-sm text-white placeholder:text-white/35" />
        <button disabled={busy || !code.trim()} className="rounded-lg border border-amber-300/50 px-3 py-1.5 text-xs font-bold text-amber-200 disabled:opacity-50">移るものを確かめる</button>
      </form>
      {pv && (
        <div ref={confirmRef} className="mt-3 rounded-xl border border-amber-300/60 bg-[#1c1a14]/95 p-3" style={{ scrollMarginBottom: "120px" }}>
          <p className="text-sm text-white"><b>{pv.dup.name}（{pv.dup.code}）</b>を、この人（{personCode}）にまとめます。{pv.dup.registered && <span className="text-amber-200">重複の方のログインも、この人へ移ります。</span>}</p>
          {pv.rows.length === 0 ? <p className="mt-1 text-xs text-white/70">移すデータはありません。</p> : (
            <ul className="mt-2 space-y-0.5 text-xs text-white/85">{pv.rows.map((r, i) => <li key={i}>・{label(r.what)}　{r.n}件{r.note ? `（${r.note}）` : ""}</li>)}</ul>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="メモ（例：名簿の取り込みで2人になった）" maxLength={120} className="mt-2 w-full rounded-lg border border-white/20 bg-black/35 px-2 py-1.5 text-[13px] text-white placeholder:text-white/35" />
          <div className="mt-2 flex gap-2">
            <button onClick={run} disabled={busy} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black disabled:opacity-50">まとめる</button>
            <button onClick={() => setPv(null)} className="rounded-lg border border-white/25 px-3 py-1.5 text-sm text-white/85">やめる</button>
          </div>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-rose-300">{err}</p>}
      {msg && <p className="mt-2 text-xs text-emerald-300">{msg}</p>}
    </section>
  );
}
