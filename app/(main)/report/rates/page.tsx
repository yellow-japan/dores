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
      <span className="w-10 shrink-0 text-[11px] text-white/50">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full ${color}`} style={{ width: `${value ?? 0}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right text-xs font-bold text-white">{value == null ? "—" : value + "%"}</span>
    </div>
  );
}

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ period?: string; store?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "dailyReport")) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">提出率</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社では日報はまだ使えません。</p></div>;
  }
  const canRead = me ? await canReadReports(supabase, me.id) : false;
  if (!canRead) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">提出率</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">提出率(全体)を見られるのは店長・エリア長・本部です。</p></div>;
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
        <h1 className="dores-title text-xl font-black text-white">提出率</h1>
        <p className="mt-1 text-sm text-white/70">純提出（締切までに出せたか）と結果の提出（最終的に出せたか）。</p>
      </div>

      <RatesControls periods={periods} activePeriod={active.key} stores={scope.stores} activeStore={store} allLabel={scope.allLabel} single={scope.single} />

      {/* まだ出ていない */}
      <section className="grid grid-cols-2 gap-3">
        {[{ t: "今日 まだ", list: missToday }, { t: "昨日 まだ", list: missYday }].map((m) => (
          <div key={m.t} className="rounded-2xl border border-white/12 bg-black/85 p-3 backdrop-blur-md">
            <p className="text-xs text-white/60">{m.t}</p>
            <p className="text-2xl font-black text-white">{m.list.length}<span className="text-sm font-normal text-white/50">人</span></p>
            {m.list.length > 0 && <p className="mt-0.5 truncate text-[11px] text-white/60">{m.list.slice(0, 4).map((x) => x.display_name).join("・")}{m.list.length > 4 ? "…" : ""}</p>}
          </div>
        ))}
      </section>

      {/* 人ごとの提出率 */}
      <section className="space-y-2">
        <p className="text-xs text-white/50">{active.from} 〜 {active.to}</p>
        {rows.length === 0 ? (
          <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">対象の社員がいません。</p>
        ) : rows.map((r) => (
          <div key={r.person_id} className="rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="mb-1 flex items-center gap-2">
              <Link href={`/people/person/${r.person_id}`} className="font-bold text-white hover:underline">{r.display_name}</Link>
              <span className="text-[11px] text-white/60">{r.store_name ?? ""}</span>
              <span className="ml-auto text-[11px] text-white/60">書くべき {r.should_days}日</span>
            </div>
            <div className="space-y-1">
              <Bar label="純" value={pct(r.pure_days, r.should_days)} color="bg-amber-400" />
              <Bar label="結果" value={pct(r.result_days, r.should_days)} color="bg-emerald-400/80" />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
