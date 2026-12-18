import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { kindLabel, kindOfCode } from "@/lib/people";
import { IconUser } from "@/components/icons";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { getIcalActive } from "@/lib/calendar";
import IcalPanel from "@/components/calendar/IcalPanel";
import BgDimToggle from "@/components/BgDimToggle";
import TimecardMe, { type MyDay } from "@/components/timecard/TimecardMe";
import { myStoreShiftFlags } from "@/lib/shift-store";

// 「わたし」：本人のかんたんなページ。くわしい成長ページ（わたしの成長）は次回。
export default async function MePage() {
  const supabase = await createClient();
  const me = await getMe(supabase);

  let code = "";
  let storeName: string | null = null;
  let nickname: string | null = null;
  let bgDim = false;
  if (me) {
    const { data: p } = await supabase
      .from("people")
      .select("employee_code, nickname, assignments(store_id, end_on, assignment_type, stores(name))")
      .eq("id", me.id)
      .maybeSingle();
    code = p?.employee_code ?? "";
    nickname = (p?.nickname as string | null) ?? null;
    // 背景設定は別クエリ（カラム追加前でもプロフィール表示が壊れないように）
    const { data: pref } = await supabase.from("people").select("bg_dim").eq("id", me.id).maybeSingle();
    bgDim = (pref?.bg_dim as boolean | null) ?? false;
    const a = ((p?.assignments ?? []) as unknown as {
      store_id: string | null; end_on: string | null; assignment_type: string; stores: { name: string } | null;
    }[]).filter((x) => x.end_on === null && x.store_id)[0];
    storeName = a?.stores?.name ?? null;
  }
  const kind = code ? kindLabel[kindOfCode(code)] : "";
  // 表示名：あだ名があればそれ、無ければ今まで通りの名前
  const shownName = nickname?.trim() || me?.display_name || "ゲスト";
  // 本部(MAS)は店舗所属がなく人材力の対象外なので「わたしの成長」は出さない（代表の作り込みは後で）
  const isMas = await getIsMas(supabase);

  const states = await featureStates(supabase);
  const calendarOn = widgetAvailable(states, "calendar");
  const icalActive = calendarOn && me ? await getIcalActive(supabase, me.id) : false;

  // タイムカード：会社で使える＆本人の店の use_timecard がオンのときだけ、暗証番号と打刻履歴を出す
  const timecardOn = stateOf(states, "timecard") === "available";
  const tcFlags = timecardOn && me ? await myStoreShiftFlags(supabase, me.id) : { useTimecard: false };
  const showTimecard = timecardOn && !!me && tcFlags.useTimecard;
  let myDays: MyDay[] = [];
  if (showTimecard && me) {
    const { data } = await supabase.from("timecard_days").select("business_date, in_at, out_at, work_min, break_min").eq("person_id", me.id).order("business_date", { ascending: false }).limit(14);
    myDays = (data ?? []) as MyDay[];
  }

  return (
    <div className="space-y-5">
      <section className="rounded-3xl border border-white/15 bg-black/35 p-4 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <span className="grid h-14 w-14 place-items-center rounded-full border border-white/15 bg-white/10 text-white">
            <IconUser className="h-7 w-7" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-black text-white">{shownName}さん</p>
            <p className="mt-0.5 text-sm text-white/70">
              {[kind, code, storeName].filter(Boolean).join(" ・ ")}
            </p>
          </div>
        </div>
      </section>

      {!isMas && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <h2 className="text-base font-bold text-white">わたしの成長</h2>
          <p className="mt-1 text-sm text-white/75">
            ランクやクエストの達成、能力のバランスがここに出ます。くわしいページは準備中です。
          </p>
        </section>
      )}

      {calendarOn && me && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <h2 className="mb-2 text-base font-bold text-white">スマホのカレンダー</h2>
          <IcalPanel active={icalActive} />
        </section>
      )}

      {showTimecard && (
        <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
          <h2 className="mb-2 text-base font-bold text-white">タイムカード</h2>
          <TimecardMe days={myDays} />
        </section>
      )}

      <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
        <h2 className="mb-2 text-base font-bold text-white">見やすさの設定</h2>
        <BgDimToggle initial={bgDim} />
      </section>

      <p className="text-sm text-white/70">ログアウトは画面右上から。</p>
    </div>
  );
}
