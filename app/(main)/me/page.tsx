import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { kindLabel, kindOfCode } from "@/lib/people";
import { IconUser } from "@/components/icons";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { getIcalActive } from "@/lib/calendar";
import IcalPanel from "@/components/calendar/IcalPanel";
import BgDimToggle from "@/components/BgDimToggle";
import MyLogout from "@/components/MyLogout";
import TimecardMe, { type MyDay } from "@/components/timecard/TimecardMe";
import { myStoreShiftFlags } from "@/lib/shift-store";

// 「わたし」：本人のかんたんなページ。くわしい成長ページ（わたしの成長）は次回。
export default async function MePage() {
  const supabase = await createClient();
  // 互いに関係ないものは同時に聞く（以前は 本人→プロフィール→背景→本部か→機能→カレンダー→打刻 と7回順番待ちだった）
  const [me, isMas, states] = await Promise.all([getMe(supabase), getIsMas(supabase), featureStates(supabase)]);
  const calendarOn = widgetAvailable(states, "calendar");
  const timecardOn = stateOf(states, "timecard") === "available";

  const [profRes, prefRes, icalActive, tcFlags, daysRes] = await Promise.all([
    me
      ? supabase.from("people").select("employee_code, nickname, assignments(store_id, end_on, assignment_type, stores(name))").eq("id", me.id).maybeSingle()
      : Promise.resolve({ data: null }),
    // 背景設定は別クエリ（カラム追加前でもプロフィール表示が壊れないように）
    me ? supabase.from("people").select("bg_dim").eq("id", me.id).maybeSingle() : Promise.resolve({ data: null }),
    calendarOn && me ? getIcalActive(supabase, me.id) : Promise.resolve(false),
    // タイムカード：会社で使える＆本人の店の use_timecard がオンのときだけ、暗証番号と打刻履歴を出す
    timecardOn && me ? myStoreShiftFlags(supabase, me.id) : Promise.resolve({ useTimecard: false }),
    // 打刻履歴は先に読んでおき、出すかどうかは下で決める（本人の行だけ・14件）
    timecardOn && me
      ? supabase.from("timecard_days").select("business_date, in_at, out_at, work_min, break_min").eq("person_id", me.id).order("business_date", { ascending: false }).limit(14)
      : Promise.resolve({ data: null }),
  ]);
  const p = profRes.data as { employee_code: string | null; nickname: string | null; assignments: unknown } | null;
  const code = p?.employee_code ?? "";
  const nickname = (p?.nickname as string | null) ?? null;
  const bgDim = ((prefRes.data as { bg_dim?: boolean | null } | null)?.bg_dim as boolean | null) ?? false;
  const a = ((p?.assignments ?? []) as unknown as {
    store_id: string | null; end_on: string | null; assignment_type: string; stores: { name: string } | null;
  }[]).filter((x) => x.end_on === null && x.store_id)[0];
  const storeName: string | null = a?.stores?.name ?? null;
  const kind = code ? kindLabel[kindOfCode(code)] : "";
  // 表示名：あだ名があればそれ、無ければ今まで通りの名前
  const shownName = nickname?.trim() || me?.display_name || "ゲスト";
  // 本部(MAS)は店舗所属がなく人材力の対象外なので「わたしの成長」は出さない（代表の作り込みは後で）
  const showTimecard = timecardOn && !!me && tcFlags.useTimecard;
  const myDays: MyDay[] = showTimecard ? ((daysRes.data ?? []) as MyDay[]) : [];

  return (
    <div className="space-y-5">
      <section className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ">
        <div className="flex items-center gap-3">
          <span className="grid h-14 w-14 place-items-center rounded-full border border-line bg-surface-soft text-ink">
            <IconUser className="h-7 w-7" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-black text-ink">{shownName}さん</p>
            <p className="mt-0.5 text-sm text-ink-sub">
              {[kind, code, storeName].filter(Boolean).join(" ・ ")}
            </p>
          </div>
        </div>
      </section>

      {!isMas && (
        <section className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ">
          <h2 className="m-0 font-serif text-lg font-semibold text-ink">わたしの成長</h2>
          <p className="mt-1 text-sm text-ink-sub">
            ランクやクエストの達成、能力のバランスがここに出ます。くわしいページは準備中です。
          </p>
        </section>
      )}

      {calendarOn && me && (
        <section className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ">
          <h2 className="m-0 mb-2 font-serif text-lg font-semibold text-ink">スマホのカレンダー</h2>
          <IcalPanel active={icalActive} />
        </section>
      )}

      {showTimecard && (
        <section className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ">
          <h2 className="m-0 mb-2 font-serif text-lg font-semibold text-ink">タイムカード</h2>
          <TimecardMe days={myDays} />
        </section>
      )}

      <section className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ">
        <h2 className="m-0 mb-2 font-serif text-lg font-semibold text-ink">見やすさの設定</h2>
        <BgDimToggle initial={bgDim} />
      </section>

      <MyLogout />
    </div>
  );
}
