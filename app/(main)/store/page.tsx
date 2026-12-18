import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { featureStates, featureCatalog, stateOf, componentAvailable } from "@/lib/widgets";
import {
  getViewableStores, getAreas, getPrimaryStoreId, loadForecast, loadToday, loadWeek, loadMonthSummary, loadPlQuick,
  loadYLeagueCard, loadStaffList, loadPeopleSummary, loadMeetings, jstDate, monthStart, monthEnd, shiftMonth,
} from "@/lib/store-page";
import StorePageView from "@/components/store/StorePageView";
import StoreOverview from "@/components/store/StoreOverview";
import { loadSalesOverview } from "@/lib/sales-overview";

export const dynamic = "force-dynamic";

export default async function StorePage({ searchParams }: { searchParams: Promise<{ s?: string; tab?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const me = await getMe(supabase);
  const states = await featureStates(supabase);

  const storeAvailable = stateOf(states, "store_page") === "available";
  const catalog = await featureCatalog(supabase);
  const isMas = await getIsMas(supabase);
  const stores = await getViewableStores(supabase);
  // 準備中でも「数字が見える人（本部・SV・店長）」はプレビューで入れる。見られる店が無い人は準備中のまま。
  if (!storeAvailable && stores.length === 0) {
    return <div className="mx-auto max-w-md p-6 text-white/80">店舗ページはまだ準備中です。</div>;
  }
  if (stores.length === 0) {
    return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  }
  const preview = !storeAvailable; // プレビュー中（数字が見える人だけここに来られる）。全部品を出す。
  const avail = (key: string) => componentAvailable(states, catalog, key) || preview;

  // 全店一覧を出す人：本部（常に）／スーパーバイザー・マネージャー（担当2店以上）。店長・社員・アルバイトは自分の店へ直接。
  const { data: level } = await supabase.rpc("my_access_level"); // 1..6（5=SV/MGR, 6=本部）
  const overviewEligible = isMas || Number(level) === 5;
  const showOverview = !sp.s && overviewEligible && (isMas || stores.length >= 2);
  if (showOverview) {
    const yday = jstDate(-1);
    const todayJst = jstDate();
    const [{ rows, thresholds }, { data: mstatus }] = await Promise.all([
      loadSalesOverview(supabase, yday),
      supabase.rpc("store_meeting_status", { p_date: todayJst }),
    ]);
    const meetingStatus: Record<string, { pre: boolean; post: boolean; month: boolean }> = {};
    for (const m of (mstatus ?? []) as { store_id: string; pre_done: boolean; post_done: boolean; month_store_done: boolean }[]) {
      meetingStatus[m.store_id] = { pre: m.pre_done, post: m.post_done, month: m.month_store_done };
    }
    return (
      <div className="mx-auto w-full max-w-4xl">
        <StoreOverview rows={rows} thresholds={thresholds} date={yday} isMas={isMas} meetingStatus={meetingStatus} />
      </div>
    );
  }

  // 既定の店：指定があればそれ、無ければ 個人＝担当店舗 / 本部＝一覧の先頭
  const primaryStoreId = me ? await getPrimaryStoreId(supabase, me.id) : null;
  const selected = stores.find((s) => s.id === sp.s)
    ?? stores.find((s) => s.id === primaryStoreId)
    ?? stores[0];
  const storeId = selected.id;
  // 本部はエリアで店を選ぶ（店舗一覧）。個人は担当店舗。
  const areas = isMas ? await getAreas(supabase) : [];

  // この人がこの店の売上・KPIを見てよいか（アルバイトは不可）
  const { data: canSee } = await supabase.rpc("can_see_sales", { p_store_id: storeId });
  const isStaffView = canSee === true;

  // 入力できるか
  const [{ data: canBudget }, { data: canTarget }, { data: canRetire }] = await Promise.all([
    supabase.rpc("can_edit_budget", { p_store_id: storeId }),
    supabase.rpc("can_edit_target", { p_store_id: storeId }),
    supabase.rpc("can_manage_store_staff", { p_store_id: storeId }), // アルバイトを退職にできる立場（店長以上）
  ]);

  // 部品の出し分け
  const show = {
    forecast: avail("store_forecast"),
    salesDaily: avail("store_sales_daily"),
    todayTasks: avail("store_today_tasks"),
    dailyReport: avail("store_daily_report"),
    salesWeek: avail("store_sales_week"),
    weekKpi: avail("store_week_kpi"),
    budget: avail("store_budget"),
    target: avail("store_target"),
    salesCalendar: avail("store_sales_calendar"),
    pl: avail("store_pl"),
    yleague: avail("store_yleague"),
    staffList: avail("store_staff_list"),
    peoplePower: avail("store_people_power"),
    turnover: avail("store_turnover"),
    laborSim: avail("labor_sim"),
    meeting: avail("meeting_notes"),
    tasksFeature: stateOf(states, "tasks") === "available",
    calendarFeature: stateOf(states, "calendar") === "available",
    budgetAdmin: stateOf(states, "budget_admin") === "available",
  };

  // アルバイト（売上を見られない人）向けの画面：決まったことだけ
  if (!isStaffView) {
    let decisions: { note_id: string; type_name: string; held_at: string; decisions: string | null }[] = [];
    if (show.meeting) {
      const { data } = await supabase.rpc("meeting_decisions", { p_store: storeId });
      decisions = (data ?? []) as typeof decisions;
    }
    return (
      <StorePageView
        storeName={selected.name} stores={[]} areas={[]} isMas={false} primaryStoreId={null} selectedId={storeId}
        isStaffView={false} tab="today" show={show} canBudget={false} canTarget={false}
        data={{ albyteDecisions: decisions }}
      />
    );
  }

  // 見る月（今月タブで切り替え）。m=YYYY-MM。無ければ今月。
  const curMs = monthStart(jstDate());
  const selMs = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? `${sp.m}-01` : curMs;

  // 社員以上：各タブのデータ（使える部品だけ読む）
  // forecast＝今月（上部バナー・今日/今週用）、monthForecast＝選んだ月（今月タブ用）
  const forecast = show.forecast || show.budget ? await loadForecast(supabase, storeId) : null;
  const [today, week, monthPl, yleague, staff, people, meetings] = await Promise.all([
    (show.salesDaily || show.todayTasks || show.dailyReport)
      ? loadToday(supabase, storeId, { tasks: show.todayTasks, report: show.dailyReport }) : Promise.resolve(null),
    (show.salesWeek || show.weekKpi) ? loadWeek(supabase, storeId, { tasks: show.weekKpi }) : Promise.resolve(null),
    show.pl ? loadPlQuick(supabase, storeId, selMs) : Promise.resolve(null),
    show.yleague ? loadYLeagueCard(supabase, storeId, selMs) : Promise.resolve(null),
    show.staffList ? loadStaffList(supabase, storeId) : Promise.resolve(null),
    show.peoplePower ? loadPeopleSummary(supabase, storeId) : Promise.resolve(null),
    show.meeting ? loadMeetings(supabase, storeId) : Promise.resolve(null),
  ]);
  // 退職率（部品が使えるときだけ）：12か月の推移＋直近12か月の理由内訳
  type TurnoverRow = { month: string; kind: string; denom: number; leavers: number; early: number; avg_tenure: number | null; rate: number | null };
  let turnover: { series: TurnoverRow[]; reasons: { reason: string; cnt: number }[] } | null = null;
  if (show.turnover) {
    const from = monthStart(shiftMonth(curMs, -11));
    const to = monthEnd(curMs);
    const [ser, rsn] = await Promise.all([
      supabase.rpc("store_turnover_series", { p_store: storeId, p_months: 12 }),
      supabase.rpc("store_turnover_reasons", { p_store: storeId, p_from: from, p_to: to }),
    ]);
    turnover = { series: (ser.data ?? []) as TurnoverRow[], reasons: (rsn.data ?? []) as { reason: string; cnt: number }[] };
  }
  const monthForecast = selMs === curMs ? forecast
    : (show.forecast || show.budget ? await loadForecast(supabase, storeId, selMs) : null);
  const monthSummary = monthForecast ? await loadMonthSummary(supabase, storeId, monthForecast) : null;
  // 人時売上（月まとめ）：予測＝目標/直近4週同曜日平均、実績＝その日までの実売上 ÷ 店舗勤務時間
  const sph = show.laborSim
    ? ((await supabase.rpc("store_sph_month", { p_store: storeId, p_ms: selMs, p_me: monthEnd(selMs), p_today: jstDate() })).data as Record<string, number | boolean | null> | null)
    : null;

  const tab = ["today", "week", "month", "people", "meeting"].includes(sp.tab ?? "") ? (sp.tab as string) : "today";

  // シフト・タイムカードの入口（店長以上だけ）
  const shiftsFeature = stateOf(states, "shifts") === "available";
  const timecardFeature = stateOf(states, "timecard") === "available";
  let shiftNav: { shiftsFeature: boolean; timecardFeature: boolean; useShifts: boolean; useTimecard: boolean } | null = null;
  if (canRetire === true && (shiftsFeature || timecardFeature)) {
    const { data: sssNav } = await supabase.from("shift_store_setting").select("use_shifts, use_timecard").eq("store_id", storeId).maybeSingle();
    shiftNav = { shiftsFeature, timecardFeature, useShifts: (sssNav?.use_shifts as boolean | undefined) === true, useTimecard: (sssNav?.use_timecard as boolean | undefined) === true };
  }

  return (
    <StorePageView
      storeName={selected.name}
      stores={stores}
      areas={areas}
      isMas={isMas}
      primaryStoreId={primaryStoreId}
      selectedId={storeId}
      isStaffView={true}
      showOverviewLink={overviewEligible}
      tab={tab}
      show={show}
      canBudget={canBudget === true}
      canTarget={canTarget === true}
      canRetire={canRetire === true}
      today={jstDate()}
      selectedMonth={selMs}
      preview={preview}
      shiftNav={shiftNav}
      data={{ forecast, monthForecast, today, week, monthSummary, monthPl, yleague, staff, people, meetings, turnover, sph }}
    />
  );
}
