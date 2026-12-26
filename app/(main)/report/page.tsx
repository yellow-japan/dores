import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import {
  getDailySettings, getDailyItems, getReportForDate, isDailyWriter, isDayOff, jstToday, addDays, canReadReports, pickableStores, getMyStoreId, myWeeklyOff,
} from "@/lib/daily-report";
import WeeklyOffEditor from "@/components/daily/WeeklyOffEditor";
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
        <h1 className="dores-title-cream text-xl font-black text-ink">日報</h1>
        <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">この会社では日報はまだ使えません。</p>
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
        <h1 className="dores-title-cream text-xl font-black text-ink">日報</h1>
        <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">日報を書けるのは社員です。</p>
      </div>
    );
  }
  // 社員でない管理者（店長/エリア長/本部）は「みんなの日報」へ
  if (!writer && canRead) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title-cream text-xl font-black text-ink">日報</h1>
        <Link href="/report/read" className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 hover:bg-surface-soft">
          <span className="font-bold text-ink">みんなの日報を読む</span><span className="text-ink-sub">›</span>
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

  const [report, off, items, stores, myStore, weekly] = await Promise.all([
    getReportForDate(supabase, me.id, date),
    isDayOff(supabase, me.id, date),
    getDailyItems(supabase),
    pickableStores(supabase),
    getMyStoreId(supabase, me.id),
    myWeeklyOff(supabase, me.id),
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
  // 窓内はページで保証済み。休みに登録した日でも書ける（出したら「出した日」として数え、休みの登録は取り消す）。
  const canWrite = true;
  const reason = undefined;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="dores-title-cream text-xl font-black text-ink">日報</h1>
        <p className="mt-1 text-sm text-ink-sub">日付を選んで書けます（{backfill}日前まで）。休みの日は登録できます。</p>
      </div>

      {canRead && (
        <Link href="/report/read" className="flex items-center justify-between rounded-xl border border-line bg-surface-soft px-4 py-2.5 text-sm hover:bg-[#F7E3CC]">
          <span className="font-bold text-ink">みんなの日報を読む</span><span className="text-ink-sub">›</span>
        </Link>
      )}

      {/* 日付の切り替え */}
      <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-3 py-2.5 ">
        {canPrev ? (
          <Link href={`/report?d=${addDays(date, -1)}`} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-[#F7E3CC]">‹ 前の日</Link>
        ) : <span className="px-3 py-1.5 text-sm text-ink-sub">‹ 前の日</span>}
        <div className="text-center">
          <span className="text-sm font-bold text-ink">{fmt(date)}</span>
          {date === today && <span className="ml-1 rounded-full bg-surface-soft px-2 py-0.5 text-xs text-ink-sub">今日</span>}
          {date < today && <span className="ml-1 rounded-full bg-surface-soft px-2 py-0.5 text-xs text-accent-strong">後から</span>}
        </div>
        {canNext ? (
          <Link href={`/report?d=${addDays(date, 1)}`} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-[#F7E3CC]">次の日 ›</Link>
        ) : <span className="px-3 py-1.5 text-sm text-ink-sub">次の日 ›</span>}
      </div>

      {/* 休みの登録（提出していない日だけ） */}
      {!(report && report.status === "submitted") && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-soft px-3 py-2.5">
          <span className="text-sm text-ink-sub">{off ? "この日は休みに登録しています（書いて出すと、出した日として数えます）。" : date === today ? "今日は休みですか？" : "この日は休みでしたか？"}</span>
          <DayOffButton date={date} isOff={off} isToday={date === today} />
        </div>
      )}

      {/* 毎週の休み（くり返し） */}
      <details className="rounded-xl border border-line bg-surface-soft px-3 py-2.5">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-ink">毎週の休み{weekly.length > 0 ? `：${weekly.map((w) => "日月火水木金土"[w]).join("・")}曜日` : "（決まった曜日が休みの人）"}</summary>
        <div className="mt-2 flex flex-col gap-2">
          <p className="m-0 text-xs text-ink-sub">押した曜日は、毎週「書かなくてよい日」になります（今日から）。その日に書いて出せば、出した日として数えます。</p>
          <WeeklyOffEditor initial={weekly} />
        </div>
      </details>

      {/* 書くフォーム */}
      <section className="rounded-2xl border border-line bg-surface p-4 ">
        <DailyReportForm date={date} items={items} report={report} canWrite={canWrite} editableReason={reason} stores={stores} defaultStoreId={myStore} numbers={numbers} />
      </section>
    </div>
  );
}
