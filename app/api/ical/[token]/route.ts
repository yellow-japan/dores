import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  buildOccurrences, jstDateOf, type EventRow, type Override, type Occurrence,
} from "@/lib/calendar";

// 本人の購読URL（iCal）。ログイン無し（Apple/Google のサーバ）から叩かれる。
// 受け取った生トークンをハッシュ化し、匿名キーで ical_feed(definer) を呼ぶ。service_role キーは使わない。
export const dynamic = "force-dynamic";

type FeedEvent = {
  id: string; title: string; location_text: string | null; starts_at: string; ends_at: string | null;
  all_day: boolean; status: EventRow["status"]; type_name: string | null;
  recur_freq: EventRow["recur_freq"]; recur_interval: number; recur_weekday: number | null;
  recur_monthday: number | null; recur_nth: number | null; recur_month_weekday: number | null;
  recur_until: string | null; recur_count: number | null;
};

function toEventRow(e: FeedEvent): EventRow {
  return {
    id: e.id, type_id: null, type_name: e.type_name, type_color: "#64748b",
    title: e.title, body: null, location_text: e.location_text, location_url: null, meeting_url: null,
    starts_at: e.starts_at, ends_at: e.ends_at, all_day: e.all_day, status: e.status, take_attendance: false,
    recur_freq: e.recur_freq, recur_interval: e.recur_interval, recur_weekday: e.recur_weekday,
    recur_monthday: e.recur_monthday, recur_nth: e.recur_nth, recur_month_weekday: e.recur_month_weekday,
    recur_until: e.recur_until, recur_count: e.recur_count,
  };
}

function ics(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function utcStamp(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
function allDayStamp(occDate: string): string {
  return occDate.replace(/-/g, "");
}

function vevent(o: Occurrence, origin: string): string[] {
  const uid = `${o.event_id}-${o.occurrence_date}@dores`;
  const lines = ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${utcStamp(new Date().toISOString())}`];
  if (o.all_day) {
    lines.push(`DTSTART;VALUE=DATE:${allDayStamp(o.occurrence_date)}`);
  } else {
    lines.push(`DTSTART:${utcStamp(o.start)}`);
    if (o.end) lines.push(`DTEND:${utcStamp(o.end)}`);
  }
  lines.push(`SUMMARY:${ics(o.title)}`);
  if (o.location_text) lines.push(`LOCATION:${ics(o.location_text)}`);
  if (o.type_name) lines.push(`CATEGORIES:${ics(o.type_name)}`);
  if (o.status === "cancelled") lines.push("STATUS:CANCELLED");
  // メモ・資料は流さず「DO'reS で開く」リンクだけ
  lines.push(`DESCRIPTION:${ics(`DO'reS で開く: ${origin}/calendar/${o.event_id}?d=${o.occurrence_date}`)}`);
  lines.push(`URL:${origin}/calendar/${o.event_id}?d=${o.occurrence_date}`);
  lines.push("END:VEVENT");
  return lines;
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hash = createHash("sha256").update(token, "utf8").digest("hex");

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await supabase.rpc("ical_feed", { p_token_hash: hash });
  if (error || !data) {
    return new Response("Not found", { status: 404 });
  }

  const feed = data as { person_name: string; events: FeedEvent[]; overrides: Override[] };
  const origin = new URL(req.url).origin;
  const today = jstDateOf(new Date());
  const to = (() => { const d = new Date(`${today}T00:00:00+09:00`); d.setUTCDate(d.getUTCDate() + 90); return jstDateOf(d); })();
  const events = (feed.events ?? []).map(toEventRow);
  const occ = buildOccurrences(events, feed.overrides ?? [], today, to);

  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DO'reS//Calendar//JA", "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${ics(`DO'reS - ${feed.person_name}`)}`,
    ...occ.flatMap((o) => vevent(o, origin)),
    "END:VCALENDAR",
  ].join("\r\n");

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    },
  });
}
