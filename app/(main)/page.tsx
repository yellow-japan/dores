import { createClient } from "@/lib/supabase/server";
import HomeView, { type NoticeLite } from "@/components/HomeView";
import NotificationPrompt from "@/components/NotificationPrompt";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { homeShowFor } from "@/lib/home";
import { getIsPlatformAdmin } from "@/lib/platform";
import { getDailyItems, getReportForDate, isDailyWriter, isDailyExempt, isDayOff, jstToday, pickableStores, getMyStoreId, rateSummary } from "@/lib/daily-report";
import { canUseTasks, getMyTasks } from "@/lib/tasks";
import { getHomeAgenda } from "@/lib/calendar";
import { loadForecast, loadPlQuick, monthStart } from "@/lib/store-page";
import { shiftPeriodFor, hhmm } from "@/lib/shifts";
import { myStoreShiftFlags } from "@/lib/shift-store";
import { getShellContext } from "@/lib/shell-context";
import { loadTodayCard, type TodayCard } from "@/lib/home-today";

export default async function HomePage() {
  const supabase = await createClient();
  // 枠（layout）と同じ my_shell_context() の結果を使い回す（cache）。無いときは今までどおり getMe。
  // 本人に依存しない単発も同時に取る（以前は 本人 → 単発 → 小窓 と順番待ちだった）
  const [ctx, noticesRes, states, lvRaw, isRep, layoutJson] = await Promise.all([
    getShellContext(supabase),
    supabase.from("notices").select("id, title, is_important, published_at").eq("status", "published"),
    featureStates(supabase),
    supabase.rpc("my_access_level"),          // 立場レベル（追加リンクの出し分け用）
    getIsPlatformAdmin(supabase),             // 代表（運営メンバー）か
    supabase.rpc("my_home_layout"),           // ホームの並び（立場ごと・運営の設定）
  ]);
  const me = ctx ? (ctx.personId ? { id: ctx.personId, display_name: ctx.displayName ?? "" } : null) : await getMe(supabase);
  const userName = me?.display_name ?? "ゲスト";

  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("ja-JP", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(now);

  // 冒頭で要る「本人に依存しない単発」もここで一緒に取る（以前は level・運営判定・並び順・区分を1つずつ順番待ちだった）。
  const [acksRes, partRaw, flagsPre] = await Promise.all([
    me
      ? supabase.from("notice_acks").select("notice_id").eq("person_id", me.id)
      : Promise.resolve({ data: [] as { notice_id: string }[] }),
    ctx ? Promise.resolve({ data: ctx.isPart }) : supabase.rpc("am_i_part"), // 区分アルバイトか（通知案内の出し分け）
    // 店のシフトの設定（シフト小窓・通知案内）。枠の結果があればそれを使う。無いときは本人の店から（以前は後ろで順番待ちだった）
    ctx
      ? Promise.resolve({ storeId: ctx.shiftStoreId, useShifts: ctx.useShifts, useTimecard: ctx.useTimecard })
      : me ? myStoreShiftFlags(supabase, me.id) : Promise.resolve({ storeId: null, useShifts: false, useTimecard: false }),
  ]);
  const level = Number(lvRaw.data ?? 0);
  const layout = (Array.isArray(layoutJson.data) ? layoutJson.data : []) as { widget_key: string; size: "small" | "medium" | "large"; enabled: boolean }[];
  const isPart = partRaw.data === true;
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

  // 代表（＝運営メンバー）だけ特殊枠。本部メンバー・社員は「わたしの人材力」をそのまま。
  const show = homeShowFor(states, level);
  show.myPeoplePower = show.myPeoplePower && !isRep; // 代表のアカウントには「わたしの人材力」を出さない
  const showHqPeoplePower = isRep && widgetAvailable(states, "myPeoplePower"); // 代表だけ：会社/個人の人材力＋見え方の確認

  // 「シフト」小窓は店ごとの設定が要る（通知案内にも使う）。
  const shiftFlags = show.shift && me ? flagsPre : { storeId: null, useShifts: false, useTimecard: false };

  // 4つの小窓（日報・タスク・シフト・カレンダー）は互いに独立なので並行で用意する（以前は順番待ちだった）。
  const [daily, tasks, shiftHome, agenda, myDepts, todayCard, dailyRate] = await Promise.all([
    // 「今日の日報」：日報が使える＆本人が社員＆「書かない人」でないときだけ
    (async (): Promise<Parameters<typeof HomeView>[0]["daily"]> => {
      if (!(show.dailyReport && me)) return null;
      const [writer, exempt] = await Promise.all([isDailyWriter(supabase, me.id), isDailyExempt(supabase, me.id)]);
      if (!writer || exempt) return null;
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
      return { date, items, report, canWrite: true, isOff: off, stores, defaultStoreId: myStore, numbers };
    })(),
    // 「タスク」：使える＆社員のときだけ、抱えている数と期限切れ
    (async (): Promise<{ open: number; overdue: number } | null> => {
      if (!(show.task && me && (ctx ? ctx.canUseTasks : await canUseTasks(supabase)))) return null;
      const today = jstToday();
      const mine = await getMyTasks(supabase, me.id);
      const open = mine.filter((t) => t.status !== "done");
      return { open: open.length, overdue: open.filter((t) => t.due_on && t.due_on < today).length };
    })(),
    // 「シフト」：会社で使える＆本人の店の use_shifts がオンのとき。次の出勤／締切／お願い件数。
    (async (): Promise<Parameters<typeof HomeView>[0]["shiftHome"]> => {
      if (!(show.shift && me && shiftFlags.useShifts)) return null;
      const sid = shiftFlags.storeId;
      if (!sid) return null;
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
      return { big, sub, asks: asksN };
    })(),
    // 「カレンダー」：使えるときだけ、今日の予定と次の予定
    (async (): Promise<Parameters<typeof HomeView>[0]["agenda"]> => {
      if (!show.calendar) return null;
      const a = await getHomeAgenda(supabase);
      return {
        today: a.today.map((o) => ({ title: o.title, time: o.all_day ? "終日" : o.start, color: o.type_color, status: o.status })),
        next: a.next ? { title: a.next.title, date: a.next.occurrence_date, time: a.next.all_day ? "終日" : a.next.start, color: a.next.type_color, status: a.next.status } : null,
      };
    })(),
    // 「部署」：部署ページが使えて、所属・責任者の部署があるときだけ（本部の「全部見られる」は出さない）
    (async (): Promise<{ id: string; name: string }[]> => {
      if (!me || stateOf(states, "dept_page") !== "available") return [];
      const { data } = await supabase.rpc("my_departments");
      return ((data ?? []) as { id: string; name: string; is_member: boolean; is_lead: boolean }[])
        .filter((d) => d.is_member || d.is_lead).map((d) => ({ id: d.id, name: d.name }));
    })(),
    // 「今日カード」：立場ごとに中身をかえる（いつもいちばん上。失敗してもホームは開く）
    (async (): Promise<TodayCard> => {
      if (!me) return null;
      try {
        return await loadTodayCard(supabase, {
          meId: me.id, level, isPart, isRep,
          storeId: flagsPre.storeId ?? null,
          useShifts: show.shift && flagsPre.useShifts,
          storeOn: stateOf(states, "store_page") === "available",
        });
      } catch { return null; }
    })(),
    // 「今月の日報 提出率」：本部・代表だけ（今日カードの下に小さく）
    (async (): Promise<{ rate: number | null; target: number; basis: "result" | "pure" } | null> => {
      if (!me || !(level >= 6 || isRep) || !widgetAvailable(states, "dailyReport")) return null;
      const today = jstToday();
      const s = await rateSummary(supabase, today.slice(0, 8) + "01", today);
      if (!s || s.should_days === 0) return null;
      const v = s.target_basis === "pure" ? s.pure_rate : s.result_rate;
      return { rate: v == null ? null : Number(v), target: Number(s.target_rate), basis: s.target_basis };
    })(),
  ]);

  // 通知の「許可してください」案内：通知が使える会社の、区分アルバイト以外（社員）にだけ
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
        myDepts={myDepts}
        todayCard={todayCard}
        dailyRate={dailyRate}
      />
    </div>
  );
}
