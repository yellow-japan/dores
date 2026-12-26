import type { ReactNode } from "react";
import { bgImageStyle } from "@/lib/bg-image";

/**
 * ログイン系画面の共通の器（背景＋黒いガラスのカード）。
 * 会社URL（例 yellow.dores.app）で使う。ログイン画面と見た目をそろえる。
 */
export default function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative grid min-h-dvh place-items-center px-4">
      <div
        aria-hidden className="dores-bg dores-bg-img -z-10 bg-cover bg-center"
        style={bgImageStyle("/default-bg.jpg").style}
      />
      <div aria-hidden className="dores-bg -z-10 bg-gradient-to-b from-black/50 via-black/45 to-black/70" />

      <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-black/85 p-6 backdrop-blur-xl">
        <div className="mb-5 text-center">
          <p className="text-xs font-bold tracking-[0.2em] text-white/60">DO&rsquo;reS</p>
          <h1 className="mt-0.5 text-2xl font-black tracking-wide text-white drop-shadow">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-white/70">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** 入力欄の共通クラス（ログイン画面と同じ見た目）。 */
export const authInputClass =
  "min-h-[48px] w-full rounded-xl border border-white/20 bg-white/10 px-4 text-base text-white placeholder-white/40 outline-none backdrop-blur-md focus:border-white/50";

/** 送信ボタンの共通クラス。 */
export const authButtonClass =
  "min-h-[48px] w-full rounded-xl bg-amber-400 text-base font-black text-black transition hover:bg-amber-300 disabled:opacity-60";
