import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import {
  canReadReports, reportStoreScope, getDailySettings, periodOptions, ratesScope, jstToday, addDays,
  rateSummary, storeRates, missingFollow, ratePct,
} from "@/lib/daily-report";
import RatesControls from "@/components/daily/RatesControls";
import RateOverview from "@/components/daily/RateOverview";
import FollowList from "@/components/daily/FollowList";
import { PageHeader, Card, chipCls } from "@/components/ui/cream";

function Bar({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 shrink-0 text-xs text-ink-sub">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-soft">
        <div className={`h-full ${color}`} style={{ width: `${value ?? 0}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-xs font-bold tabular-nums text-ink">{value == null ? "—" : value + "%"}</span>
    </div>
  );
}

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ period?: string; store?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "dailyReport")) {
    return <div className="flex flex-col gap-4"><PageHeader title="提出率" /><Card>この会社では日報はまだ使えません。</Card></div>;
  }
  const canRead = me ? await canReadReports(supabase, me.id) : false;
  if (!canRead) {
    return <div className="flex flex-col gap-4"><PageHeader title="提出率" /><Card>提出率(全体)を見られるのは店長・エリア長・本部です。</Card></div>;
  }

  const settings = await getDailySettings(supabase);
  const periods = periodOptions(settings);
  const active = periods.find((p) => p.key === sp.period) ?? periods[0];
  const store = sp.store ?? "";
  const today = jstToday();
  const yday = addDays(today, -1);

  const [scope, rows, summary, stores, missToday, missYday, { data: isMas }] = await Promise.all([
    reportStoreScope(supabase, me!.id),
    ratesScope(supabase, active.from, active.to, store || undefined),
    rateSummary(supabase, active.from, active.to),
    storeRates(supabase, active.from, active.to),
    missingFollow(supabase, today, store || undefined),
    missingFollow(supabase, yday, store || undefined),
    supabase.rpc("is_mas"),
  ]);
  const target = Number(summary?.target_rate ?? 95);
  const basis = summary?.target_basis ?? "result";
  const storeRate = (s: { pure_days: number; result_days: number; should_days: number }) => ratePct(basis === "pure" ? s.pure_days : s.result_days, s.should_days);
  const ranked = [...stores].sort((a, b) => (storeRate(a) ?? 101) - (storeRate(b) ?? 101));
  const qs = (st: string) => `/report/rates?${new URLSearchParams({ ...(active.key ? { period: active.key } : {}), ...(st ? { store: st } : {}) }).toString()}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="提出率" sub="純提出（締切までに出せたか）と結果の提出（最後に出せたか）。"
        right={isMas === true ? <Link href="/report/settings" className={chipCls(false)}>目標と集計の設定</Link> : undefined} />

      {summary && <RateOverview s={summary} title={`${isMas === true ? "全社" : "見ている範囲"}の${active.label}`} />}

      <Card className="flex flex-col gap-3">
        <RatesControls periods={periods} activePeriod={active.key} stores={scope.stores} activeStore={store} allLabel={scope.allLabel} single={scope.single} />
      </Card>

      <FollowList days={[{ date: today, label: "今日", rows: missToday }, { date: yday, label: "昨日", rows: missYday }]} />

      {/* 店ごと（低い順・目標より下は赤） */}
      {!store && ranked.length > 1 && (
        <Card className="flex flex-col gap-2">
          <h2 className="m-0 font-serif text-lg font-semibold text-ink">店ごと（低い順）</h2>
          <p className="m-0 text-xs text-ink-sub">{basis === "pure" ? "純提出" : "結果の提出"}の率。目標 {target}% より下は赤。押すとその店の人ごとへ。</p>
          <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0">
            {ranked.map((s) => {
              const v = storeRate(s);
              const low = v != null && v < target;
              return (
                <li key={s.store_id}>
                  <Link href={qs(s.store_id)} className="flex min-h-12 items-center gap-3 px-3 py-2 hover:bg-surface-soft">
                    <span className="min-w-0 flex-1 truncate font-bold text-ink">{s.store_name}<span className="ml-2 text-xs font-normal text-ink-sub">{s.people}人</span></span>
                    <span className={`tabular-nums font-bold ${v == null ? "text-ink-sub" : low ? "text-danger" : "text-[#4E6B2E]"}`}>{v == null ? "—" : `${v.toFixed(1)}%`}</span>
                    <span aria-hidden className="text-ink-sub">›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* 人ごとの提出率 */}
      <Card className="flex flex-col gap-2">
        <h2 className="m-0 font-serif text-lg font-semibold text-ink">人ごと</h2>
        <p className="m-0 text-xs text-ink-sub">{active.from} 〜 {active.to}</p>
        {rows.length === 0 ? (
          <p className="m-0 text-sm text-ink-sub">対象の社員がいません。</p>
        ) : rows.map((r) => (
          <div key={r.person_id} className="rounded-xl border border-line bg-surface-soft p-3">
            <div className="mb-1 flex items-center gap-2">
              <Link href={`/people/person/${r.person_id}`} className="font-bold text-ink hover:underline">{r.display_name}</Link>
              <span className="text-xs text-ink-sub">{r.store_name ?? ""}</span>
              <span className="ml-auto text-xs text-ink-sub">書くべき {r.should_days}日</span>
            </div>
            <div className="space-y-1">
              <Bar label="純" value={ratePct(r.pure_days, r.should_days)} color="bg-accent" />
              <Bar label="結果" value={ratePct(r.result_days, r.should_days)} color="bg-[#4E6B2E]" />
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}
