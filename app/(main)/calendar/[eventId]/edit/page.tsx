import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { getTargetOptions, getEventDetail } from "@/lib/calendar";
import EventCreateForm, { type EventInitial } from "@/components/calendar/EventCreateForm";

// ISO(timestamptz) → datetime-local の 'YYYY-MM-DDTHH:mm'（JST）
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

export default async function EditEventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const { eventId } = await params;
  if (!widgetAvailable(states, "calendar")) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">予定を直す</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社ではカレンダーはまだ使えません。</p></div>;
  }
  const [options, detail, { data: tgs }] = await Promise.all([
    getTargetOptions(supabase),
    getEventDetail(supabase, eventId, null),
    supabase.from("calendar_targets").select("kind, ref_id, role_code, at_least").eq("event_id", eventId),
  ]);
  if (!options.canManage) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">予定を直す</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">予定を直せるのは本部だけです。</p></div>;
  }
  if (!detail) {
    return <div className="space-y-4"><h1 className="dores-title text-xl font-black text-white">予定を直す</h1><p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">予定が見つかりません。</p></div>;
  }
  const ev = detail.ev;
  const initial: EventInitial = {
    eventId,
    typeId: ev.type_id ?? "", title: ev.title, starts: toLocalInput(ev.starts_at), ends: toLocalInput(ev.ends_at),
    allDay: ev.all_day, locText: ev.location_text ?? "", locUrl: ev.location_url ?? "", meetUrl: ev.meeting_url ?? "",
    body: ev.body ?? "", takeAtt: ev.take_attendance,
    targets: ((tgs ?? []) as { kind: string; ref_id: string | null; role_code: string | null; at_least: boolean }[])
      .map((t) => ({ kind: t.kind, ref_id: t.ref_id, role_code: t.role_code, at_least: t.at_least })),
  };
  return (
    <div className="space-y-4">
      <Link href={`/calendar/${eventId}`} className="text-sm text-white/60 hover:text-white">← 予定にもどる</Link>
      {ev.recur_freq !== "none" && <p className="rounded-lg bg-white/10 px-3 py-2 text-xs text-white/70">この予定は繰り返しです。繰り返しの決まり自体を変えるときは、作り直してください（ここでは中身と対象を直せます）。</p>}
      <EventCreateForm options={options} edit={initial} />
    </div>
  );
}
