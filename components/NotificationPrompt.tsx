"use client";

import { useEffect, useState } from "react";
import { savePushSubscription } from "@/app/(main)/me/actions";
import { IconBell } from "@/components/icons";

function urlB64ToUint8Array(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// ホームに出す「通知を許可してください」の案内（社員向け）。
//  スマホの決まりで一度だけ許可が要るため、まだ許可していない人だけに出す。
//  許可すると自動で受け取る（種類ごとの切替は無し）。
export default function NotificationPrompt({ vapidPublicKey }: { vapidPublicKey: string }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!vapidPublicKey) return;
    const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!ok) return;
    let dismissed = false;
    try { dismissed = sessionStorage.getItem("notif-prompt-off") === "1"; } catch { /* ignore */ }
    if (dismissed) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => { if (!sub) setShow(true); })
      .catch(() => { /* ignore */ });
  }, [vapidPublicKey]);

  async function allow() {
    setBusy(true); setMsg("");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setMsg("許可されませんでした。端末の設定で通知を許可してください。"); setBusy(false); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(vapidPublicKey) });
      const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const res = await savePushSubscription({ endpoint: j.endpoint!, p256dh: j.keys!.p256dh!, auth: j.keys!.auth!, ua: navigator.userAgent });
      if (res.ok) setShow(false);
      else setMsg("保存できませんでした。もう一度お試しください。");
    } catch {
      setMsg("登録に失敗しました。ホーム画面に追加したアプリから開いて、もう一度お試しください。");
    }
    setBusy(false);
  }

  function later() {
    try { sessionStorage.setItem("notif-prompt-off", "1"); } catch { /* ignore */ }
    setShow(false);
  }

  if (!show) return null;

  return (
    <div className="rounded-[18px] border border-accent/40 bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-accent/40 bg-surface-soft text-accent-strong">
          <IconBell className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink">通知を許可してください</p>
          <p className="mt-0.5 text-sm text-ink">
            日報のリマインドやお知らせをスマホで受け取れます。はじめに一度だけ許可が必要です。
          </p>
          {msg && <p className="mt-1 text-xs text-accent-strong">{msg}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button onClick={allow} disabled={busy} className="rounded-xl bg-accent px-4 py-2 text-sm font-black text-white hover:bg-accent-strong disabled:opacity-50">
              {busy ? "設定中…" : "通知を許可する"}
            </button>
            <button onClick={later} disabled={busy} className="text-xs text-ink-sub underline">あとで</button>
          </div>
        </div>
      </div>
    </div>
  );
}
