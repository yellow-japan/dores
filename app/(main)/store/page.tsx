import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { featureStates, featureCatalog, stateOf, componentAvailable } from "@/lib/widgets";
import {
  getViewableStores, getAreas, getPrimaryStoreId, loadForecast, loadWeek, loadMonthSummary, loadPlQuick,
  loadYLeagueCard, loadStaffList, loadPeopleSummary, loadMeetings, jstDate, monthStart, monthEnd, shiftMonth,
} from "@/lib/store-page";
import StorePageView from "@/components/store/StorePageView";
import type { TodaySummary } from "@/components/store/StoreToday";
import StoreOverview from "@/components/store/StoreOverview";
import { loadSalesOverview } from "@/lib/sales-overview";

export const dynamic = "force-dynamic";

export default async function StorePage({ searchParams }: { searchParams: Promise<{ s?: string; tab?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  // 冒頭の問い合わせは互いに依存しないので、まとめて取る（以前は1つずつ順番待ちで、ここだけで数往復ぶん遅かった）。
  const [me, states, catalog, isMas, stores, lvRes] = await Promise.all([
    getMe(supabase),
    featureStates(supabase),
    featureCatalog(supabase),
    getIsMas(supabase),
    getViewableStores(supabase),
    supabase.rpc("my_access_level"), // 1..6（5=SV/MGR, 6=本部）
  ]);
  const level = lvRes.data;

  const storeAvailable = stateOf(states, "store_page") === "available";
  // 準備中でも「数字が見える人（本部・SV・店長）」はプレビューで入れる。見られる店が無い人は準備中のまま。
  if (!storeAvailable && stores.length === 0) {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗ページはまだ準備中です。</div>;
  }
  if (stores.length === 0) {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  }
  const preview = !storeAvailable; // プレビュー中（数字が見える人だけここに来られる）。全部品を出す。
  const avail = (key: string) => componentAvailable(states, catalog, key) || preview;

  // 全店一覧を出す人：本部（常に）／スーパーバイザー・マネージャー（担当2店以上）。店長・社員・アルバイトは自分の店へ直接。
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

  // 既定の店：指定があればそれ、無ければ 個人＝担当店舗 / 本部＝一覧の先頭。
  //  指定が見える店に無いときだけ担当店舗を取りに行く（指定クリックのときは1往復減る）。
  const selById = sp.s ? stores.find((s) => s.id === sp.s) : undefined;
  const primaryStoreId = (!selById && me) ? await getPrimaryStoreId(supabase, me.id) : null;
  const selected = selById ?? stores.find((s) => s.id === primaryStoreId) ?? stores[0];
  const storeId = selected.id;

  // 店が決まってからの権限と、本部のエリア一覧はまとめて取る（以前は can_see_sales → エリア → 権限3つ と順番待ちだった）。
  const [{ data: canSee }, { data: canBudget }, { data: canTarget }, { data: canRetire }, areas, summaryRes] = await Promise.all([
    supabase.rpc("can_see_sales", { p_store_id: storeId }),
    supabase.rpc("can_edit_budget", { p_store_id: storeId }),
    supabase.rpc("can_edit_target", { p_store_id: storeId }),
    supabase.rpc("can_manage_store_staff", { p_store_id: storeId }), // アルバイトを退職にできる立場（店長以上）
    getAreas(supabase),
    // 今日タブの中身（今日の売上の日割り・今日のシフト・やること）。見られる人の決まりは関数の中で守る。
    supabase.rpc("store_today_summary", { p_store: storeId, p_date: jstDate() }),
  ]);
  const summary = (summaryRes.error ? null : summaryRes.data) as TodaySummary | null;
  const isStaffView = canSee === true;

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
        storeName={selected.name} stores={stores} areas={areas} isMas={false} primaryStoreId={primaryStoreId} selectedId={storeId}
        isStaffView={false} tab="today" show={show} canBudget={false} canTarget={false} today={jstDate()}
        data={{ albyteDecisions: decisions, todaySummary: summary }}
      />
    );
  }

  // 見る月（今月タブで切り替え）。m=YYYY-MM。無ければ今月。
  const curMs = monthStart(jstDate());
  const selMs = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? `${sp.m}-01` : curMs;

  // 社員以上：各タブのデータ（使える部品だけ読む）。部品どうしは独立なので全部まとめて1ウェーブで取る。
  //  forecast＝今月（上部バナー・今日/今週用）、monthForecast＝選んだ月（今月タブ用）。月まとめだけ forecast が要るので後段。
  type TurnoverRow = { month: string; kind: string; denom: number; leavers: number; early: number; avg_tenure: number | null; rate: number | null };
  const curMonth = selMs === curMs;
  const shiftsFeature = stateOf(states, "shifts") === "available";
  const timecardFeature = stateOf(states, "timecard") === "available";
  const wantShiftNav = canRetire === true && (shiftsFeature || timecardFeature);
  const [forecast, today, week, monthPl, yleague, staff, people, meetings, turnoverRes, sphRes, monthForecastRaw, shiftSetRes] = await Promise.all([
    (show.forecast || show.budget) ? loadForecast(supabase, storeId) : Promise.resolve(null),
    // 今日タブは store_today_summary（上で取得ずみ）に置きかえたので、ここでは読まない
    Promise.resolve(null),
    (show.salesWeek || show.weekKpi) ? loadWeek(supabase, storeId, { tasks: show.weekKpi }) : Promise.resolve(null),
    show.pl ? loadPlQuick(supabase, storeId, selMs) : Promise.resolve(null),
    show.yleague ? loadYLeagueCard(supabase, storeId, selMs) : Promise.resolve(null),
    show.staffList ? loadStaffList(supabase, storeId) : Promise.resolve(null),
    show.peoplePower ? loadPeopleSummary(supabase, storeId) : Promise.resolve(null),
    show.meeting ? loadMeetings(supabase, storeId) : Promise.resolve(null),
    show.turnover ? Promise.all([
      supabase.rpc("store_turnover_series", { p_store: storeId, p_months: 12 }),
      supabase.rpc("store_turnover_reasons", { p_store: storeId, p_from: monthStart(shiftMonth(curMs, -11)), p_to: monthEnd(curMs) }),
    ]) : Promise.resolve(null),
    show.laborSim ? supabase.rpc("store_sph_month", { p_store: storeId, p_ms: selMs, p_me: monthEnd(selMs), p_today: jstDate() }) : Promise.resolve(null),
    (!curMonth && (show.forecast || show.budget)) ? loadForecast(supabase, storeId, selMs) : Promise.resolve(null),
    wantShiftNav ? supabase.from("shift_store_setting").select("use_shifts, use_timecard").eq("store_id", storeId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  // 退職率（部品が使えるときだけ）：12か月の推移＋直近12か月の理由内訳
  const turnover: { series: TurnoverRow[]; reasons: { reason: string; cnt: number }[] } | null = turnoverRes
    ? { series: (turnoverRes[0].data ?? []) as TurnoverRow[], reasons: (turnoverRes[1].data ?? []) as { reason: string; cnt: number }[] }
    : null;
  const sph = sphRes ? (sphRes.data as Record<string, number | boolean | null> | null) : null;
  // 選んだ月の着地（今月はそのまま forecast）→ 月まとめ（forecast を使うのでここだけ後段で1本）
  const monthForecast = curMonth ? forecast : monthForecastRaw;
  const monthSummary = monthForecast ? await loadMonthSummary(supabase, storeId, monthForecast) : null;

  // タブは 店・人材・ミーティング。古いリンク（today・week・month）は「店」を開く。month-detail は「店」の今月をくわしく。
  const tab = ["people", "meeting", "month-detail"].includes(sp.tab ?? "") ? (sp.tab as string) : "store";

  // シフト・タイムカードの入口（店長以上だけ）。設定は上のウェーブで取得ずみ。
  const shiftNav: { shiftsFeature: boolean; timecardFeature: boolean; useShifts: boolean; useTimecard: boolean } | null = wantShiftNav
    ? { shiftsFeature, timecardFeature, useShifts: (shiftSetRes.data?.use_shifts as boolean | undefined) === true, useTimecard: (shiftSetRes.data?.use_timecard as boolean | undefined) === true }
    : null;

  return (
    <StorePageView
      key={tab /* タブはURLから始める（くわしく見る などのリンクで切りかわるように） */}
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
      data={{ forecast, monthForecast, today, week, monthSummary, monthPl, yleague, staff, people, meetings, turnover, sph, todaySummary: summary }}
    />
  );
}
