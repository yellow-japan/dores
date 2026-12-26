"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  IconBell, IconReport, IconTask, IconCalendar, IconClock, IconStore,
  IconPeople, IconStar, IconChat, IconRecruit, IconChart, IconYen,
  IconTarget, IconSearch, IconGrid, IconBuildings, IconDoor,
  IconPhone, IconCoins, IconCalc, IconClipboard, IconSparkle, IconFlag, IconTrend, IconBars,
  IconCalGrid, IconIdCard, IconListCheck, IconStamp, IconUpload, IconPie, IconBookOpen,
} from "@/components/icons";
import { Page, PageHeader, Card, Heading, List, ListRow, EmptyState, Badge, fieldCls } from "@/components/ui/cream";

export type AppItem = {
  key: string;
  name: string;
  description: string | null;
  category: string | null;
  state: "available" | "preparing";
  href: string | null;
};

// 機能ごとにちがうアイコン（同じ四角がならばないように）
const ICON: Record<string, (p: { className?: string }) => React.ReactElement> = {
  notices: IconBell, daily_report: IconReport, tasks: IconTask, calendar: IconCalendar, notifications: IconPhone,
  shifts: IconClock, timecard: IconStamp, store_page: IconStore, people: IconPeople, dept_page: IconBuildings,
  skill_radar: IconTarget, interview_sheet: IconChat, quests: IconStar, recruiting: IconRecruit, recruit_type_check: IconSparkle,
  sales: IconChart, sales_overview: IconChart, sales_import: IconUpload, pl: IconYen, store_pl: IconPie, labor: IconCalc, labor_sim: IconCalc,
  kpi: IconTarget, recipe: IconBookOpen, library: IconBookOpen, budget_admin: IconCoins, store_budget: IconCoins, store_target: IconFlag,
  store_forecast: IconTrend, store_sales_daily: IconBars, store_sales_calendar: IconCalGrid, store_staff_list: IconIdCard,
  store_people_power: IconStar, store_today_tasks: IconListCheck, store_turnover: IconDoor, meeting_notes: IconClipboard,
  people_analytics: IconChart,
};
const iconOf = (k: string) => ICON[k] ?? IconGrid;
// 名前は1行に収める（長い名前は画面で短くする。features の名前そのものは変えない）
const SHORT: Record<string, string> = {
  budget_admin: "予算管理", labor_sim: "人時売上シミュ", meeting_notes: "ミーティング", store_budget: "予算と日割り",
  store_forecast: "着地見込み", store_pl: "損益（PL）", store_staff_list: "所属一覧", store_target: "目標と日割り",
  store_today_tasks: "今日のタスク",
};
const shortName = (it: { key: string; name: string }) => SHORT[it.key] ?? it.name;
// 「毎日つかう」のうち、上に大きく出す4つ（この順）
const TOP4 = ["daily_report", "tasks", "calendar", "notices"];

export default function AppsLaunchpad({
  groups,
  catLabel,
}: {
  groups: { code: string; label: string; items: AppItem[] }[];
  catLabel: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (it) => it.name.toLowerCase().includes(k) || shortName(it).toLowerCase().includes(k) || (it.description ?? "").toLowerCase().includes(k),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [q, groups]);

  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const top = TOP4.map((k) => groups.flatMap((g) => g.items).find((it) => it.key === k)).filter((x): x is AppItem => !!x);
  const showTop = !q.trim() && top.length > 0;

  function open(it: AppItem) {
    // 使える＆行き先があるときだけ開く。準備中や行き先なしは何もしない（行き先の入れ忘れはテストで防ぐ）。
    if (it.state === "available" && it.href) router.push(it.href);
  }

  return (
    <Page>
      <PageHeader title="機能" sub={`ここから機能に移れます。${catLabel}`} />

      {/* よく使う4つ（大きいアイコン） */}
      {showTop && (
        <Card className="grid grid-cols-4 gap-2 p-3" pad={false}>
          {top.map((it) => {
            const Icon = iconOf(it.key);
            const preparing = it.state === "preparing";
            return (
              <button key={it.key} type="button" onClick={() => open(it)} disabled={preparing}
                className={`flex min-h-11 flex-col items-center gap-1 rounded-xl px-1 py-2 text-center ${preparing ? "opacity-60" : "hover:bg-surface-soft"}`}>
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-surface-soft text-accent-strong"><Icon className="h-6 w-6" /></span>
                <span className="w-full truncate text-xs font-bold text-ink">{shortName(it)}</span>
              </button>
            );
          })}
        </Card>
      )}

      {/* 機能をさがす */}
      <label className="relative block">
        <span className="sr-only">機能をさがす</span>
        <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-sub" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="機能をさがす" className={`${fieldCls} pl-10`} />
      </label>

      {total === 0 && <EmptyState text="今つかえる機能はまだありません。" />}
      {total > 0 && filtered.length === 0 && <EmptyState text="当てはまる機能がありません。" />}

      {filtered.map((g) => (
        <Card key={g.code} className="flex flex-col gap-2">
          <Heading>{g.label}</Heading>
          <List>
            {g.items.map((it) => {
              const Icon = iconOf(it.key);
              const preparing = it.state === "preparing";
              return (
                <ListRow
                  key={it.key}
                  icon={<Icon className="h-5 w-5" />}
                  title={shortName(it)}
                  sub={preparing ? "まもなく使えます" : (it.description ?? undefined)}
                  onClick={preparing ? undefined : () => open(it)}
                  disabled={preparing}
                  right={preparing ? <Badge>準備中</Badge> : undefined}
                />
              );
            })}
          </List>
        </Card>
      ))}

      <p className="m-0 rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink-sub">
        並ぶ機能は、会社ごとに選んだものです。「準備中」はまだ押せません。見られる機能は、その人の立場でも変わります。
      </p>
    </Page>
  );
}
