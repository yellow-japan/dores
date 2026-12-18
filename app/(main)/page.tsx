import { createClient } from "@/lib/supabase/server";
import HomeView, { type NoticeLite } from "@/components/HomeView";
import NotificationPrompt from "@/components/NotificationPrompt";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { homeShowFor } from "@/lib/home";
import { getIsPlatformAdmin } from "@/lib/platform";
import { getDailyItems, getReportForDate, isDailyWriter, isDailyExempt, isDayOff, jstToday, pickableStores, getMyStoreId } from "@/lib/daily-report";
import { canUseTasks, getMyTasks } from "@/lib/tasks";
import { getHomeAgenda } from "@/lib/calendar";
import { loadForecast, loadPlQuick, monthStart } from "@/lib/store-page";
import { shiftPeriodFor, hhmm } from "@/lib/shifts";
import { myStoreShiftFlags } from "@/lib/shift-store";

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

  // 代表（＝運営メンバー）だけ特殊枠。本部メンバー・社員は「わたしの人材力」をそのまま。
  const isRep = await getIsPlatformAdmin(supabase);
  const show = homeShowFor(states, level);
  show.myPeoplePower = show.myPeoplePower && !isRep; // 代表のアカウントには「わたしの人材力」を出さない
  const showHqPeoplePower = isRep && widgetAvailable(states, "myPeoplePower"); // 代表だけ：会社/個人の人材力＋見え方の確認

  // 「今日の日報」小窓：日報が使える＆本人が社員＆「書かない人」でないときだけ用意
  let daily: Parameters<typeof HomeView>[0]["daily"] = null;
  if (show.dailyReport && me && (await isDailyWriter(supabase, me.id)) && !(await isDailyExempt(supabase, me.id))) {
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

  // 「シフト」小窓：会社で使える＆本人の店の use_shifts がオンのとき（店ごと）。次の出勤／締切／お願い件数。
  const shiftFlags = show.shift && me ? await myStoreShiftFlags(supabase, me.id) : { storeId: null, useShifts: false, useTimecard: false };
  let shiftHome: Parameters<typeof HomeView>[0]["shiftHome"] = null;
  if (show.shift && me && shiftFlags.useShifts) {
    const sid = shiftFlags.storeId;
    if (sid) {
      const today = jstToday();
      let per = shiftPeriodFor(today);
      if (today > per.deadline) { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); per = shiftPeriodFor(n.toISOString().slice(0, 10)); }
      const [{ data: nextShift }, { data: asks }, { data: reqs }, { data: offs }] = await Promise.all([
        supabase.from("shifts").select("business_date, segments").eq("store_id", sid).eq("person_id", me.id).gte("business_date", today).order("business_date").limit(1).maybeSingle(),
        supabase.from("shift_asks").select("id").eq("person_id", me.id).eq("status", "sent"),
        supabase.from("shift_requests").select("business_date").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end).limit(1),
        supabase.from("shift_day_off").select("business_date").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end).limit(1),
      ]);
      const asksN = ((asks ?? []) as { id: string }[]).length;
      const submitted = ((reqs ?? []) as unknown[]).length > 0 || ((offs ?? []) as unknown[]).length > 0;
      const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
      let big = "—", sub = "";
      const ns = nextShift as { business_date: string; segments: { start: number; end: number }[] } | null;
      if (ns) {
        big = md(ns.business_date);
        const seg = (ns.segments ?? [])[0];
        sub = seg ? `次の出勤 ${hhmm(seg.start)}〜` : "次の出勤";
      } else if (!submitted && today <= per.deadline) {
        const remain = Math.max(0, Math.ceil((new Date(per.deadline + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86400000));
        big = "提出"; sub = `締切 ${md(per.deadline)}・あと${remain}日`;
      } else {
        sub = submitted ? "提出ずみ" : `締切 ${md(per.deadline)}`;
      }
      shiftHome = { big, sub, asks: asksN };
    }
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
  // アルバイトは、店のシフトがオンのときだけ通知の案内を出す（シフトの締切・変更・お願いを受け取るため）
  const showNotifPrompt = notifOn && !!me && (!isPart || shiftFlags.useShifts);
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
        shiftHome={shiftHome}
        showHqPeoplePower={showHqPeoplePower}
      />
    </div>
  );
}
