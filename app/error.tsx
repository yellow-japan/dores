"use client";

import { useEffect } from "react";
import StatusCard from "@/components/ui/StatusCard";
import { btnCls } from "@/components/ui/cream";

// 画面でエラーが起きたとき（もう一度ためす・ホームへ戻る）
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("[error]", error); }, [error]);
  return (
    <StatusCard title="うまく表示できませんでした" text="通信が混んでいるか、一時的なエラーです。もう一度ためしてください。続くときは本部に連絡してください。">
      <button type="button" onClick={() => reset()} className={btnCls("primary", "w-full")}>もう一度ためす</button>
    </StatusCard>
  );
}
