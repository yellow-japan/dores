import Link from "next/link";
import type { ReactNode } from "react";
import { bgImageStyle } from "@/lib/bg-image";
import { cardCls, btnCls } from "@/components/ui/cream";

// 404・エラーの画面の器：背景のイラストの上に、クリーム色のカード（文字は全部カードの上）。
export default function StatusCard({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  const bg = bgImageStyle("/default-bg.jpg");
  return (
    <div className="relative grid min-h-dvh place-items-center px-4">
      <div aria-hidden className={`dores-bg -z-10 bg-cover bg-center ${bg.className}`} style={bg.style} />
      <div aria-hidden className="dores-bg -z-10 bg-black/30" />
      <div className={`${cardCls} w-full max-w-sm p-6 text-center`}>
        <p className="m-0 text-xs font-bold tracking-[0.2em] text-ink-sub">DO&rsquo;reS</p>
        <h1 className="m-0 mt-1 font-serif text-2xl font-semibold text-ink">{title}</h1>
        <p className="m-0 mt-2 text-sm text-ink-sub">{text}</p>
        <div className="mt-5 flex flex-col gap-2">
          {children}
          <Link href="/" className={btnCls("secondary", "w-full")}>ホームへ戻る</Link>
        </div>
      </div>
    </div>
  );
}
