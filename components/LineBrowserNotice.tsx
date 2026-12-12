"use client";

import { useEffect, useState } from "react";

// LINEの中のブラウザで開いていると、ホーム画面に追加ができない。
//  → 「Safari（iPhone）/ ブラウザ（Android）で開いてから」と案内する。
export default function LineBrowserNotice() {
  const [show, setShow] = useState(false);
  const [ios, setIos] = useState(true);

  useEffect(() => {
    const ua = navigator.userAgent || "";
    const inLine = /Line\//i.test(ua);
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    let dismissed = false;
    try { dismissed = sessionStorage.getItem("line-notice-off") === "1"; } catch { /* ignore */ }
    if (inLine && !dismissed) { setIos(isIos); setShow(true); }
  }, []);

  if (!show) return null;

  function close() {
    try { sessionStorage.setItem("line-notice-off", "1"); } catch { /* ignore */ }
    setShow(false);
  }

  const how = ios
    ? "右下の「…」から「他のブラウザで開く」→ Safari を選び、Safari で「ホーム画面に追加」してください。"
    : "右上の「︙」から「他のブラウザで開く」→ Chrome を選び、Chrome で「ホーム画面に追加」してください。";

  return (
    <div className="fixed inset-x-0 top-0 z-50 px-3 pt-[max(8px,env(safe-area-inset-top))]">
      <div className="mx-auto flex max-w-2xl items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-500/95 px-4 py-3 text-black shadow-lg backdrop-blur">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">ホーム画面に追加は{ios ? "Safari" : "ブラウザ"}で開いてから</p>
          <p className="mt-0.5 text-xs leading-relaxed text-black/80">
            いまLINEの中で開いています。{how}
          </p>
        </div>
        <button onClick={close} aria-label="閉じる" className="shrink-0 rounded-lg px-2 py-1 text-lg font-black leading-none text-black/60 hover:text-black">×</button>
      </div>
    </div>
  );
}
