import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getEventsBetween, buildOccurrences, getEventTypes, jstDateOf } from "@/lib/calendar";
import CalendarView from "@/components/calendar/CalendarView";

function addDaysStr(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00+09:00`); d.setUTCDate(d.getUTCDate() + n);
  return jstDateOf(d);
}
function shiftMonth(monthStr: string, n: number): string {
  const [y, m] = monthStr.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (!widgetAvailable(states, "calendar")) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">カレンダー</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社ではカレンダーはまだ使えません。</p></div>;
  }
  const me = await getMe(supabase);
  const sp = await searchParams;
  const today = jstDateOf(new Date());
  const monthStr = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);

  const from = addDaysStr(`${monthStr}-01`, -7);
  const lastDay = new Date(Date.UTC(Number(monthStr.slice(0, 4)), Number(monthStr.slice(5, 7)), 0)).getUTCDate();
  const to = addDaysStr(`${monthStr}-${String(lastDay).padStart(2, "0")}`, 7);

  const [{ events, overrides }, types, { data: canManage }] = await Promise.all([
    getEventsBetween(supabase, from, to),
    getEventTypes(supabase),
    supabase.rpc("can_manage_calendar"),
  ]);
  const occurrences = buildOccurrences(events, overrides, from, to);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="dores-title text-xl font-black text-white">カレンダー</h1>
        {canManage === true && (
          <Link href="/calendar/new" className="rounded-lg bg-white px-3 py-1.5 text-xs font-black text-black hover:bg-white/90">＋ 予定を作る</Link>
        )}
      </div>
      <CalendarView
        occurrences={occurrences}
        monthStr={monthStr}
        prevMonth={shiftMonth(monthStr, -1)}
        nextMonth={shiftMonth(monthStr, 1)}
        types={types.map((t) => t.name)}
        today={today}
      />
      {!me && <p className="text-xs text-white/55">ログインすると、あなたが対象の予定が出ます。</p>}
    </div>
  );
}
