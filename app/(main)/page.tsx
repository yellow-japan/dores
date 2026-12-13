import { createClient } from "@/lib/supabase/server";
import HomeView, { type NoticeLite } from "@/components/HomeView";
import NotificationPrompt from "@/components/NotificationPrompt";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { getDailyItems, getReportForDate, isDailyWriter, isDayOff, jstToday, pickableStores, getMyStoreId } from "@/lib/daily-report";
import { canUseTasks, getMyTasks } from "@/lib/tasks";
import { getHomeAgenda } from "@/lib/calendar";
import { loadForecast, loadPlQuick, monthStart } from "@/lib/store-page";

export default async function HomePage() {
  const supabase = await createClient();
  const me = await getMe(supabase);
  const userName = me?.display_name ?? "ゲスト";

  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("ja-JP", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(now);

  // 公開中のお知らせ（RLSで絞られる）・自分の確認済み・会社の機能の状態を並行取得
  const [noticesRes, acksRes, states] = await Promise.all([
    supabase.from("notices").select("id, title, is_important, published_at").eq("status", "published"),
    me
      ? supabase.from("notice_acks").select("notice_id").eq("person_id", me.id)
      : Promise.resolve({ data: [] as { notice_id: string }[] }),
    featureStates(supabase),
  ]);
  const notices: NoticeLite[] = noticesRes.data ?? [];
  const acked = new Set((acksRes.data ?? []).map((a) => a.notice_id));

  const unreadCount = notices.filter((n) => !acked.has(n.id)).length;

  // 未確認を上に → 重要を上に → 新しい順
  const latest = [...notices]
    .sort((a, b) => {
      const ua = acked.has(a.id) ? 1 : 0;
      const ub = acked.has(b.id) ? 1 : 0;
      if (ua !== ub) return ua - ub;
      if (a.is_important !== b.is_important) return a.is_important ? -1 : 1;
      return (b.published_at ?? "").localeCompare(a.published_at ?? "");
    })
    .slice(0, 4);

  // 立場レベル（追加の機能リンクの出し分け用）
  const { data: lvRaw } = await supabase.rpc("my_access_level");
  const level = Number(lvRaw ?? 0);
  const isManager = level >= 4; // 店長以上
  const isStaff = level >= 3;   // 社員以上

  const show = {
    notices: widgetAvailable(states, "notices"),
    calendar: widgetAvailable(states, "calendar"),
    myStore: widgetAvailable(states, "myStore"),
    shift: widgetAvailable(states, "shift"),
    task: widgetAvailable(states, "task"),
    dailyReport: widgetAvailable(states, "dailyReport"),
    myPeoplePower: widgetAvailable(states, "myPeoplePower"),
    // 追加の機能リンク（使える機能＋立場で出し分け）
    apps: true,
    store: widgetAvailable(states, "myStore") && isStaff,
    people: stateOf(states, "people") === "available" && isManager,
    recruiting: stateOf(states, "recruiting") === "available" && isManager,
    peopleAnalytics: widgetAvailable(states, "peopleAnalytics") && isManager,
  };

  // 「今日の日報」小窓：日報が使える＆本人が社員のときだけ用意
  let daily: Parameters<typeof HomeView>[0]["daily"] = null;
  if (show.dailyReport && me && (await isDailyWriter(supabase, me.id))) {
    const date = jstToday();
    const [report, off, items, stores, myStore] = await Promise.all([
      getReportForDate(supabase, me.id, date),
      isDayOff(supabase, me.id, date),
      getDailyItems(supabase),
      pickableStores(supabase),
      getMyStoreId(supabase, me.id),
    ]);
    let numbers: { sales: number | null; budgetRate: number | null; laborRate: number | null } | null = null;
    if (items.some((i) => i.item_key === "numbers_review") && myStore) {
      const ms = monthStart(date);
      const [fc, pl] = await Promise.all([loadForecast(supabase, myStore, ms), loadPlQuick(supabase, myStore, ms)]);
      numbers = { sales: fc.actualToDate, budgetRate: fc.dailyBudgetRate, laborRate: pl?.laborRate ?? null };
    }
    daily = { date, items, report, canWrite: !off, stores, defaultStoreId: myStore, numbers };
  }

  // 「タスク」小窓：使える＆社員のときだけ、抱えている数と期限切れを出す
  let tasks: { open: number; overdue: number } | null = null;
  if (show.task && me && (await canUseTasks(supabase))) {
    const today = jstToday();
    const mine = await getMyTasks(supabase, me.id);
    const open = mine.filter((t) => t.status !== "done");
    tasks = { open: open.length, overdue: open.filter((t) => t.due_on && t.due_on < today).length };
  }

  // 「カレンダー」小窓：使えるときだけ、今日の予定と次の予定を出す
  let agenda: Parameters<typeof HomeView>[0]["agenda"] = null;
  if (show.calendar) {
    const a = await getHomeAgenda(supabase);
    agenda = {
      today: a.today.map((o) => ({ title: o.title, time: o.all_day ? "終日" : o.start, color: o.type_color, status: o.status })),
      next: a.next ? { title: a.next.title, date: a.next.occurrence_date, time: a.next.all_day ? "終日" : a.next.start, color: a.next.type_color, status: a.next.status } : null,
    };
  }

  // ホームの並び（立場ごと・運営の設定。無ければ既定＝今の出し分け）
  const { data: layoutJson } = await supabase.rpc("my_home_layout");
  const layout = (Array.isArray(layoutJson) ? layoutJson : []) as { widget_key: string; size: "small" | "medium" | "large"; enabled: boolean }[];

  // 通知の「許可してください」案内：通知が使える会社の、区分アルバイト以外（社員）にだけ
  const { data: partRaw } = await supabase.rpc("am_i_part");
  const isPart = partRaw === true;
  const notifOn = stateOf(states, "notifications") === "available";
  const showNotifPrompt = notifOn && !!me && !isPart;
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

  return (
    <div className="space-y-5">
      {showNotifPrompt && <NotificationPrompt vapidPublicKey={vapidKey} />}
      <HomeView
        userName={userName}
        dateStr={dateStr}
        unreadCount={unreadCount}
        latest={latest}
        show={show}
        layout={layout}
        daily={daily}
        tasks={tasks}
        agenda={agenda}
      />
    </div>
  );
}
