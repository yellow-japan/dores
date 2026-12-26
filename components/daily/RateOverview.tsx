// 提出率の画面のいちばん上：見てよい範囲（本部＝全社）の今月の率を大きく、目標の線と目標までの差。
import type { RateSummary } from "@/lib/daily-report";
import { cardCls } from "@/components/ui/cream";

function Meter({ label, value, target, main }: { label: string; value: number | null; target: number; main: boolean }) {
  const ok = value != null && value >= target;
  const gap = value == null ? null : Math.round((target - value) * 10) / 10;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-bold text-ink-sub">{label}{main && <span className="ml-1 rounded-full bg-accent px-1.5 py-0.5 text-[11px] text-white">目標の判定</span>}</span>
      <span className={`font-serif text-4xl font-semibold tabular-nums ${value == null ? "text-ink-sub" : ok ? "text-[#4E6B2E]" : "text-danger"}`}>
        {value == null ? "—" : value.toFixed(1)}<span className="text-lg">%</span>
      </span>
      <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-soft" aria-hidden>
        <div className={`h-full ${ok ? "bg-[#4E6B2E]" : "bg-accent"}`} style={{ width: `${Math.min(100, value ?? 0)}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${target}%` }} />
      </div>
      <span className="text-xs text-ink-sub">{gap == null ? "まだ数がありません" : gap > 0 ? `目標まで あと ${gap.toFixed(1)}%` : "目標を超えています"}</span>
    </div>
  );
}

export default function RateOverview({ s, title }: { s: RateSummary; title: string }) {
  const target = Number(s.target_rate);
  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">{title}</h2>
        <span className="text-xs text-ink-sub">目標 {target}%・{s.people}人・出すべき日 {s.should_days}日</span>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Meter label="結果の提出" value={s.result_rate == null ? null : Number(s.result_rate)} target={target} main={s.target_basis === "result"} />
        <Meter label="純提出（締切まで）" value={s.pure_rate == null ? null : Number(s.pure_rate)} target={target} main={s.target_basis === "pure"} />
      </div>
      <p className="m-0 text-xs text-ink-sub">休み・毎週の休み・集計に入れない日は数えません。休みの日でも出した日は数えます。</p>
    </section>
  );
}
