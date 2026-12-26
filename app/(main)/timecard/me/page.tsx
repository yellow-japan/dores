import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import { jstDate } from "@/lib/store-page";
import TimecardMyDays, { type MyTcDay } from "@/components/timecard/TimecardMyDays";

export const dynamic = "force-dynamic";

// 本人：自分の打刻（日ごと）と「この日を直してください」。デザイン ③。
export default async function TimecardMePage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "timecard") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">タイムカードはまだ使えません。</div>;
  }
  const me = await getMe(supabase);
  if (!me) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">ログインしてください。</div>;
  const { data, error } = await supabase.rpc("my_timecard_days", { p_from: jstDate(-45), p_to: jstDate() });
  const days = (data ?? []) as MyTcDay[];
  const focus = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : null;
  return (
    <TimecardMyDays name={me.display_name} days={days} focus={focus} loadError={error ? "打刻を読めませんでした" : null} />
  );
}
