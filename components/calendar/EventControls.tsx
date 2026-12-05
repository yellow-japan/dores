"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// 予定の中身ページの操作。対象者は出欠。本部は 中止・その回の変更/中止・タスク化・資料追加。
export default function EventControls({
  eventId, occurrenceDate, takeAttendance, myAttendance, canManage, cancelled, isRecurring,
}: {
  eventId: string; occurrenceDate: string; takeAttendance: boolean;
  myAttendance: "yes" | "no" | null; canManage: boolean; cancelled: boolean; isRecurring: boolean;
}) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);
  const [madeMsg, setMadeMsg] = useState("");
  const [atOpen, setAtOpen] = useState(false);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  async function run(p: PromiseLike<{ error: { message: string } | null }>, after?: () => void) {
    setErr(""); setBusy(true);
    const { error } = await p;
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    after?.(); router.refresh();
  }

  async function makeTasks() {
    setErr(""); setBusy(true);
    const { data, error } = await sb.rpc("calendar_make_tasks", { p_event: eventId, p_occurrence_date: occurrenceDate });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    setMadeMsg(`${data ?? 0}件のタスクを作りました（対象の社員へ）。`);
    router.refresh();
  }

  async function addLink() {
    if (!linkTitle.trim() || !linkUrl.trim()) { setErr("資料の名前とURLを入れてください。"); return; }
    await run(sb.rpc("add_event_attachment", { p_event: eventId, p_kind: "link", p_title: linkTitle.trim(), p_url: linkUrl.trim(), p_path: null }),
      () => { setLinkTitle(""); setLinkUrl(""); });
  }

  async function uploadFile(file: File) {
    setErr(""); setBusy(true);
    const { data: tid } = await sb.rpc("current_tenant_id");
    if (!tid) { setBusy(false); setErr("会社が分かりませんでした。"); return; }
    const safe = file.name.replace(/[^\w.\-ぁ-んァ-ヶ一-龠]/g, "_");
    const path = `${tid}/${eventId}/${Date.now()}_${safe}`;
    const up = await sb.storage.from("calendar-files").upload(path, file, { upsert: false });
    if (up.error) { setBusy(false); setErr(up.error.message || "アップロードできませんでした。"); return; }
    const { error } = await sb.rpc("add_event_attachment", { p_event: eventId, p_kind: "file", p_title: file.name, p_url: null, p_path: path });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* 出欠（出欠をとる予定だけ・対象者） */}
      {takeAttendance && !cancelled && (
        <div className="rounded-xl border border-white/12 bg-white/5 p-3">
          <p className="mb-2 text-xs text-white/55">出欠（{occurrenceDate}）</p>
          <div className="flex gap-2">
            {(["yes", "no"] as const).map((s) => (
              <button key={s} type="button" disabled={busy}
                onClick={() => run(sb.rpc("respond_attendance", { p_event: eventId, p_occurrence_date: occurrenceDate, p_status: s, p_reason: s === "no" ? (reason || null) : null }))}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-60 ${myAttendance === s ? (s === "yes" ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-100" : "border-rose-400/50 bg-rose-400/20 text-rose-100") : "border-white/15 bg-white/5 text-white/70 hover:bg-white/10"}`}>
                {s === "yes" ? "出る" : "出ない"}
              </button>
            ))}
          </div>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="出ない理由（任意）"
            className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white placeholder-white/35 outline-none focus:border-white/40" />
        </div>
      )}

      {/* 本部の操作 */}
      {canManage && (
        <div className="space-y-2 rounded-xl border border-white/12 bg-white/5 p-3">
          <p className="text-xs text-white/55">本部の操作</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => router.push(`/calendar/${eventId}/edit`)}
              className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">内容を直す</button>
            <button type="button" disabled={busy} onClick={makeTasks}
              className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">提出期限→タスク化</button>
            {isRecurring && (
              <button type="button" disabled={busy}
                onClick={() => run(sb.rpc("override_occurrence", { p_event: eventId, p_occurrence_date: occurrenceDate, p_cancel: true, p_note: "この回を中止" }))}
                className="rounded-lg border border-amber-300/40 bg-amber-300/10 px-3 py-1.5 text-xs font-bold text-amber-100 hover:bg-amber-300/20">この回だけ中止</button>
            )}
            {!cancelled && (
              <button type="button" disabled={busy} onClick={() => setShowReason((v) => !v)}
                className="rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-400/20">予定を中止</button>
            )}
          </div>
          {showReason && (
            <div className="flex gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="中止の理由（任意）"
                className="flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm text-white placeholder-white/35 outline-none focus:border-white/40" />
              <button type="button" disabled={busy} onClick={() => run(sb.rpc("cancel_event", { p_event: eventId, p_reason: reason || null }), () => setShowReason(false))}
                className="rounded-lg bg-rose-500/80 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500">中止にする</button>
            </div>
          )}
          <div>
            <button type="button" onClick={() => setAtOpen((v) => !v)} className="text-xs text-white/60 underline hover:text-white">資料を足す</button>
            {atOpen && (
              <div className="mt-2 space-y-2 rounded-lg border border-white/10 bg-black/20 p-2.5">
                <p className="text-[11px] text-white/50">リンクを足す</p>
                <div className="flex flex-wrap gap-2">
                  <input value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} placeholder="名前" className="min-w-[90px] flex-1 rounded border border-white/15 bg-black/30 px-2 py-1.5 text-xs text-white placeholder-white/35 outline-none" />
                  <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://…" className="min-w-[140px] flex-[2] rounded border border-white/15 bg-black/30 px-2 py-1.5 text-xs text-white placeholder-white/35 outline-none" />
                  <button type="button" disabled={busy} onClick={addLink} className="rounded border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/20">足す</button>
                </div>
                <p className="text-[11px] text-white/50">ファイルを足す（予定を見てよい人だけ読めます）</p>
                <input type="file" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadFile(f); e.target.value = ""; }}
                  className="block w-full text-xs text-white/70 file:mr-2 file:rounded file:border-0 file:bg-white/15 file:px-2 file:py-1 file:text-xs file:text-white" />
              </div>
            )}
          </div>
          {madeMsg && <p className="rounded-lg bg-emerald-400/15 px-3 py-1.5 text-xs text-emerald-100">{madeMsg}</p>}
        </div>
      )}

      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
    </div>
  );
}
