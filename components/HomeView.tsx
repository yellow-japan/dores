import Link from "next/link";
import { IconBell, IconCalendar, IconStore, IconClock, IconTask, IconReport, IconTarget } from "@/components/icons";
import DailyReportForm from "@/components/daily/DailyReportForm";
import type { DailyItem, DailyReport } from "@/lib/daily-report";

export type NoticeLite = {
  id: string;
  title: string;
  is_important: boolean;
  published_at: string | null;
};

type Props = {
  userName: string;
  dateStr: string;
  unreadCount: number;
  latest: NoticeLite[]; // 最新の数件（未確認を上に）
  show: {
    notices: boolean;
    calendar: boolean;
    myStore: boolean;
    shift: boolean;
    task: boolean;
    dailyReport: boolean;
    myPeoplePower: boolean;
  };
  daily?: { date: string; items: DailyItem[]; report: DailyReport; canWrite: boolean; stores: { id: string; name: string }[]; defaultStoreId: string | null } | null;
  tasks?: { open: number; overdue: number } | null;
  agenda?: {
    today: { title: string; time: string; color: string; status: string }[];
    next: { title: string; date: string; time: string; color: string; status: string } | null;
  } | null;
};

// 'YYYY-MM-DDTHH:mm:ss...' or '終日' → 'HH:mm'（JST）
function hm(time: string): string {
  if (time === "終日") return "終日";
  try { return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(time)); }
  catch { return ""; }
}

// 小窓：要点だけ。使える機能だけ出す。
function Tile({
  href, Icon, title, big, sub,
}: {
  href?: string; Icon: (p: { className?: string }) => React.ReactElement; title: string; big: string; sub?: string;
}) {
  const inner = (
    <>
      <div className="flex items-center gap-1.5 text-white/80">
        <Icon className="h-4 w-4" />
        <span className="text-sm font-medium">{title}</span>
      </div>
      <p className="mt-1 text-xl font-black text-white">{big}</p>
      {sub && <p className="text-xs text-white/55">{sub}</p>}
    </>
  );
  const cls = "block rounded-2xl border border-white/12 bg-black/30 p-3.5 backdrop-blur-md transition hover:bg-black/40";
  return href ? <Link href={href} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

export default function HomeView({ userName, dateStr, unreadCount, latest, show, daily, tasks, agenda }: Props) {
  const anyTile = show.notices || show.calendar || show.myStore || show.shift || show.task;

  return (
    <div className="space-y-5">
      {/* あいさつ・日付 */}
      <section className="pt-2">
        <p className="text-sm text-white/70">{dateStr}</p>
        <h1 className="mt-1 text-2xl font-bold text-white drop-shadow">
          おかえりなさい、{userName}さん
        </h1>
      </section>

      {/* 小窓（使える機能だけ） */}
      {anyTile && (
        <section className="grid grid-cols-2 gap-3">
          {show.notices && (
            <Tile href="/notices" Icon={IconBell} title="お知らせ"
              big={`${latest.length}件`} sub={unreadCount > 0 ? `未読あり ${unreadCount}` : "未読なし"} />
          )}
          {show.calendar && (
            agenda ? (
              <Link href="/calendar" className="block rounded-2xl border border-white/12 bg-black/30 p-3.5 backdrop-blur-md transition hover:bg-black/40">
                <div className="flex items-center gap-1.5 text-white/80"><IconCalendar className="h-4 w-4" /><span className="text-sm font-medium">カレンダー</span></div>
                {agenda.today.length > 0 ? (
                  <>
                    <p className="mt-1 text-xl font-black text-white">今日 {agenda.today.length}件</p>
                    <p className="truncate text-xs text-white/55">
                      <span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: agenda.today[0].color }} />
                      {hm(agenda.today[0].time)} {agenda.today[0].title}{agenda.today[0].status === "cancelled" ? "（中止）" : agenda.today[0].status === "changed" ? "（変更）" : ""}
                    </p>
                  </>
                ) : agenda.next ? (
                  <>
                    <p className="mt-1 text-sm font-black text-white">今日はなし</p>
                    <p className="truncate text-xs text-white/55">次：{Number(agenda.next.date.slice(5, 7))}/{Number(agenda.next.date.slice(8, 10))} {agenda.next.title}</p>
                  </>
                ) : (
                  <><p className="mt-1 text-sm font-black text-white">予定なし</p><p className="text-xs text-white/55">&nbsp;</p></>
                )}
              </Link>
            ) : <Tile href="/calendar" Icon={IconCalendar} title="カレンダー" big="—" sub="" />
          )}
          {show.myStore && <Tile Icon={IconStore} title="担当店舗" big="—" sub="準備中" />}
          {show.shift && <Tile Icon={IconClock} title="シフト" big="—" sub="準備中" />}
          {show.task && (
            tasks ? (
              <Link href="/tasks" className="block rounded-2xl border border-white/12 bg-black/30 p-3.5 backdrop-blur-md transition hover:bg-black/40">
                <div className="flex items-center gap-1.5 text-white/80"><IconTask className="h-4 w-4" /><span className="text-sm font-medium">タスク</span></div>
                <p className="mt-1 text-xl font-black text-white">{tasks.open}件</p>
                <p className={`text-xs ${tasks.overdue > 0 ? "font-bold text-rose-300" : "text-white/55"}`}>{tasks.overdue > 0 ? `期限切れ ${tasks.overdue}` : "期限切れなし"}</p>
              </Link>
            ) : <Tile href="/tasks" Icon={IconTask} title="タスク" big="—" sub="" />
          )}
        </section>
      )}

      {/* お知らせの中身（少し） */}
      {show.notices && (
        <section className="rounded-3xl border border-white/15 bg-black/35 p-4 backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-white/15 bg-white/10 text-white">
              <IconBell className="h-5 w-5" />
            </span>
            <h2 className="text-base font-bold text-white">お知らせ</h2>
            {unreadCount > 0 && (
              <span className="ml-auto rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-bold text-black">
                未確認 {unreadCount}
              </span>
            )}
          </div>
          <ul className="mt-3 space-y-2">
            {latest.length === 0 && (
              <li className="rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-sm text-white/70">
                新しいお知らせはありません
              </li>
            )}
            {latest.map((n) => (
              <li key={n.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3">
                {n.is_important && (
                  <span className="shrink-0 rounded-md bg-rose-500/90 px-1.5 py-0.5 text-[10px] font-bold text-white">重要</span>
                )}
                <span className="truncate text-sm font-medium text-white/95">{n.title}</span>
              </li>
            ))}
          </ul>
          <Link
            href="/notices"
            className="mt-3 flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/10 text-sm font-bold text-white transition hover:bg-white/20"
          >
            お知らせをすべて見る
          </Link>
        </section>
      )}

      {/* 今日の日報（使える＆社員のときだけ。その場で書いて出せる） */}
      {show.dailyReport && daily && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <div className="mb-2 flex items-center gap-2">
            <IconReport className="h-5 w-5 text-white/80" />
            <h2 className="text-base font-bold text-white">今日の日報</h2>
            <span className="ml-auto text-[11px] text-white/45">締切 25時</span>
          </div>
          <DailyReportForm compact date={daily.date} items={daily.items} report={daily.report} canWrite={daily.canWrite} stores={daily.stores} defaultStoreId={daily.defaultStoreId} />
        </section>
      )}

      {/* わたしの人材力（使えるときだけ） */}
      {show.myPeoplePower && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <IconTarget className="h-5 w-5 text-white/80" />
            <h2 className="text-base font-bold text-white">わたしの人材力</h2>
          </div>
          <p className="mt-2 text-sm text-white/60">ランクやクエストの達成がここに出ます（準備中）。</p>
        </section>
      )}

      <p className="text-xs text-white/40">
        どの部品を出すかは、DO&rsquo;reS の「開発と反映」で会社ごとに選びます（出さない部品は表示されません）。ほかの機能は下の「機能」から。
      </p>
    </div>
  );
}
