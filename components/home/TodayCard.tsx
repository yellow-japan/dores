import Link from "next/link";
import type { TodayCard as T } from "@/lib/home-today";
import { cardCls, ButtonLink, Badge } from "@/components/ui/cream";
import { IconClock, IconStore } from "@/components/icons";

// ホームのいちばん上の「今日カード」。見た目は1つ、中身は立場で（lib/home-today.ts）。
const yen = (n: number | null) => (n == null ? "—" : `¥${Math.round(n).toLocaleString("ja-JP")}`);
const pct = (r: number | null) => (r == null ? "—" : `${Math.round(r * 1000) / 10}%`);
const rateTone = (r: number | null) => (r == null ? "text-ink-sub" : r >= 1 ? "text-[#4E6B2E]" : r < 0.95 ? "text-danger" : "text-accent-strong");

function Head({ icon, title, right }: { icon: React.ReactNode; title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-surface-soft text-accent-strong">{icon}</span>
        <span className="font-serif text-lg font-semibold text-ink">{title}</span>
      </span>
      {right}
    </div>
  );
}

export default function TodayCard({ card }: { card: T }) {
  if (!card) return null;

  if (card.kind === "part") {
    return (
      <section className={`${cardCls} flex flex-col gap-3 p-4`}>
        <Head icon={<IconClock className="h-5 w-5" />} title="今日のシフト" />
        {card.today ? (
          <div>
            <p className="m-0 text-2xl font-bold text-ink">{card.today.times.join("・")}</p>
            <p className="m-0 mt-0.5 text-sm text-ink-sub">{card.today.store}</p>
          </div>
        ) : (
          <p className="m-0 text-[15px] text-ink">今日はシフトがありません。{card.next && <span className="text-ink-sub">次は {card.next.date} {card.next.time}</span>}</p>
        )}
        {card.deadline && (
          <p className="m-0 rounded-xl bg-[#FBE9E4] px-3 py-2 text-sm font-bold text-danger">
            シフトの希望の締切は {card.deadline.date}（{card.deadline.daysLeft === 0 ? "今日まで" : `あと${card.deadline.daysLeft}日`}）
          </p>
        )}
        <ButtonLink href="/shift" kind="primary" className="w-full">シフトの希望を出す</ButtonLink>
      </section>
    );
  }

  if (card.kind === "store") {
    return (
      <Link href={`/store?s=${card.storeId}`} className={`${cardCls} flex flex-col gap-3 p-4 hover:bg-[#FFF3E6]`}>
        <Head icon={<IconStore className="h-5 w-5" />} title={`${card.storeName}の今日`} right={<span aria-hidden className="text-ink-sub">›</span>} />
        {card.seesSales ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-surface-soft px-3 py-2">
              <p className="m-0 text-xs text-ink-sub">昨日の売上</p>
              <p className="m-0 text-lg font-bold text-ink">{yen(card.daySales)}</p>
              <p className={`m-0 text-xs font-bold ${rateTone(card.dayRate)}`}>予算比 {pct(card.dayRate)}</p>
            </div>
            <div className="rounded-xl bg-surface-soft px-3 py-2">
              <p className="m-0 text-xs text-ink-sub">今月の着地予想</p>
              <p className="m-0 text-lg font-bold text-ink">{yen(card.forecast)}</p>
              <p className={`m-0 text-xs font-bold ${rateTone(card.forecastRate)}`}>予算比 {pct(card.forecastRate)}</p>
            </div>
          </div>
        ) : null}
        {card.working != null && <p className="m-0 text-sm text-ink">今日の出勤 <b>{card.working}人</b></p>}
      </Link>
    );
  }

  return (
    <section className={`${cardCls} flex flex-col gap-2 p-4`}>
      <Head icon={<IconStore className="h-5 w-5" />} title="担当の店" right={<Link href="/store" className="flex min-h-11 items-center text-sm font-bold text-accent-strong">全店一覧 ›</Link>} />
      <ul className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-xl border border-line p-0">
        {card.stores.map((s) => (
          <li key={s.id}>
            <Link href={`/store?s=${s.id}`} className="flex min-h-12 items-center gap-2 bg-surface px-3 hover:bg-surface-soft">
              <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-ink">{s.name}</span>
              <span className="text-sm text-ink">{yen(s.forecast)}</span>
              <span className={`w-16 text-right text-sm font-bold ${rateTone(s.rate)}`}>{pct(s.rate)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs text-ink-sub">着地予想と予算比（予算比の低い店から）{card.more > 0 && <Badge>ほか{card.more}店</Badge>}</p>
    </section>
  );
}
