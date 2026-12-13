"use client";

import { useState } from "react";
import Link from "next/link";
import { IconTarget, IconChart, IconUser } from "@/components/icons";

// 本部の「人材力」枠：会社の人材力ダッシュボード／個人の人材力を画面切り替え。点数は準備中。
export default function HqPeoplePower() {
  const [tab, setTab] = useState<"company" | "person">("company");
  const chip = (on: boolean) => `rounded-full px-3 py-1 text-sm ${on ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/75"}`;
  return (
    <section className="rounded-2xl border border-white/12 bg-black/30 p-4 backdrop-blur-md">
      <div className="mb-2 flex items-center gap-2">
        <IconTarget className="h-5 w-5 text-white/80" />
        <h2 className="text-base font-bold text-white">人材力（本部）</h2>
      </div>
      <div className="mb-3 flex gap-1.5">
        <button onClick={() => setTab("company")} className={chip(tab === "company")}>会社</button>
        <button onClick={() => setTab("person")} className={chip(tab === "person")}>個人</button>
      </div>
      {tab === "company" ? (
        <div className="space-y-2">
          <p className="text-sm text-white/60">会社の人材力ダッシュボード（点数は準備中）。</p>
          <Link href="/people/analytics" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/15">
            <IconChart className="h-4 w-4" /> 人材分析を開く
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-white/60">個人の人材力（点数は準備中）。人材で人を選ぶと個人ページで見られます。</p>
          <Link href="/people" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/15">
            <IconUser className="h-4 w-4" /> 人材を開く
          </Link>
        </div>
      )}
      <div className="mt-3 border-t border-white/10 pt-3">
        <Link href="/people/preview" className="inline-flex items-center gap-2 text-sm text-white/70 hover:text-white">
          みんなの見え方を確認する ›
        </Link>
      </div>
    </section>
  );
}
