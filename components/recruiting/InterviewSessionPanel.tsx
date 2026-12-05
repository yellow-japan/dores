"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { SessionRow } from "@/lib/recruiting";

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
  const [maxUses, setMaxUses] = useState("");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);

  async function create() {
    setErr("");
    if (!label.trim()) { setErr("ラベル（例：12/10 集団面接）を入れてください。"); return; }
    setBusy(true);
    const expires = new Date(Date.now() + Number(days || "7") * 86400000).toISOString();
    const { data, error } = await sb.rpc("create_interview_session", {
      p_label: label.trim(), p_interviewer: interviewer || null, p_expires_at: expires, p_max_uses: maxUses ? Number(maxUses) : null,
    });
    setBusy(false);
    if (error || !data) { setErr(error?.message.replace(/^.*:\s*/, "") || "作れませんでした。"); return; }
    setUrl(`${window.location.origin}/apply/${data}`);
    router.refresh();
  }
  async function revoke(id: string) {
    setBusy(true); await sb.rpc("revoke_interview_session", { p_session: id }); setBusy(false); router.refresh();
  }
  async function copy() { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* 手動 */ } }

  const field = "rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-white/35 outline-none focus:border-white/40";

  return (
    <div className="space-y-3 rounded-2xl border border-white/12 bg-black/30 p-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-white">応募URLを作る（集団面接）</h2>
        <button onClick={() => { setOpen((v) => !v); setUrl(""); }} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20">{open ? "閉じる" : "新しく作る"}</button>
      </div>

      {open && !url && (
        <div className="space-y-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} className={`${field} w-full`} placeholder="ラベル（例：12/10 集団面接）" />
          <div className="flex flex-wrap gap-2">
            <select value={interviewer} onChange={(e) => setInterviewer(e.target.value)} className={field}>
              <option value="">面接官（任意）</option>
              {interviewers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs text-white/70">期限<select value={days} onChange={(e) => setDays(e.target.value)} className={field}><option value="1">1日</option><option value="3">3日</option><option value="7">7日</option><option value="14">14日</option></select></label>
            <label className="flex items-center gap-1 text-xs text-white/70">上限<input value={maxUses} onChange={(e) => setMaxUses(e.target.value)} inputMode="numeric" className={`${field} w-20`} placeholder="無制限" /></label>
          </div>
          {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
          <button onClick={create} disabled={busy} className="rounded-lg bg-white px-4 py-2 text-sm font-black text-black hover:bg-white/90 disabled:opacity-60">{busy ? "作成中…" : "作る"}</button>
        </div>
      )}

      {url && (
        <div className="space-y-2 rounded-xl border border-amber-300/30 bg-amber-300/10 p-3">
          <p className="text-xs font-bold text-amber-100">この URL を面接の応募者に渡してください（1回だけ表示）。応募者がフォームで希望店を選びます。</p>
          <div className="flex gap-2">
            <input readOnly value={url} className="flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none" />
            <button onClick={copy} className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-black hover:bg-white/90">{copied ? "コピー済" : "コピー"}</button>
          </div>
        </div>
      )}

      {sessions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-white/55">作ったURL</p>
          {sessions.map((s) => {
            const expired = new Date(s.expires_at) < new Date() || !!s.revoked_at;
            return (
              <div key={s.id} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-bold text-white">{s.label}</p>
                  <p className="text-xs text-white/55">{s.used_count}件{s.max_uses ? `/${s.max_uses}` : ""}・{s.revoked_at ? "停止" : expired ? "期限切れ" : `期限 ${s.expires_at.slice(0, 10)}`}</p>
                </div>
                {!s.revoked_at && !expired && <button onClick={() => revoke(s.id)} disabled={busy} className="rounded border border-white/15 bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20">止める</button>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
