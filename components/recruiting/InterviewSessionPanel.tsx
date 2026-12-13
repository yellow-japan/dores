"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { SessionRow } from "@/lib/recruiting";
import { rc } from "./ui";

// 集団面接の応募URLを作る（期限つき・共有）。発行したURLは1回だけ表示。応募者が店を選ぶ。
export default function InterviewSessionPanel({ sessions, interviewers }: { sessions: SessionRow[]; interviewers: { id: string; name: string }[] }) {
  const router = useRouter();
  const sb = createClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [label, setLabel] = useState("");
  const [interviewer, setInterviewer] = useState("");
  const [days, setDays] = useState("7");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);

  async function create() {
    setErr("");
    if (!label.trim()) { setErr("ラベル（例：12/10 集団面接）を入れてください。"); return; }
    setBusy(true);
    const expires = new Date(Date.now() + Number(days || "7") * 86400000).toISOString();
    const { data, error } = await sb.rpc("create_interview_session", {
      p_label: label.trim(), p_interviewer: interviewer || null, p_expires_at: expires, p_max_uses: null,
    });
    setBusy(false);
    if (error || !data) { setErr(error?.message.replace(/^.*:\s*/, "") || "作れませんでした。"); return; }
    setUrl(`${window.location.origin}/apply/${data}`);
    router.refresh();
  }
  async function revoke(id: string) { setBusy(true); await sb.rpc("revoke_interview_session", { p_session: id }); setBusy(false); router.refresh(); }
  async function toggleOpen(id: string, open: boolean) { setBusy(true); await sb.rpc("set_interview_session_open", { p_session: id, p_open: open }); setBusy(false); router.refresh(); }
  async function remove(id: string) { setBusy(true); await sb.rpc("delete_interview_session", { p_session: id }); setBusy(false); setDelId(null); router.refresh(); }
  async function copy() { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* 手動 */ } }
  async function copyRow(id: string, token: string) {
    try { await navigator.clipboard.writeText(`${window.location.origin}/apply/${token}`); setCopiedId(id); setTimeout(() => setCopiedId(null), 1500); } catch { /* 手動 */ }
  }

  return (
    <div className={`space-y-3 ${rc.card}`}>
      <div className="flex items-center justify-between">
        <h2 className={rc.h2}>応募URLを作る（集団面接）</h2>
        <button onClick={() => { setOpen((v) => !v); setUrl(""); }} className={rc.btnSub}>{open ? "閉じる" : "新しく作る"}</button>
      </div>

      {open && !url && (
        <div className="space-y-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} className={rc.field + " w-full"} placeholder="ラベル（例：12/10 集団面接）" />
          <div className="flex flex-wrap gap-2">
            <select value={interviewer} onChange={(e) => setInterviewer(e.target.value)} className={rc.field + " w-auto"}>
              <option value="">面接官（任意）</option>
              {interviewers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs text-black/70">期限<select value={days} onChange={(e) => setDays(e.target.value)} className={rc.field + " w-auto"}><option value="1">1日</option><option value="3">3日</option><option value="7">7日</option><option value="14">14日</option></select></label>
          </div>
          <p className="text-xs text-black/55">面接の時間だけ「受付中」にしておくと、いたずらをほぼ防げます（作った後に下のボタンで切替）。</p>
          {err && <p className={rc.err}>{err}</p>}
          <button onClick={create} disabled={busy} className={rc.btn}>{busy ? "作成中…" : "作る"}</button>
        </div>
      )}

      {url && (
        <div className="space-y-2 rounded-xl border border-black/25 bg-white/80 p-3">
          <p className="text-xs font-bold text-black">この URL を面接の応募者に渡してください（1回だけ表示）。応募者がフォームで希望店を選びます。</p>
          <div className="flex gap-2">
            <input readOnly value={url} className="flex-1 rounded-lg border border-black/20 bg-white px-3 py-2 text-xs text-black outline-none" />
            <button onClick={copy} className="rounded-lg bg-black px-3 py-2 text-xs font-bold text-white hover:bg-black/85">{copied ? "コピー済" : "コピー"}</button>
          </div>
        </div>
      )}

      {sessions.length > 0 && (
        <div className="space-y-1.5">
          <p className={`text-xs ${rc.sub}`}>作ったURL</p>
          {sessions.map((s) => {
            const expired = new Date(s.expires_at) < new Date();
            const dead = !!s.revoked_at || expired;
            const state = s.revoked_at ? "停止" : expired ? "期限切れ" : s.is_open ? "受付中" : "受付終了";
            return (
              <div key={s.id} className={`flex items-center justify-between gap-2 ${rc.item} text-sm`}>
                <div className="min-w-0">
                  <p className={`truncate ${rc.title}`}>{s.label}</p>
                  <p className="text-xs text-black/60">
                    <span className={!dead && s.is_open ? "font-bold text-emerald-700" : !dead ? "font-bold text-black/70" : ""}>{state}</span>
                    ・{s.used_count}人応募{!dead && `・期限 ${s.expires_at.slice(0, 10)}`}
                  </p>
                </div>
                {!dead ? (
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {s.url_token
                      ? <button onClick={() => copyRow(s.id, s.url_token!)} disabled={busy} className={rc.btnSub}>{copiedId === s.id ? "コピー済" : "コピー"}</button>
                      : <span className="self-center text-[11px] text-black/40">再コピー不可</span>}
                    <button onClick={() => toggleOpen(s.id, !s.is_open)} disabled={busy}
                      className={s.is_open ? rc.btnSub : rc.btn}>{s.is_open ? "受付を終了" : "受付を開始"}</button>
                    <button onClick={() => revoke(s.id)} disabled={busy} className={rc.btnSub}>止める</button>
                  </div>
                ) : delId === s.id ? (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-[11px] text-black/60">一覧から消します。応募者のデータは消えません</span>
                    <div className="flex gap-1.5">
                      <button onClick={() => remove(s.id)} disabled={busy} className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-500">消す</button>
                      <button onClick={() => setDelId(null)} disabled={busy} className={rc.btnSub}>やめる</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex shrink-0 gap-1.5">
                    <button onClick={() => setDelId(s.id)} disabled={busy} className={rc.btnSub}>削除</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
