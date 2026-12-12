"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PLATFORM_NAV, type PNav } from "@/components/platform/platform-nav";
import { IconGrid } from "@/components/icons";

// スマホで下のドックに出す主要5つ（ホーム・会社・開発と反映・見られる人・その他）。
const PRIMARY = ["home", "companies", "deploy", "access"];

// DO'reS運営の下部ドック（黒い画面・白い線のアイコン）。
//  スマホ：主要4つ＋「その他」（押すと残り＝ホーム並び・通知・記録・設定が下から出る）。
//  広い画面(sm以上)：8つ全部を横に並べる。
export default function PlatformDock({ active }: { active: string }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const primary = PLATFORM_NAV.filter((i) => PRIMARY.includes(i.key));
  const more = PLATFORM_NAV.filter((i) => !PRIMARY.includes(i.key));
  const moreActive = more.some((i) => i.key === active);
  const go = (href: string) => { setSheet(false); router.push(href); };

  function DockButton({ item, on, onClick, extra = "" }: { item: Pick<PNav, "label" | "Icon">; on: boolean; onClick: () => void; extra?: string }) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={item.label}
        className={[
          "group flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-1 transition",
          on ? "bg-white/10" : "hover:bg-white/[0.06]",
          extra,
        ].join(" ")}
      >
        <span className={["grid h-9 w-9 place-items-center rounded-lg border border-white/10", on ? "bg-white/15 text-white" : "bg-white/[0.03] text-white/70"].join(" ")}>
          <item.Icon className="h-5 w-5" />
        </span>
        <span className={["whitespace-nowrap text-[10px]", on ? "text-white/90" : "text-white/55"].join(" ")}>
          {item.label}
        </span>
      </button>
    );
  }

  return (
    <>
      {/* 「その他」シート（スマホ）：下から出る */}
      {sheet && (
        <div className="fixed inset-0 z-30 sm:hidden" role="dialog" aria-modal="true" onClick={() => setSheet(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-white/10 bg-neutral-950 px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="grid grid-cols-2 gap-2">
              {more.map((item) => {
                const on = item.key === active;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => go(item.href)}
                    className={["flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition", on ? "border-white/20 bg-white/10 text-white" : "border-white/10 bg-white/[0.03] text-white/80 hover:bg-white/[0.06]"].join(" ")}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04]">
                      <item.Icon className="h-5 w-5" />
                    </span>
                    <span className="whitespace-nowrap text-sm font-bold">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-center px-2 pb-[max(14px,env(safe-area-inset-bottom))] pt-2">
        <div className="flex max-w-full items-end gap-1 rounded-2xl border border-white/10 bg-white/[0.04] px-2 py-1.5 backdrop-blur-xl sm:gap-2 sm:px-3">
          {/* 主要（いつも出す） */}
          {primary.map((item) => (
            <DockButton key={item.key} item={item} on={item.key === active} onClick={() => go(item.href)} />
          ))}
          {/* 残り（広い画面だけ横並び） */}
          {more.map((item) => (
            <DockButton key={item.key} item={item} on={item.key === active} onClick={() => go(item.href)} extra="hidden sm:flex" />
          ))}
          {/* その他（スマホだけ） */}
          <DockButton item={{ label: "その他", Icon: IconGrid }} on={moreActive && !sheet} onClick={() => setSheet((v) => !v)} extra="flex sm:hidden" />
        </div>
      </nav>
    </>
  );
}
