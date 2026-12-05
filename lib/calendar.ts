import type { SupabaseClient } from "@supabase/supabase-js";

// カレンダー v1 のデータ層。時刻は日本時間(JST)で考える。見える範囲は RLS が保証する。
// 繰り返しの展開はここ（TS）で行い、画面と iCal で同じ関数を使う。

export type EventStatus = "scheduled" | "changed" | "cancelled";
export type RecurFreq = "none" | "weekly" | "monthly";

export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export type EventType = { id: string; name: string; color: string };

export type EventRow = {
  id: string;
  type_id: string | null;
  type_name: string | null;
  type_color: string;
  title: string;
  body: string | null;
  location_text: string | null;
  location_url: string | null;
  meeting_url: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  status: EventStatus;
  take_attendance: boolean;
  recur_freq: RecurFreq;
  recur_interval: number;
  recur_weekday: number | null;
  recur_monthday: number | null;
  recur_nth: number | null;
  recur_month_weekday: number | null;
  recur_until: string | null;
  recur_count: number | null;
};

export type Override = {
  event_id: string;
  occurrence_date: string;
  cancelled: boolean;
  new_starts_at: string | null;
  new_ends_at: string | null;
  new_location_text: string | null;
};

// 画面に並ぶ「1回分」の予定
export type Occurrence = {
  event_id: string;
  occurrence_date: string;      // ひな形上のその回の日付（JST, YYYY-MM-DD）。例外の鍵になる
  start: string;                // 実際の開始(ISO)。例外で動いた場合は動いた後
  end: string | null;
  title: string;
  type_name: string | null;
  type_color: string;
  all_day: boolean;
  location_text: string | null;
  meeting_url: string | null;
  status: EventStatus;          // 'changed'=変更あり / 'cancelled'=中止
  take_attendance: boolean;
};

// ---- JST ヘルパ ----
const JST = "Asia/Tokyo";
const dFmt = new Intl.DateTimeFormat("en-CA", { timeZone: JST, year: "numeric", month: "2-digit", day: "2-digit" });
const tFmt = new Intl.DateTimeFormat("ja-JP", { timeZone: JST, hour: "2-digit", minute: "2-digit", hour12: false });
const wFmt = new Intl.DateTimeFormat("en-US", { timeZone: JST, weekday: "short" });
const WMAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function jstDateOf(d: Date): string { return dFmt.format(d); }               // 'YYYY-MM-DD'
export function jstTimeOf(d: Date): string { return tFmt.format(d); }               // 'HH:mm'
export function jstWeekdayOf(d: Date): number { return WMAP[wFmt.format(d)] ?? 0; }
export function jstDayOf(d: Date): number { return Number(jstDateOf(d).slice(8, 10)); }

// 'YYYY-MM-DD' の JST 0:00 を表す Date（UTCでは前日15:00）
function jstMidnight(dateStr: string): Date { return new Date(`${dateStr}T00:00:00+09:00`); }
function addDaysStr(dateStr: string, n: number): string {
  const d = jstMidnight(dateStr); d.setUTCDate(d.getUTCDate() + n); return jstDateOf(d);
}
function monthsBetween(aStr: string, bStr: string): number {
  const [ay, am] = aStr.split("-").map(Number); const [by, bm] = bStr.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}
// ある年月の「第nの曜日」の日付（n=-1 で最終）。無ければ null
function nthWeekdayDate(year: number, month1: number, nth: number, weekday: number): string | null {
  const first = new Date(`${year}-${String(month1).padStart(2, "0")}-01T00:00:00+09:00`);
  const dates: string[] = [];
  for (let day = 1; day <= 31; day++) {
    const d = new Date(first); d.setUTCDate(day);
    if (jstDayOf(d) !== day) break;               // 月末を超えた
    if (jstWeekdayOf(d) === weekday) dates.push(jstDateOf(d));
  }
  if (nth === -1) return dates[dates.length - 1] ?? null;
  return dates[nth - 1] ?? null;
}

// ひな形から [from,to]（JST日付文字列）の中の「その回の日付」を並べる
export function occurrenceDates(ev: EventRow, fromStr: string, toStr: string): string[] {
  const baseDate = jstDateOf(new Date(ev.starts_at));
  const until = ev.recur_until;
  const limitBy = (arr: string[]) => {
    let out = arr.filter((d) => d >= baseDate && (!until || d <= until));
    if (ev.recur_count && ev.recur_count > 0) out = out.slice(0, ev.recur_count);
    return out.filter((d) => d >= fromStr && d <= toStr);
  };
  if (ev.recur_freq === "none") {
    return baseDate >= fromStr && baseDate <= toStr ? [baseDate] : [];
  }
  const interval = Math.max(1, ev.recur_interval || 1);
  // count がある場合は base から、無ければ窓の手前から数える（量を抑える）
  const scanFrom = ev.recur_count ? baseDate : (fromStr > baseDate ? fromStr : baseDate);
  const out: string[] = [];
  if (ev.recur_freq === "weekly") {
    const weekday = ev.recur_weekday ?? jstWeekdayOf(new Date(ev.starts_at));
    let cur = scanFrom;
    // cur を最初の該当曜日に合わせる
    for (let i = 0; i < 7 && jstWeekdayOf(jstMidnight(cur)) !== weekday; i++) cur = addDaysStr(cur, 1);
    let guard = 0;
    while (cur <= toStr && guard++ < 520) {
      // base からの週数が interval の倍数か
      const days = Math.round((jstMidnight(cur).getTime() - jstMidnight(baseDate).getTime()) / 86400000);
      if (days >= 0 && Math.round(days / 7) % interval === 0) out.push(cur);
      cur = addDaysStr(cur, 7);
    }
  } else { // monthly
    const [fy, fm] = (scanFrom < baseDate ? baseDate : scanFrom).split("-").map(Number);
    const [ty, tm] = toStr.split("-").map(Number);
    const totalMonths = (ty - fy) * 12 + (tm - fm);
    for (let k = 0; k <= totalMonths + 1; k++) {
      const idx = fy * 12 + (fm - 1) + k;
      const year = Math.floor(idx / 12); const month1 = (idx % 12) + 1;
      const ymStr = `${year}-${String(month1).padStart(2, "0")}`;
      if (monthsBetween(baseDate.slice(0, 7), ymStr) % interval !== 0) continue;
      let dateStr: string | null = null;
      if (ev.recur_nth != null && ev.recur_month_weekday != null) {
        dateStr = nthWeekdayDate(year, month1, ev.recur_nth, ev.recur_month_weekday);
      } else {
        const day = ev.recur_monthday ?? jstDayOf(new Date(ev.starts_at));
        const cand = `${ymStr}-${String(day).padStart(2, "0")}`;
        if (jstDayOf(jstMidnight(cand)) === day) dateStr = cand;   // その月に存在する日だけ
      }
      if (dateStr) out.push(dateStr);
    }
  }
  return limitBy(out.sort());
}

// ひな形＋例外 → 並べられる「1回分」の配列（[from,to] JST日付）
export function buildOccurrences(events: EventRow[], overrides: Override[], fromStr: string, toStr: string): Occurrence[] {
  const ovMap = new Map<string, Override>();
  for (const o of overrides) ovMap.set(`${o.event_id}|${o.occurrence_date}`, o);
  const res: Occurrence[] = [];
  for (const ev of events) {
    for (const occDate of occurrenceDates(ev, fromStr, toStr)) {
      const ov = ovMap.get(`${ev.id}|${occDate}`);
      // その回の開始：例外で動いたらそれ。動かないなら ひな形の時刻をその日付に乗せる
      let start = ev.starts_at;
      if (ev.recur_freq !== "none") start = `${occDate}T${jstTimeOf(new Date(ev.starts_at))}:00+09:00`;
      let end = ev.ends_at;
      let locationText = ev.location_text;
      let status: EventStatus = ev.status;
      if (ov) {
        if (ov.cancelled) status = "cancelled";
        else {
          if (ov.new_starts_at) { start = ov.new_starts_at; status = status === "cancelled" ? status : "changed"; }
          if (ov.new_ends_at) end = ov.new_ends_at;
          if (ov.new_location_text) locationText = ov.new_location_text;
        }
      }
      res.push({
        event_id: ev.id, occurrence_date: occDate, start, end,
        title: ev.title, type_name: ev.type_name, type_color: ev.type_color,
        all_day: ev.all_day, location_text: locationText, meeting_url: ev.meeting_url,
        status, take_attendance: ev.take_attendance,
      });
    }
  }
  return res.sort((a, b) => a.start.localeCompare(b.start));
}

// ---- データ取得 ----
const EV_SELECT =
  "id, type_id, title, body, location_text, location_url, meeting_url, starts_at, ends_at, all_day, status, take_attendance, recur_freq, recur_interval, recur_weekday, recur_monthday, recur_nth, recur_month_weekday, recur_until, recur_count, type:type_id(name, color)";

type RawEvent = Omit<EventRow, "type_name" | "type_color"> & { type: { name: string; color: string } | null };
function toEventRow(r: RawEvent): EventRow {
  return { ...r, type_name: r.type?.name ?? null, type_color: r.type?.color ?? "#64748b" };
}

export async function getEventsBetween(supabase: SupabaseClient, fromStr: string, toStr: string): Promise<{ events: EventRow[]; overrides: Override[] }> {
  // 繰り返しのひな形は開始が窓より前でも拾う必要があるため、繰り返しは全件＋単発は窓内。
  const { data: ev } = await supabase.from("calendar_events").select(EV_SELECT).order("starts_at");
  const events = ((ev ?? []) as unknown as RawEvent[]).map(toEventRow);
  const ids = events.map((e) => e.id);
  let overrides: Override[] = [];
  if (ids.length) {
    const { data: ov } = await supabase
      .from("calendar_overrides")
      .select("event_id, occurrence_date, cancelled, new_starts_at, new_ends_at, new_location_text")
      .in("event_id", ids);
    overrides = (ov ?? []) as Override[];
  }
  return { events, overrides };
}

// ホームの小窓：今日の予定と次の予定
export type HomeAgenda = { today: Occurrence[]; next: Occurrence | null };
export async function getHomeAgenda(supabase: SupabaseClient): Promise<HomeAgenda> {
  const today = jstDateOf(new Date());
  const to = addDaysStr(today, 60);
  const { events, overrides } = await getEventsBetween(supabase, today, to);
  const occ = buildOccurrences(events, overrides, today, to);
  const todays = occ.filter((o) => o.occurrence_date === today);
  const next = occ.find((o) => o.occurrence_date > today) ?? null;
  return { today: todays, next };
}

export async function getEventTypes(supabase: SupabaseClient): Promise<EventType[]> {
  const { data } = await supabase.from("calendar_event_types").select("id, name, color").eq("is_active", true).order("sort_order");
  return (data ?? []) as EventType[];
}

// 予定の中身
export type Attachment = { id: string; kind: "file" | "link"; title: string; url: string | null; storage_path: string | null };
export type AttendanceRow = { person_id: string; name: string; status: "yes" | "no"; reason: string | null };
export type Roster = { yes: AttendanceRow[]; no: AttendanceRow[]; pending: { person_id: string; name: string }[] };
export type EventDetailData = {
  ev: EventRow;
  canManage: boolean;
  attachments: Attachment[];
  myAttendance: "yes" | "no" | null;
  roster: Roster | null;
  targetSummary: string[];
};
export type EventDetail = EventDetailData | null;

export async function getEventDetail(supabase: SupabaseClient, eventId: string, meId: string | null): Promise<EventDetail> {
  const { data } = await supabase.from("calendar_events").select(EV_SELECT).eq("id", eventId).maybeSingle();
  if (!data) return null;
  const ev = toEventRow(data as unknown as RawEvent);
  const [{ data: isMas }, { data: att }, { data: myAtt }, { data: tgs }] = await Promise.all([
    supabase.rpc("can_manage_calendar"),
    supabase.from("calendar_attachments").select("id, kind, title, url, storage_path").eq("event_id", eventId).order("created_at"),
    meId ? supabase.from("calendar_attendance").select("status").eq("event_id", eventId).eq("person_id", meId).order("occurrence_date", { ascending: false }).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("calendar_targets").select("kind, ref_id, role_code, at_least").eq("event_id", eventId),
  ]);
  const canManage = isMas === true;

  // 出欠一覧（本部・作成者だけが全員分を読める＝RLS。対象者の名簿は関数で）
  let roster: Roster | null = null;
  if (canManage) {
    const [{ data: rows }, { data: people }] = await Promise.all([
      supabase.from("calendar_attendance").select("person_id, status, reason, people:person_id(display_name)").eq("event_id", eventId),
      supabase.rpc("calendar_target_people", { p_event: eventId }),
    ]);
    const ans = new Map<string, { status: "yes" | "no"; reason: string | null; name: string }>();
    for (const r of (rows ?? []) as unknown as { person_id: string; status: "yes" | "no"; reason: string | null; people: { display_name: string } | null }[]) {
      ans.set(r.person_id, { status: r.status, reason: r.reason, name: r.people?.display_name ?? "" });
    }
    const targetIds = ((people ?? []) as { id?: string }[] | string[]).map((p) => (typeof p === "string" ? p : p.id!)).filter(Boolean) as string[];
    // 名前を引く
    const names = new Map<string, string>();
    if (targetIds.length) {
      const { data: ps } = await supabase.from("people").select("id, display_name").in("id", targetIds);
      for (const p of (ps ?? []) as { id: string; display_name: string }[]) names.set(p.id, p.display_name);
    }
    const yes: AttendanceRow[] = [], no: AttendanceRow[] = [], pending: { person_id: string; name: string }[] = [];
    for (const id of targetIds) {
      const a = ans.get(id);
      const name = names.get(id) ?? a?.name ?? "";
      if (!a) pending.push({ person_id: id, name });
      else if (a.status === "yes") yes.push({ person_id: id, name, status: "yes", reason: a.reason });
      else no.push({ person_id: id, name, status: "no", reason: a.reason });
    }
    roster = { yes, no, pending };
  }

  const targetSummary = summarizeTargets((tgs ?? []) as TargetRaw[]);

  return {
    ev, canManage,
    attachments: (att ?? []) as Attachment[],
    myAttendance: (myAtt as { status: "yes" | "no" } | null)?.status ?? null,
    roster, targetSummary,
  };
}

type TargetRaw = { kind: string; ref_id: string | null; role_code: string | null; at_least: boolean };
const ROLE_LABEL: Record<string, string> = { MAS: "本部", AREA: "エリア長", LEA: "店長", MEM: "社員", PART: "アルバイト", FC: "FC" };
function summarizeTargets(tgs: TargetRaw[]): string[] {
  return tgs.map((t) => {
    if (t.kind === "all") return "全員";
    if (t.kind === "role") return `${ROLE_LABEL[t.role_code ?? ""] ?? "役職"}${t.at_least ? "以上" : ""}`;
    if (t.kind === "store") return "店舗";
    if (t.kind === "area") return "エリア";
    if (t.kind === "department") return "部署";
    if (t.kind === "rank") return `ランク${t.at_least ? "以上" : ""}`;
    if (t.kind === "person") return "個人";
    return t.kind;
  });
}

// ---- 作る側の選択肢（対象を選ぶため） ----
export type TargetOptions = {
  canManage: boolean;
  types: EventType[];
  stores: { id: string; name: string }[];
  areas: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  ranks: { id: string; name: string }[];
  people: { id: string; name: string }[];
};
export async function getTargetOptions(supabase: SupabaseClient): Promise<TargetOptions> {
  const { data: isMas } = await supabase.rpc("can_manage_calendar");
  if (isMas === true) await supabase.rpc("calendar_seed_default_types").then(() => {}, () => {});
  const [types, { data: stores }, { data: areas }, { data: depts }, { data: ranks }, { data: people }] = await Promise.all([
    getEventTypes(supabase),
    supabase.from("stores").select("id, name").neq("status", "closed").order("name"),
    supabase.from("areas").select("id, name").order("name"),
    supabase.from("departments").select("id, name").order("sort_order"),
    supabase.from("ranks").select("id, name").order("sort_order"),
    supabase.from("people").select("id, display_name").order("employee_code"),
  ]);
  return {
    canManage: isMas === true,
    types,
    stores: (stores ?? []) as { id: string; name: string }[],
    areas: (areas ?? []) as { id: string; name: string }[],
    departments: (depts ?? []) as { id: string; name: string }[],
    ranks: (ranks ?? []) as { id: string; name: string }[],
    people: ((people ?? []) as { id: string; display_name: string }[]).map((p) => ({ id: p.id, name: p.display_name })),
  };
}

// iCal の状態（本人の購読が有効か）
export async function getIcalActive(supabase: SupabaseClient, meId: string): Promise<boolean> {
  const { data } = await supabase.from("calendar_ical_tokens").select("id").eq("person_id", meId).is("revoked_at", null).limit(1);
  return (data ?? []).length > 0;
}
