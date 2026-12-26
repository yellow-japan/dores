"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  IconBell, IconReport, IconTask, IconCalendar, IconClock, IconStore,
  IconPeople, IconStar, IconChat, IconRecruit, IconChart, IconYen,
  IconTarget, IconBook, IconSearch, IconGrid,
} from "@/components/icons";

export type AppItem = {
  key: string;
  name: string;
  description: string | null;
  category: string | null;
  state: "available" | "preparing";
  href: string | null;
};

const ICON: Record<string, (p: { className?: string }) => React.ReactElement> = {
  notices: IconBell, daily_report: IconReport, tasks: IconTask, calendar: IconCalendar,
  shifts: IconClock, timecard: IconClock, store_page: IconStore, people: IconPeople,
  skill_radar: IconTarget, interview_sheet: IconChat, quests: IconStar, recruiting: IconRecruit,
  sales: IconChart, pl: IconYen, labor: IconYen, kpi: IconTarget, recipe: IconBook,
};
const iconOf = (k: string) => ICON[k] ?? IconGrid;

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
          (it) => it.name.toLowerCase().includes(k) || (it.description ?? "").toLowerCase().includes(k),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [q, groups]);

  const total = groups.reduce((n, g) => n + g.items.length, 0);

  function open(it: AppItem) {
    // 使える＆行き先があるときだけ開く。準備中や行き先なしは何もしない（行き先の入れ忘れはテストで防ぐ）。
    if (it.state === "available" && it.href) router.push(it.href);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="dores-title text-xl font-black text-white">機能</h1>
        <p className="mt-1 text-sm text-white/70">ここから機能に移れます。{catLabel}</p>
      </div>

      {/* 機能をさがす */}
      <label className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/85 px-3 py-2.5 backdrop-blur-md">
        <IconSearch className="h-5 w-5 text-white/50" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="機能をさがす"
          className="w-full bg-transparent text-sm text-white placeholder-white/40 outline-none"
        />
      </label>

      {total === 0 && (
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">
          今つかえる機能はまだありません。
        </p>
      )}

      {filtered.map((g) => (
        <section key={g.code}>
          <h2 className="dores-label mb-2 text-sm font-bold text-white/90">{g.label}</h2>
          <div className="grid grid-cols-4 gap-3">
            {g.items.map((it) => {
              const Icon = iconOf(it.key);
              const preparing = it.state === "preparing";
              return (
                <button
                  key={it.key}
                  type="button"
                  onClick={() => open(it)}
                  disabled={preparing}
                  className={[
                    "relative flex min-h-[44px] flex-col items-center gap-1.5 rounded-2xl border border-white/15 bg-white/10 px-1 py-3 text-center backdrop-blur-md transition",
                    preparing ? "opacity-45" : "hover:bg-white/20",
                  ].join(" ")}
                >
                  {preparing && (
                    <span className="absolute right-1 top-1 rounded-full bg-black/50 px-1.5 py-0.5 text-[8px] text-white/70">
                      準備中
                    </span>
                  )}
                  <span className="grid h-11 w-11 place-items-center rounded-xl border border-white/15 bg-white/10 text-white">
                    <Icon className="h-6 w-6" />
                  </span>
                  <span className="text-xs font-medium text-white/90">{it.name}</span>
                  {preparing && <span className="text-[9px] text-white/60">まもなく使えます</span>}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <p className="text-xs text-white/55">
        並ぶ機能は、DO&rsquo;reS の「開発と反映」で会社ごとに選んだものです。「出さない」は表示されず、「準備中」は薄く出ます。見られる機能は人の権限でも変わります。
      </p>
    </div>
  );
}
