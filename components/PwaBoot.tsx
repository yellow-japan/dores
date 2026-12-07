"use client";

import { useEffect, useState } from "react";

// Service Worker の登録と、「ホーム画面に追加」の案内（ログイン後の画面にだけ置く）。
//  ・ホーム画面から開いている時・デスクトップ・一度消した時（14日）は出さない。
const DISMISS_KEY = "dores-pwa-dismissed";
const HIDE_DAYS = 14;

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export default function PwaBoot() {
  const [show, setShow] = useState(false);
  const [platform, setPlatform] = useState<"ios" | "android" | null>(null);
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);

  useEffect(() => {
    // 1) Service Worker 登録
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => { /* 失敗しても画面は動く */ });
    }

    // 2) 案内を出すか判定
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) return; // ホーム画面から開いている → 出さない

    const ua = navigator.userAgent || "";
    const isIOS = /iphone|ipad|ipod/i.test(ua);
    const isAndroid = /android/i.test(ua);
    if (!isIOS && !isAndroid) return; // スマホのブラウザのときだけ

    // 一度「あとで/出さない」を押したら、しばらく出さない
    try {
      const t = Number(localStorage.getItem(DISMISS_KEY) || "0");
      if (t && Date.now() - t < HIDE_DAYS * 86400000) return;
    } catch { /* localStorage 不可でも続行 */ }

    setPlatform(isIOS ? "ios" : "android");

    const onBip = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", onBip);
    setShow(true);
    return () => window.removeEventListener("beforeinstallprompt", onBip);
  }, []);

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* 無視 */ }
    setShow(false);
  }
  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    try { await deferred.userChoice; } catch { /* 無視 */ }
    setDeferred(null); setShow(false);
  }

  if (!show || !platform) return null;

  return (
    <div className="pointer-events-auto fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-30 mx-auto w-[min(92%,460px)]">
      <div className="rounded-2xl border border-white/15 bg-black/70 p-3.5 shadow-xl backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-white">ホーム画面に追加すると、アプリのように使えます</p>
            {platform === "android" ? (
              <p className="mt-0.5 text-xs text-white/70">
                メニュー（⋮）→「アプリをインストール」または「ホーム画面に追加」。
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-white/70">
                Safari の「共有」<span className="px-0.5">⬆︎</span> →「ホーム画面に追加」。
                <br />※ ホーム画面から初めて開くときは、もう一度だけログインが必要です。
              </p>
            )}
          </div>
          <button onClick={dismiss} aria-label="閉じる" className="shrink-0 rounded-lg px-2 py-1 text-white/60 hover:bg-white/10 hover:text-white">×</button>
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <button onClick={dismiss} className="rounded-lg px-3 py-1.5 text-xs font-bold text-white/70 hover:bg-white/10">あとで</button>
          {platform === "android" && deferred && (
            <button onClick={install} className="rounded-lg bg-white px-3 py-1.5 text-xs font-black text-black hover:bg-white/90">インストール</button>
          )}
        </div>
      </div>
    </div>
  );
}
