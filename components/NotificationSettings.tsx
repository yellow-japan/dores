"use client";

import { useEffect, useState } from "react";
import { savePushSubscription, deletePushSubscription, setNotificationPref, sendTestPush } from "@/app/(main)/me/actions";

const TYPE_LABEL: Record<string, string> = {
  daily_missing: "日報の書き忘れ", task_due: "タスクの期限", overdue_summary: "期限切れのまとめ",
  schedule: "予定のお知らせ", notice: "お知らせ", report_comment: "日報へのコメント",
};

function urlB64ToUint8Array(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export default function NotificationSettings({ vapidPublicKey, prefs }: {
  vapidPublicKey: string;
  prefs: { type: string; enabled: boolean }[];
}) {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [p, setP] = useState(prefs);

  useEffect(() => {
    const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setSupported(ok);
    if (!ok) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setSubscribed(!!sub))
      .catch(() => setSubscribed(false));
  }, []);

  async function subscribe() {
    setBusy(true); setMsg("");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setMsg("通知が許可されませんでした。端末の設定で許可してください。"); setBusy(false); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(vapidPublicKey) });
      const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const res = await savePushSubscription({ endpoint: j.endpoint!, p256dh: j.keys!.p256dh!, auth: j.keys!.auth!, ua: navigator.userAgent });
      if (res.ok) { setSubscribed(true); setMsg("通知を受け取る設定にしました。"); }
      else setMsg("保存できませんでした。");
    } catch {
      setMsg("通知の登録に失敗しました。ホーム画面に追加したアプリから開いて、もう一度お試しください。");
    }
    setBusy(false);
  }

  async function unsubscribe() {
    setBusy(true); setMsg("");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await deletePushSubscription(sub.endpoint); await sub.unsubscribe(); }
      setSubscribed(false); setMsg("通知を止めました。");
    } catch { setMsg("解除に失敗しました。"); }
    setBusy(false);
  }

  async function toggle(type: string, enabled: boolean) {
    setP((cur) => cur.map((x) => (x.type === type ? { ...x, enabled } : x)));
    await setNotificationPref(type, enabled);
  }

  async function testPush() {
    setBusy(true); setMsg("");
    const res = await sendTestPush();
    setMsg(res.ok ? "テスト通知を送りました。スマホをご確認ください。" : res.error);
    setBusy(false);
  }

  if (!vapidPublicKey) {
    return <p className="text-sm text-white/55">通知はまもなく使えます（準備中）。</p>;
  }
  if (!supported) {
    return <p className="text-sm text-white/55">この端末では通知を使えません。iPhone は「ホーム画面に追加」したアプリから開くと使えます。</p>;
  }

  return (
    <div className="space-y-3">
      {subscribed ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-emerald-400/20 px-2.5 py-1 text-xs font-bold text-emerald-200">通知オン</span>
          <button onClick={testPush} disabled={busy} className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white hover:bg-white/15 disabled:opacity-50">
            テスト通知を送る
          </button>
          <button onClick={unsubscribe} disabled={busy} className="text-xs text-white/60 underline">通知を止める</button>
        </div>
      ) : (
        <button onClick={subscribe} disabled={busy} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black hover:bg-amber-300 disabled:opacity-50">
          {busy ? "設定中…" : "通知を受け取る"}
        </button>
      )}
      {msg && <p className="text-xs text-white/70">{msg}</p>}

      {subscribed && (
        <div className="space-y-1.5 border-t border-white/10 pt-3">
          <p className="text-xs text-white/55">受け取る通知（切りたいものはオフに）</p>
          {p.map((it) => (
            <label key={it.type} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/90">
              {TYPE_LABEL[it.type] ?? it.type}
              <input type="checkbox" checked={it.enabled} onChange={(e) => toggle(it.type, e.target.checked)} className="h-4 w-4" />
            </label>
          ))}
        </div>
      )}
      <p className="text-[11px] text-white/40">夜中（0〜7時）は届きません（日報のリマインドだけ23時）。</p>
    </div>
  );
}
