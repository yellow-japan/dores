import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import {
  getDailySettings, getDailyItems, getReportForDate, isDailyWriter, isDayOff, jstToday, addDays, canReadReports, pickableStores, getMyStoreId,
} from "@/lib/daily-report";
import DailyReportForm from "@/components/daily/DailyReportForm";
import { loadForecast, loadPlQuick, monthStart } from "@/lib/store-page";
import DayOffButton from "@/components/daily/DayOffButton";

function fmt(date: string): string {
  return new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(date + "T00:00:00+09:00"));
}

// STEP2：書く画面（日付を選んで書く・休みの登録・下書きの自動保存）
export default async function ReportPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);

  const [states, settings] = await Promise.all([featureStates(supabase), getDailySettings(supabase)]);
  // 日報を開いたら、日報コメントの通知は確認済みに（受け箱・バッジを減らす）
  await supabase.rpc("mark_notifications_read_type", { p_type: "report_comment" });
  if (!widgetAvailable(states, "dailyReport")) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">日報</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社では日報はまだ使えません。</p>
      </div>
    );
  }

  const [writer, canRead] = await Promise.all([
    me ? isDailyWriter(supabase, me.id) : Promise.resolve(false),
    me ? canReadReports(supabase, me.id) : Promise.resolve(false),
  ]);
  if (!me || (!writer && !canRead)) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">日報</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">日報を書けるのは社員です。</p>
      </div>
    );
  }
  // 社員でない管理者（店長/エリア長/本部）は「Other Member」へ
  if (!writer && canRead) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">日報</h1>
        <Link href="/report/read" className="flex items-center justify-between rounded-2xl border border-white/15 bg-black/85 px-4 py-3 backdrop-blur-md hover:bg-black/90">
          <span className="font-bold text-white">Other Member を読む</span><span className="text-white/55">›</span>
        </Link>
      </div>
    );
  }

  const today = jstToday();
  const backfill = settings?.backfill_days ?? 7;
  const floor = (() => {
    const w = addDays(today, -backfill);
    return settings?.started_on && settings.started_on > w ? settings.started_on : w;
  })();
  // 選んだ日（既定=今日）。窓の外ならクランプ。
  let date = sp.d ?? today;
  if (date > today) date = today;
  if (date < floor) date = floor;

  const [report, off, items, stores, myStore] = await Promise.all([
    getReportForDate(supabase, me.id, date),
    isDayOff(supabase, me.id, date),
    getDailyItems(supabase),
    pickableStores(supabase),
    getMyStoreId(supabase, me.id),
  ]);

  // マスター・店長の段：主所属の店の数字を自動表示（手入力しない）
  let numbers: { sales: number | null; budgetRate: number | null; laborRate: number | null } | null = null;
  if (items.some((i) => i.item_key === "numbers_review") && myStore) {
    const ms = monthStart(jstToday());
    const [fc, pl] = await Promise.all([loadForecast(supabase, myStore, ms), loadPlQuick(supabase, myStore, ms)]);
    numbers = { sales: fc.actualToDate, budgetRate: fc.dailyBudgetRate, laborRate: pl?.laborRate ?? null };
  }

  const canPrev = date > floor;
  const canNext = date < today;
  const canWrite = !off; // 窓内はページで保証済み。休みの日は書けない。
  const reason = off ? "この日は休みに登録されています。「休みを取り消す」と書けます。" : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="dores-title text-xl font-black text-white">日報</h1>
        <p className="mt-1 text-sm text-white/70">日付を選んで書けます（{backfill}日前まで）。休みの日は登録できます。</p>
      </div>

      {canRead && (
        <Link href="/report/read" className="flex items-center justify-between rounded-xl border border-white/12 bg-white/5 px-4 py-2.5 text-sm hover:bg-white/10">
          <span className="font-bold text-white">Other Member を読む</span><span className="text-white/55">›</span>
        </Link>
      )}

      {/* 日付の切り替え */}
      <div className="flex items-center justify-between rounded-2xl border border-white/12 bg-black/85 px-3 py-2.5 backdrop-blur-md">
        {canPrev ? (
          <Link href={`/report?d=${addDays(date, -1)}`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">‹ 前の日</Link>
        ) : <span className="px-3 py-1.5 text-sm text-white/30">‹ 前の日</span>}
        <div className="text-center">
          <span className="text-sm font-bold text-white">{fmt(date)}</span>
          {date === today && <span className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/70">今日</span>}
          {date < today && <span className="ml-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] text-amber-200">後から</span>}
        </div>
        {canNext ? (
          <Link href={`/report?d=${addDays(date, 1)}`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">次の日 ›</Link>
        ) : <span className="px-3 py-1.5 text-sm text-white/30">次の日 ›</span>}
      </div>

      {/* 休みの登録（提出していない日だけ） */}
      {!(report && report.status === "submitted") && (
        <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
          <span className="text-sm text-white/70">この日は休みでしたか？</span>
          <DayOffButton date={date} isOff={off} />
        </div>
      )}

      {/* 書くフォーム */}
      <section className="rounded-2xl border border-white/12 bg-black/85 p-4 backdrop-blur-md">
        <DailyReportForm date={date} items={items} report={report} canWrite={canWrite} editableReason={reason} stores={stores} defaultStoreId={myStore} numbers={numbers} />
      </section>
    </div>
  );
}
