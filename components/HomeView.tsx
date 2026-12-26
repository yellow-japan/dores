import Link from "next/link";
import { IconBell, IconCalendar, IconStore, IconClock, IconTask, IconReport, IconTarget, IconUser, IconChart } from "@/components/icons";
import DailyReportForm from "@/components/daily/DailyReportForm";
import DayOffButton from "@/components/daily/DayOffButton";
import DailyRateCard from "@/components/home/DailyRateCard";
import HqPeoplePower from "@/components/HqPeoplePower";
import type { DailyItem, DailyReport } from "@/lib/daily-report";
import TodayCard from "@/components/home/TodayCard";
import type { TodayCard as TodayCardT } from "@/lib/home-today";

export type NoticeLite = {
  id: string;
  title: string;
  is_important: boolean;
  published_at: string | null;
};

export type HomeWidget = { widget_key: string; size: "small" | "medium" | "large"; enabled: boolean };

type Props = {
  userName: string;
  dateStr: string;
  unreadCount: number;
  latest: NoticeLite[];
  show: {
    notices: boolean; calendar: boolean; myStore: boolean; shift: boolean;
    task: boolean; dailyReport: boolean; myPeoplePower: boolean;
    // 追加の機能リンク（任意）
    apps?: boolean; store?: boolean; people?: boolean; recruiting?: boolean; peopleAnalytics?: boolean;
  };
  layout?: HomeWidget[]; // 立場ごとの並び（運営が設定・無ければ既定）
  daily?: { date: string; items: DailyItem[]; report: DailyReport; canWrite: boolean; isOff?: boolean; stores: { id: string; name: string }[]; defaultStoreId: string | null; numbers?: { sales: number | null; budgetRate: number | null; laborRate: number | null } | null } | null;
  tasks?: { open: number; overdue: number } | null;
  todayCard?: TodayCardT;
  dailyRate?: { rate: number | null; target: number; basis: "result" | "pure" } | null; // 本部・代表：今月の日報の提出率
  shiftHome?: { big: string; sub: string; asks: number } | null; // シフト小窓（次の出勤・締切・お願い件数）
  agenda?: {
    today: { title: string; time: string; color: string; status: string }[];
    next: { title: string; date: string; time: string; color: string; status: string } | null;
  } | null;
  showHqPeoplePower?: boolean; // 本部：会社/個人の人材力＋見え方の確認
  myDepts?: { id: string; name: string }[]; // 所属・責任者の部署（部署ページへの入口）
};

function hm(time: string): string {
  if (time === "終日") return "終日";
  try { return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(time)); }
  catch { return ""; }
}

function Tile({ href, Icon, title, big, sub }: {
  href?: string; Icon: (p: { className?: string }) => React.ReactElement; title: string; big: string; sub?: string;
}) {
  const inner = (<>
    <div className="flex items-center gap-1.5 text-ink"><Icon className="h-4 w-4" /><span className="text-sm font-medium">{title}</span></div>
    <p className="mt-1 text-xl font-black text-ink">{big}</p>
    {sub && <p className="text-xs text-ink-sub">{sub}</p>}
  </>);
  const cls = "block h-full rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-soft";
  return href ? <Link href={href} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

const DEFAULT_LAYOUT: HomeWidget[] = [
  { widget_key: "notices", size: "large", enabled: true },
  { widget_key: "calendar", size: "small", enabled: true },
  { widget_key: "myStore", size: "small", enabled: true },
  { widget_key: "shift", size: "small", enabled: true },
  { widget_key: "task", size: "small", enabled: true },
  { widget_key: "dailyReport", size: "large", enabled: true },
  { widget_key: "myPeoplePower", size: "large", enabled: true },
];

export default function HomeView({ userName, dateStr, unreadCount, latest, show, layout, daily, tasks, agenda, shiftHome, showHqPeoplePower, myDepts, todayCard = null, dailyRate = null }: Props) {
  // 立場の並び順で、使える＆ONの部品だけを集める。tile＝小窓 / block＝横いっぱい。
  const TILE = new Set(["calendar", "myStore", "shift", "task", "apps", "store", "people", "recruiting", "peopleAnalytics"]);
  const visible = (layout && layout.length > 0 ? layout : DEFAULT_LAYOUT)
    .filter((w) => w.enabled && show[w.widget_key as keyof typeof show]);

  function node(key: string): React.ReactNode {
    switch (key) {
      case "calendar":
        return agenda ? (
          <Link href="/calendar" className="block h-full rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-soft">
            <div className="flex items-center gap-1.5 text-ink"><IconCalendar className="h-4 w-4" /><span className="text-sm font-medium">カレンダー</span></div>
            {agenda.today.length > 0 ? (<>
              <p className="mt-1 text-xl font-black text-ink">今日 {agenda.today.length}件</p>
              <p className="truncate text-xs text-ink-sub"><span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: agenda.today[0].color }} />{hm(agenda.today[0].time)} {agenda.today[0].title}</p>
            </>) : agenda.next ? (<>
              <p className="mt-1 text-sm font-black text-ink">今日はなし</p>
              <p className="truncate text-xs text-ink-sub">次：{Number(agenda.next.date.slice(5, 7))}/{Number(agenda.next.date.slice(8, 10))} {agenda.next.title}</p>
            </>) : (<><p className="mt-1 text-sm font-black text-ink">予定なし</p><p className="text-xs text-ink-sub">&nbsp;</p></>)}
          </Link>
        ) : <Tile href="/calendar" Icon={IconCalendar} title="カレンダー" big="—" sub="" />;
      case "myStore": return <Tile Icon={IconStore} title="担当店舗" big="—" sub="準備中" />;
      case "apps": return <Tile href="/apps" Icon={IconTask} title="機能一覧" big="開く" sub="使える機能" />;
      case "store": return <Tile href="/store" Icon={IconStore} title="店舗ページ" big="開く" sub="" />;
      case "people": return <Tile href="/people" Icon={IconUser} title="人材" big="開く" sub="" />;
      case "recruiting": return <Tile href="/recruiting" Icon={IconUser} title="採用" big="開く" sub="" />;
      case "peopleAnalytics": return <Tile href="/people/analytics" Icon={IconChart} title="人材分析" big="開く" sub="" />;
      case "shift":
        if (!shiftHome) return <Tile Icon={IconClock} title="シフト" big="—" sub="準備中" />;
        return (
          <Link href="/shift" className="block h-full rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-soft">
            <div className="flex items-center justify-between text-ink">
              <span className="flex items-center gap-1.5"><IconClock className="h-4 w-4" /><span className="text-sm font-medium">シフト</span></span>
              {shiftHome.asks > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-bold text-white">お願い{shiftHome.asks}</span>}
            </div>
            <p className="mt-1 text-xl font-black text-ink">{shiftHome.big}</p>
            <p className="text-xs text-ink-sub">{shiftHome.sub}</p>
          </Link>
        );
      case "task":
        return tasks ? (
          <Link href="/tasks" className="block h-full rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-soft">
            <div className="flex items-center gap-1.5 text-ink"><IconTask className="h-4 w-4" /><span className="text-sm font-medium">タスク</span></div>
            <p className="mt-1 text-xl font-black text-ink">{tasks.open}件</p>
            <p className={`text-xs ${tasks.overdue > 0 ? "font-bold text-danger" : "text-ink-sub"}`}>{tasks.overdue > 0 ? `期限切れ ${tasks.overdue}` : "期限切れなし"}</p>
          </Link>
        ) : <Tile href="/tasks" Icon={IconTask} title="タスク" big="—" sub="" />;
      case "notices":
        return (
          <section className="rounded-3xl border border-line bg-surface p-4 ">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-surface-soft text-ink"><IconBell className="h-5 w-5" /></span>
              <h2 className="text-base font-bold text-ink">お知らせ</h2>
              {unreadCount > 0 && <span className="ml-auto rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-white">未確認 {unreadCount}</span>}
            </div>
            <ul className="mt-3 space-y-2">
              {latest.length === 0 && <li className="rounded-xl border border-line bg-surface-soft px-3 py-3 text-sm text-ink-sub">新しいお知らせはありません</li>}
              {latest.map((n) => (
                <li key={n.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface-soft px-3 py-3">
                  {n.is_important && <span className="shrink-0 rounded-md bg-danger px-1.5 py-0.5 text-xs font-bold text-white">重要</span>}
                  <span className="truncate text-sm font-medium text-ink">{n.title}</span>
                </li>
              ))}
            </ul>
            <Link href="/notices" className="mt-3 flex min-h-[44px] items-center justify-center rounded-xl border border-line bg-surface-soft text-sm font-bold text-ink transition hover:bg-[#F7E3CC]">お知らせをすべて見る</Link>
          </section>
        );
      case "dailyReport":
        return daily ? (
          <section className="rounded-2xl border border-line bg-surface p-4 ">
            <div className="mb-2 flex items-center gap-2"><IconReport className="h-5 w-5 text-ink" /><h2 className="text-base font-bold text-ink">今日の日報</h2><span className="ml-auto text-[11px] text-ink-sub">締切 25時</span></div>
            {!(daily.report && daily.report.status === "submitted") && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-soft px-3 py-2">
                <span className="text-sm text-ink-sub">{daily.isOff ? "今日は休みに登録しています" : "休みの日は押してください"}</span>
                <DayOffButton date={daily.date} isOff={!!daily.isOff} isToday />
              </div>
            )}
            <DailyReportForm compact date={daily.date} items={daily.items} report={daily.report} canWrite={daily.canWrite} stores={daily.stores} defaultStoreId={daily.defaultStoreId} numbers={daily.numbers} />
          </section>
        ) : null;
      case "myPeoplePower":
        return (
          <section className="rounded-2xl border border-line bg-surface p-4 ">
            <div className="flex items-center gap-2"><IconTarget className="h-5 w-5 text-ink" /><h2 className="text-base font-bold text-ink">わたしの人材力</h2></div>
            <p className="mt-2 text-sm text-ink-sub">ランクやクエストの達成がここに出ます（準備中）。</p>
          </section>
        );
      default: return null;
    }
  }

  // 並び順に沿って、小窓はグリッドにまとめ、大きい部品は横いっぱいで描く
  const blocks: React.ReactNode[] = [];
  let tileRun: { key: string; size: string }[] = [];
  const flush = () => {
    if (tileRun.length === 0) return;
    blocks.push(
      <section key={`tiles-${blocks.length}`} className="grid grid-cols-2 gap-3">
        {tileRun.map((t) => <div key={t.key} className={t.size !== "small" ? "col-span-2" : ""}>{node(t.key)}</div>)}
      </section>
    );
    tileRun = [];
  };
  for (const w of visible) {
    if (TILE.has(w.widget_key)) tileRun.push({ key: w.widget_key, size: w.size });
    else { flush(); blocks.push(<div key={w.widget_key}>{node(w.widget_key)}</div>); }
  }
  flush();

  return (
    <div className="space-y-5">
      {/* あいさつ：写真の上にじかに置かず、カードの上に */}
      <section className="rounded-2xl border border-line bg-surface px-4 py-3">
        <p className="text-sm text-ink-sub">{dateStr}</p>
        <h1 className="m-0 mt-0.5 font-serif text-2xl font-semibold text-ink">おかえりなさい、{userName}さん</h1>
      </section>
      {/* 今日カード（立場ごと・いつもいちばん上。本部・代表は下の人材力のカード） */}
      <TodayCard card={todayCard} />
      {dailyRate && <DailyRateCard rate={dailyRate} />}
      {showHqPeoplePower && <HqPeoplePower />}
      {myDepts && myDepts.length > 0 && (
        <section className="flex flex-wrap gap-2">
          {myDepts.map((d) => (
            <Link key={d.id} href={`/dept/${d.id}`} className="flex min-h-[44px] items-center gap-1.5 rounded-2xl border border-line bg-surface px-3.5 text-sm font-bold text-ink transition hover:bg-surface-soft">
              <IconUser className="h-4 w-4 text-ink" />部署：{d.name} ›
            </Link>
          ))}
        </section>
      )}
      {blocks}
      <p className="rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink-sub">
        ホームに出す部品・大きさ・並びは、DO&rsquo;reS の運営が立場ごとに決めます。ほかの機能は下の「機能」から。
      </p>
    </div>
  );
}
