// 本部・代表のホーム：今月の日報の提出率（目標とくらべる）。今日カードの下に小さく。
import Link from "next/link";
import { cardCls } from "@/components/ui/cream";

export default function DailyRateCard({ rate }: { rate: { rate: number | null; target: number; basis: "result" | "pure" } }) {
  const ok = rate.rate != null && rate.rate >= rate.target;
  return (
    <Link href="/report/rates" className={`${cardCls} flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-surface-soft`}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-ink">今月の日報 提出率</span>
        <span className="block text-xs text-ink-sub">{rate.basis === "pure" ? "純提出" : "結果の提出"}・目標 {rate.target}%</span>
      </span>
      <span className={`font-serif text-2xl font-semibold tabular-nums ${rate.rate == null ? "text-ink-sub" : ok ? "text-[#4E6B2E]" : "text-danger"}`}>
        {rate.rate == null ? "—" : `${rate.rate.toFixed(1)}%`}
      </span>
      <span aria-hidden className="text-ink-sub">›</span>
    </Link>
  );
}
