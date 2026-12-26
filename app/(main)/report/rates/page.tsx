import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import {
  canReadReports, reportStoreScope, getDailySettings, periodOptions, ratesScope, notSubmitted, jstToday, addDays,
} from "@/lib/daily-report";
import RatesControls from "@/components/daily/RatesControls";

function pct(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 100) : null;
}
function Bar({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 shrink-0 text-[11px] text-ink-sub">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-soft">
        <div className={`h-full ${color}`} style={{ width: `${value ?? 0}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right text-xs font-bold text-ink">{value == null ? "—" : value + "%"}</span>
    </div>
  );
}

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ period?: string; store?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "dailyReport")) {
    return <div className="space-y-4"><h1 className="dores-title-cream text-xl font-black text-ink">提出率</h1><p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">この会社では日報はまだ使えません。</p></div>;
  }
  const canRead = me ? await canReadReports(supabase, me.id) : false;
  if (!canRead) {
    return <div className="space-y-4"><h1 className="dores-title-cream text-xl font-black text-ink">提出率</h1><p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">提出率(全体)を見られるのは店長・エリア長・本部です。</p></div>;
  }

  const settings = await getDailySettings(supabase);
  const periods = periodOptions(settings);
  const active = periods.find((p) => p.key === sp.period) ?? periods[0];
  const store = sp.store ?? "";
  const today = jstToday();
  const yday = addDays(today, -1);

  const [scope, rows, missToday, missYday] = await Promise.all([
    reportStoreScope(supabase, me!.id),
    ratesScope(supabase, active.from, active.to, store || undefined),
    notSubmitted(supabase, today, store || undefined),
    notSubmitted(supabase, yday, store || undefined),
  ]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="dores-title-cream text-xl font-black text-ink">提出率</h1>
        <p className="mt-1 text-sm text-ink-sub">純提出（締切までに出せたか）と結果の提出（最終的に出せたか）。</p>
      </div>

      <RatesControls periods={periods} activePeriod={active.key} stores={scope.stores} activeStore={store} allLabel={scope.allLabel} single={scope.single} />

      {/* まだ出ていない */}
      <section className="grid grid-cols-2 gap-3">
        {[{ t: "今日 まだ", list: missToday }, { t: "昨日 まだ", list: missYday }].map((m) => (
          <div key={m.t} className="rounded-2xl border border-line bg-surface p-3 ">
            <p className="text-xs text-ink-sub">{m.t}</p>
            <p className="text-2xl font-black text-ink">{m.list.length}<span className="text-sm font-normal text-ink-sub">人</span></p>
            {m.list.length > 0 && <p className="mt-0.5 truncate text-[11px] text-ink-sub">{m.list.slice(0, 4).map((x) => x.display_name).join("・")}{m.list.length > 4 ? "…" : ""}</p>}
          </div>
        ))}
      </section>

      {/* 人ごとの提出率 */}
      <section className="space-y-2">
        <p className="text-xs text-ink-sub">{active.from} 〜 {active.to}</p>
        {rows.length === 0 ? (
          <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">対象の社員がいません。</p>
        ) : rows.map((r) => (
          <div key={r.person_id} className="rounded-xl border border-line bg-surface-soft p-3">
            <div className="mb-1 flex items-center gap-2">
              <Link href={`/people/person/${r.person_id}`} className="font-bold text-ink hover:underline">{r.display_name}</Link>
              <span className="text-[11px] text-ink-sub">{r.store_name ?? ""}</span>
              <span className="ml-auto text-[11px] text-ink-sub">書くべき {r.should_days}日</span>
            </div>
            <div className="space-y-1">
              <Bar label="純" value={pct(r.pure_days, r.should_days)} color="bg-accent" />
              <Bar label="結果" value={pct(r.result_days, r.should_days)} color="bg-[#E6EDDC]" />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
