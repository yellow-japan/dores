"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// スマホのカレンダーにつなげる（本人の希望）。購読URLは1回だけ表示。合言葉と同じ扱い。
export default function IcalPanel({ active }: { active: boolean }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);

  async function issue() {
    setErr(""); setBusy(true);
    const { data, error } = await sb.rpc("issue_ical_token");
    setBusy(false);
    if (error || !data) { setErr(error?.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    setUrl(`${window.location.origin}/api/ical/${data}`);
    router.refresh();
  }
  async function revoke() {
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("revoke_ical_token");
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    setUrl(""); router.refresh();
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* 手動コピー */ }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-white/70">スマホのカレンダー（iPhone・Google）に予定を出せます。見てよい予定だけ・最小限（タイトル・日時・場所・種類）を流します。メモや資料は流さず「DO&apos;reS で開く」ようにします。</p>

      {url ? (
        <div className="space-y-2 rounded-xl border border-amber-300/30 bg-amber-300/10 p-3">
          <p className="text-xs font-bold text-amber-100">この URL は合言葉です。1回だけ表示します。コピーして登録してください。</p>
          <div className="flex gap-2">
            <input readOnly value={url} className="flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none" />
            <button type="button" onClick={copy} className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-black hover:bg-white/90">{copied ? "コピー済" : "コピー"}</button>
          </div>
          <div className="text-xs text-white/70">
            <p className="font-bold text-white/85">追加のしかた</p>
            <p>・iPhone：設定 → カレンダー → アカウント → アカウントを追加 → その他 → 照会するカレンダーを追加 → この URL を貼る</p>
            <p>・Google カレンダー：他のカレンダー → URL で追加 → この URL を貼る</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={issue} disabled={busy}
            className="rounded-lg bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/90 disabled:opacity-60">
            {active ? "URLを作り直す" : "スマホのカレンダーにつなげる"}
          </button>
          {active && <button type="button" onClick={revoke} disabled={busy}
            className="rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20">つなげるのをやめる</button>}
        </div>
      )}
      {active && !url && <p className="text-xs text-white/50">いまつながっています。作り直すと前の URL は使えなくなります。</p>}
      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
    </div>
  );
}
