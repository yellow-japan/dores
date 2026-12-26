"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveTarget } from "@/app/(main)/store/actions";
import StoreBg from "@/components/store/StoreBg";

export default function TargetForm(props: { storeId: string; storeName: string; month: string; initial: number | null; budget: number | null; avg4wMonth?: number | null; calendar?: React.ReactNode }) {
  const router = useRouter();
  const [target, setTarget] = useState(props.initial?.toString() ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true); setMsg(null);
    const r = await saveTarget(props.storeId, props.month, target.trim() === "" ? null : Number(target.replace(/,/g, "")));
    setBusy(false);
    setMsg(r.ok ? "目標売上を保存しました（日割りも更新）" : r.error ?? "保存に失敗しました");
    if (r.ok) router.refresh();
  }

  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4 md:max-w-2xl">
      <StoreBg />
      <Link href={`/store?s=${props.storeId}&tab=month`} className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 店舗ページへ戻る</Link>
      <h1 className="dores-title-cream mt-2 text-xl font-bold text-ink">目標売上（店長）— {props.storeName}</h1>
      <p className="text-sm text-ink-sub">{props.month.slice(0, 7)} の目標売上。予算とは別の、お店の目標です。</p>

      <div className="mt-4 space-y-3 rounded-2xl border border-line bg-surface-soft p-4 ">
        {/* 参考：本部の予算と、直近4週の同じ曜日の売上の平均で数えた月の見込み */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <div className="text-[11px] text-ink-sub">本部の予算</div>
            <div className="text-lg font-bold text-ink">{props.budget != null ? `¥${Math.round(props.budget).toLocaleString()}` : "—"}</div>
            {props.budget != null && <button onClick={() => setTarget(String(Math.round(props.budget!)))} className="mt-1 text-xs font-bold text-accent-strong">この金額を入れる</button>}
          </div>
          <div className="rounded-xl border border-line bg-surface px-3 py-2">
            <div className="text-[11px] text-ink-sub">直近4週の同じ曜日の平均で数えると</div>
            <div className="text-lg font-bold text-ink">{props.avg4wMonth != null ? `¥${Math.round(props.avg4wMonth).toLocaleString()}` : "—"}</div>
            {props.avg4wMonth != null && <button onClick={() => setTarget(String(Math.round(props.avg4wMonth!)))} className="mt-1 text-xs font-bold text-accent-strong">この金額を入れる</button>}
          </div>
        </div>
        <p className="text-xs text-ink-sub">目標はお店で決める数字なので、予算より高くても低くてもかまいません。4週の平均は、その月の営業日（定休日・休みの日をのぞく）に、直近4週の同じ曜日の売上の平均を足した金額です。</p>
        <label className="block">
          <span className="text-sm text-ink-sub">目標売上（税抜・円）</span>
          <input inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
        </label>
        <button onClick={save} disabled={busy} className="w-full rounded-xl bg-accent py-3 font-semibold text-white disabled:opacity-50">
          {busy ? "保存中…" : "目標を保存"}
        </button>
        <p className="text-xs text-ink-sub">日割りの曜日の重みは予算と同じ（本部・店長が設定）。入れていない月は「目標なし」になります。本部が予算で休みにした日は目標でも休みです。</p>
      </div>
      {msg && <p className="mt-3 text-sm text-accent-strong">{msg}</p>}
      {props.calendar}
    </div>
  );
}
