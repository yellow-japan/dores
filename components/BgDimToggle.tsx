"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setBgDim } from "@/app/(main)/me/actions";

// 「背景のイラストを薄くする」オン/オフのスイッチ。押すとすぐ保存して全画面に反映。
export default function BgDimToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  const router = useRouter();

  function toggle() {
    const next = !on;
    setOn(next); // 先に見た目を変える
    start(async () => {
      const r = await setBgDim(next);
      if (!r.ok) setOn(!next); // 失敗したら戻す
      else router.refresh(); // 背景（レイアウト）を更新
    });
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={pending}
      onClick={toggle}
      className="flex w-full items-center justify-between gap-3 disabled:opacity-60"
    >
      <span className="text-left">
        <span className="block font-bold text-white">背景のイラストを薄くする</span>
        <span className="block text-sm text-white/75">オンにすると、どの画面も背景を暗くぼかして、文字・表が読みやすくなります。</span>
      </span>
      <span
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
          on ? "border-amber-300 bg-amber-400" : "border-white/30 bg-white/15"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            on ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </span>
    </button>
  );
}
