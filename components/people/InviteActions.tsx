"use client";

import { useState } from "react";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/client";

async function sha256hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * 1人分の「登録リンクを出す」操作。トークンはこの場で作り、DBにはハッシュだけ送る。
 * 出したあとに LINEで送る / コピー / QR表示。
 */
export default function InviteActions({
  personId,
  personName,
  hasActiveInvite,
}: {
  personId: string;
  personName: string;
  hasActiveInvite: boolean;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);

  async function issue() {
    setErr("");
    setBusy(true);
    try {
      const token = randToken();
      const hash = await sha256hex(token);
      const supabase = createClient();
      const { error } = await supabase.rpc("issue_registration_invite", {
        p_person: personId,
        p_token_hash: hash,
      });
      if (error) {
        setErr("リンクを出せませんでした。");
        setBusy(false);
        return;
      }
      const url = `${window.location.origin}/register?t=${token}`;
      setLink(url);
      setQr(await QRCode.toDataURL(url, { width: 240, margin: 1 }));
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  const lineText = link
    ? `【DO'reS】登録のご案内\n${personName}さん、下のリンクから登録してください。\n${link}`
    : "";

  if (!link) {
    return (
      <div className="flex items-center gap-2">
        <button
          onClick={issue}
          disabled={busy}
          className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-60"
        >
          {busy ? "作成中…" : hasActiveInvite ? "リンクを作り直す" : "登録リンクを出す"}
        </button>
        {err && <span className="text-xs text-rose-300">{err}</span>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <a
          href={`https://line.me/R/msg/text/?${encodeURIComponent(lineText)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg bg-[#06C755] px-3 py-1.5 text-xs font-bold text-white"
        >
          LINEで送る
        </a>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              setErr("コピーできませんでした。");
            }
          }}
          className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white"
        >
          {copied ? "コピーしました" : "リンクをコピー"}
        </button>
        <button
          onClick={() => setShowQr((v) => !v)}
          className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white"
        >
          {showQr ? "QRを隠す" : "QRを表示"}
        </button>
      </div>
      {showQr && qr && (
        <div className="inline-block rounded-xl bg-white p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="登録用QRコード" width={160} height={160} />
        </div>
      )}
      <p className="text-[11px] text-white/50">このリンクは1回だけ・14日で期限切れです。</p>
      {err && <p className="text-xs text-rose-300">{err}</p>}
    </div>
  );
}
