import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { shiftPeriodFor } from "@/lib/shifts";
import ShiftSubmit, { type DayRow, type AskRow } from "@/components/shift/ShiftSubmit";
import StoreShiftSettings, { type Settings } from "@/components/shift/StoreShiftSettings";
import CompanyRuleEditor from "@/components/shift/CompanyRuleEditor";
import ShiftPeriodCard from "@/components/shift/ShiftPeriodCard";
import InviteActions from "@/components/people/InviteActions";

export const dynamic = "force-dynamic";

// シフト：店長以上は「シフトの管理」、アルバイト・社員は自分の提出・シフト。
export default async function ShiftPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "shifts") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">シフトはまだ使えません。</div>;
  }
  const me = await getMe(supabase);
  if (!me) return <div className="mx-auto max-w-md p-6 text-white/80">ログインしてください。</div>;

  // 店長・SV・本部は「シフトの管理」画面
  const mgrStores = await getViewableStores(supabase);
  if (mgrStores.length > 0) {
    const selected = mgrStores.find((s) => s.id === sp.s) ?? mgrStores[0];
    const sid = selected.id;
    const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: sid });
    if (canManage === true) return await hub(supabase, sid, selected.name, mgrStores, states);
  }

  const { data: asg } = await supabase.from("assignments").select("store_id, stores(name)").eq("person_id", me.id).is("end_on", null).limit(1).maybeSingle();
  const storeId = (asg?.store_id as string | undefined) ?? null;
  const storeName = ((asg?.stores as unknown as { name: string } | null)?.name) ?? "お店";
  if (!storeId) return <div className="mx-auto max-w-md p-6 text-white/80">所属している店舗がありません。店長にご確認ください。</div>;

  // 店長以上は作成画面（②希望の確認・③半月の表）・店の設定へ行ける
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  // 店ごとのスイッチ：この店が use_shifts オフなら、シフト機能は出さない（らくしふのまま）。店長には店の設定への入口を出す。
  const { data: sss } = await supabase.from("shift_store_setting").select("use_shifts").eq("store_id", storeId).maybeSingle();
  if ((sss?.use_shifts as boolean | undefined) !== true) {
    return (
      <div className="mx-auto max-w-md space-y-3 p-6 text-white/80">
        <p>このお店（{storeName}）はまだシフト機能を使っていません。いまはらくしふをご利用ください。</p>
        {canManage === true && <Link href={`/shift/settings?s=${storeId}`} className="inline-block rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">店の設定でオンにする</Link>}
      </div>
    );
  }
  // アルバイトの提出の時間ルールは「会社ごと」
  const { data: crRows } = await supabase.rpc("my_shift_company_rule");
  const cr = (Array.isArray(crRows) ? crRows[0] : crRows) as { part_rule_on: boolean; part_starts: number[]; part_end: number } | null;
  const partRule = cr?.part_rule_on ? { starts: cr.part_starts ?? [600, 630], end: cr.part_end ?? 1380 } : null;

  const { data: eh } = await supabase.from("employment_history").select("kind").eq("person_id", me.id).order("start_on", { ascending: false }).limit(1).maybeSingle();
  const isEmployee = (eh?.kind as string | undefined) === "employee";

  // 提出する期間：今日の半月。締切を過ぎていたら次の半月。
  const today = jstDate();
  let per = shiftPeriodFor(today);
  if (today > per.deadline) { // 次の半月
    const nextStart = new Date(per.end + "T00:00:00Z"); nextStart.setUTCDate(nextStart.getUTCDate() + 1);
    per = shiftPeriodFor(nextStart.toISOString().slice(0, 10));
  }

  // 提出する期間のID（提出状態用）
  const { data: periodRow } = await supabase.from("shift_periods").select("id").eq("store_id", storeId).eq("start_on", per.start).maybeSingle();
  const periodId = (periodRow?.id as string | undefined) ?? null;

  // 日ごとの件数（人数オーバー判定）・自分の希望・休み希望・お願い・確定シフト・提出状態・募集
  const [{ data: counts }, { data: myReq }, { data: dayOff }, { data: asks }, { data: confirmed }, { data: stores }, { data: subRow }, { data: wants }] = await Promise.all([
    supabase.rpc("shift_day_counts", { p_store: storeId, p_start: per.start, p_end: per.end }),
    supabase.from("shift_requests").select("business_date, start_min, end_min, memo, help_ok, help_stores").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_day_off").select("business_date").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_asks").select("id, business_date, start_min, end_min, message, status").eq("person_id", me.id).eq("status", "sent").order("business_date"),
    supabase.from("shifts").select("business_date, segments, by_request").eq("store_id", storeId).eq("person_id", me.id).gte("business_date", today).order("business_date"),
    supabase.from("stores").select("id, name").neq("id", storeId).neq("status", "closed").order("name"),
    periodId ? supabase.from("shift_submissions").select("status").eq("period_id", periodId).eq("person_id", me.id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("shift_wants").select("id, business_date, start_min, end_min, count, message").eq("store_id", storeId).eq("status", "open").gte("business_date", per.start).lte("business_date", per.end).order("business_date"),
  ]);
  // お店のシフト（公開済みだけ・RLSで絞られる）・自分のヘルプ（よその店へ行く日）
  const [{ data: storeShifts }, { data: myHelp }] = await Promise.all([
    supabase.from("shifts").select("business_date, person_id, segments, work, by_request, people(display_name)").eq("store_id", storeId).gte("business_date", today).order("business_date"),
    supabase.from("labor_help").select("business_date, segments, to_store, stores:to_store(name)").eq("person_id", me.id).gte("business_date", today).order("business_date"),
  ]);
  const storeDays = Object.values(((storeShifts ?? []) as unknown as { business_date: string; person_id: string | null; segments: { start: number; end: number }[]; work: string; by_request: boolean; people: { display_name: string } | null }[])
    .reduce((acc, s) => { const d = s.business_date.slice(0, 10); (acc[d] ??= { date: d, rows: [] }).rows.push({ name: s.people?.display_name ?? "—", segs: s.segments ?? [], work: s.work, byRequest: s.by_request }); return acc; }, {} as Record<string, { date: string; rows: { name: string; segs: { start: number; end: number }[]; work: string; byRequest: boolean }[] }>))
    .sort((a, b) => a.date.localeCompare(b.date));
  const myHelpDays = ((myHelp ?? []) as unknown as { business_date: string; segments: { start: number; end: number }[]; to_store: string; stores: { name: string } | null }[])
    .map((h) => ({ date: h.business_date.slice(0, 10), segs: h.segments ?? [], storeName: h.stores?.name ?? "よその店" }));
  const submitStatus = ((subRow as { status?: string } | null)?.status) ?? "todo";
  const wantRows = ((wants ?? []) as { id: string; business_date: string; start_min: number; end_min: number; count: number; message: string | null }[])
    .map((w) => ({ id: w.id, date: w.business_date.slice(0, 10), start: w.start_min, end: w.end_min, count: w.count, message: w.message ?? "" }));

  const cmap = new Map(((counts ?? []) as { business_date: string; lunch: number; dinner: number; need_lunch: number; need_dinner: number }[]).map((c) => [c.business_date.slice(0, 10), c]));
  const rmap = new Map(((myReq ?? []) as { business_date: string; start_min: number; end_min: number; memo: string | null; help_ok: boolean; help_stores: string[] }[]).map((r) => [r.business_date.slice(0, 10), r]));
  const days: DayRow[] = [];
  const d0 = new Date(per.start + "T00:00:00Z"); const dEnd = new Date(per.end + "T00:00:00Z");
  for (let d = new Date(d0); d <= dEnd; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = d.toISOString().slice(0, 10); const c = cmap.get(ds);
    const r = rmap.get(ds);
    days.push({
      date: ds, dow: d.getUTCDay(),
      lunchOver: !!c && c.need_lunch > 0 && c.lunch > c.need_lunch,
      dinnerOver: !!c && c.need_dinner > 0 && c.dinner > c.need_dinner,
      req: r ? { start: r.start_min, end: r.end_min, memo: r.memo ?? "", helpOk: r.help_ok, helpStores: r.help_stores ?? [] } : null,
      dayOff: ((dayOff ?? []) as { business_date: string }[]).some((x) => x.business_date.slice(0, 10) === ds),
    });
  }
  const askRows: AskRow[] = ((asks ?? []) as { id: string; business_date: string; start_min: number | null; end_min: number | null; message: string | null; status: string }[])
    .map((a) => ({ id: a.id, date: a.business_date.slice(0, 10), start: a.start_min, end: a.end_min, message: a.message ?? "" }));
  const confirmedDays = ((confirmed ?? []) as { business_date: string; segments: { start: number; end: number }[]; by_request: boolean }[]).map((c) => ({ date: c.business_date.slice(0, 10), segments: c.segments ?? [], byRequest: c.by_request }));

  return (
    <div className="mx-auto w-full max-w-md px-4 pb-28 pt-4">
      <div className="flex items-center gap-2"><Link href="/" className="text-sm text-white/60">‹ ホーム</Link><h1 className="text-xl font-bold text-white">シフト（{storeName}）</h1></div>
      {canManage === true && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href={`/shift/manage?s=${storeId}`} className="rounded-lg border border-white/20 bg-black/25 px-3 py-1.5 text-sm text-white/85">希望の確認</Link>
          <Link href={`/shift/build?s=${storeId}`} className="rounded-lg border border-white/20 bg-black/25 px-3 py-1.5 text-sm text-white/85">シフトを作る（半月の表）</Link>
          <Link href={`/shift/settings?s=${storeId}`} className="rounded-lg border border-white/20 bg-black/25 px-3 py-1.5 text-sm text-white/85">店の設定</Link>
        </div>
      )}
      <ShiftSubmit
        storeId={storeId} personId={me.id} isEmployee={isEmployee}
        periodStart={per.start} periodEnd={per.end} deadline={per.deadline} today={today}
        days={days} asks={askRows} confirmed={confirmedDays}
        otherStores={((stores ?? []) as { id: string; name: string }[])}
        partRule={partRule} submitStatus={submitStatus} wants={wantRows}
        storeDays={storeDays} myHelp={myHelpDays}
      />
    </div>
  );
}

// 店長以上：シフトの管理（店を選ぶ・状態・今の半月＋締切変更・スタッフ登録・設定・会社ルール）
async function hub(
  supabase: Awaited<ReturnType<typeof createClient>>,
  storeId: string, storeName: string,
  stores: { id: string; name: string }[],
  states: Awaited<ReturnType<typeof featureStates>>,
) {
  const timecardOn = stateOf(states, "timecard") === "available";
  const today = jstDate();
  const per = shiftPeriodFor(today);
  const nextStart = (() => { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); return n.toISOString().slice(0, 10); })();
  const ids = stores.map((s) => s.id);

  const [{ data: row }, { data: needRows }, { data: crRows }, isMas, { data: periodRow }, { data: nextRow }, { data: roster }, { data: allSet }, { data: allPer }] = await Promise.all([
    supabase.from("shift_store_setting").select("lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard").eq("store_id", storeId).maybeSingle(),
    supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
    supabase.rpc("my_shift_company_rule"),
    getIsMas(supabase),
    supabase.from("shift_periods").select("id, status, submit_deadline, start_on, end_on").eq("store_id", storeId).eq("start_on", per.start).maybeSingle(),
    supabase.from("shift_periods").select("id").eq("store_id", storeId).eq("start_on", nextStart).maybeSingle(),
    supabase.from("assignments").select("person_id, people(id, display_name, employee_code, auth_user_id, employment_status)").eq("store_id", storeId).is("end_on", null),
    supabase.from("shift_store_setting").select("store_id, use_shifts").in("store_id", ids),
    supabase.from("shift_periods").select("store_id, submit_deadline").in("store_id", ids).eq("start_on", per.start),
  ]);

  const nmap: Record<string, number> = {};
  for (const n of (needRows ?? []) as { dow_kind: string; slot: string; need_count: number }[]) nmap[`${n.dow_kind}:${n.slot}`] = n.need_count;
  const settings: Settings = {
    lunchStart: (row?.lunch_start as number) ?? 660, lunchEnd: (row?.lunch_end as number) ?? 840,
    dinnerStart: (row?.dinner_start as number) ?? 1080, dinnerEnd: (row?.dinner_end as number) ?? 1380,
    deadlineADay: (row?.deadline_a_day as number) ?? 20, deadlineBDay: (row?.deadline_b_day as number) ?? 5,
    useShifts: (row?.use_shifts as boolean) ?? false, useTimecard: (row?.use_timecard as boolean) ?? false,
    needWeekdayLunch: nmap["weekday:lunch"] ?? 0, needWeekdayDinner: nmap["weekday:dinner"] ?? 0,
    needHolidayLunch: nmap["holiday:lunch"] ?? 0, needHolidayDinner: nmap["holiday:dinner"] ?? 0,
  };
  const cr = (Array.isArray(crRows) ? crRows[0] : crRows) as { part_rule_on: boolean; part_starts: number[]; part_end: number } | null;
  const companyRule = { on: cr?.part_rule_on ?? false, starts: cr?.part_starts ?? [600, 630], end: cr?.part_end ?? 1380 };

  const useShiftsMap = new Map(((allSet ?? []) as { store_id: string; use_shifts: boolean }[]).map((x) => [x.store_id, x.use_shifts]));
  const deadlineMap = new Map(((allPer ?? []) as { store_id: string; submit_deadline: string | null }[]).map((x) => [x.store_id, x.submit_deadline]));

  const pid = (periodRow?.id as string | undefined) ?? null;
  // 提出状況
  let submitted = 0, members = 0;
  if (pid) {
    const { data: ss } = await supabase.rpc("shift_submission_status", { p_store: storeId, p_period: pid });
    const list = (ss ?? []) as { status: string }[];
    members = list.length; submitted = list.filter((r) => r.status === "submitted" || r.status === "none").length;
  }

  // スタッフの登録
  type P = { id: string; display_name: string; employee_code: string | null; auth_user_id: string | null; employment_status: string };
  const people = ((roster ?? []) as unknown as { people: P | null }[]).map((a) => a.people).filter((p): p is P => !!p && p.employment_status === "active");
  const partSet = new Set<string>();
  if (people.length > 0) {
    const { data: pg } = await supabase.from("role_grants").select("person_id").eq("role", "PART").is("end_on", null).in("person_id", people.map((p) => p.id));
    for (const g of (pg ?? []) as { person_id: string }[]) partSet.add(g.person_id);
  }
  const registered = people.filter((p) => p.auth_user_id);
  const notReg = people.filter((p) => !p.auth_user_id);
  const invSet = new Set<string>();
  if (notReg.length > 0) {
    const { data: inv } = await supabase.from("registration_invites").select("person_id").eq("status", "active").in("person_id", notReg.map((p) => p.id));
    for (const i of (inv ?? []) as { person_id: string }[]) invSet.add(i.person_id);
  }
  const nStaff = registered.filter((p) => !partSet.has(p.id)).length, nPart = registered.filter((p) => partSet.has(p.id)).length;

  const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  const panel = "rounded-2xl border border-white/12 bg-black/25 p-3 backdrop-blur-md";

  return (
    <div className="mx-auto w-full max-w-md px-4 pb-28 pt-4">
      <div className="flex items-center gap-2"><Link href="/" className="text-sm text-white/60">‹ ホーム</Link><h1 className="text-xl font-bold text-white">シフトの管理</h1></div>

      {/* 店を選ぶ */}
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => {
            const dl = deadlineMap.get(s.id); const rem = dl ? Math.ceil((new Date(dl + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86400000) : null;
            return <Link key={s.id} href={`/shift?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-amber-400 text-black font-bold" : "border border-white/15 bg-black/25 text-white/80"}`}>
              {useShiftsMap.get(s.id) ? "● " : ""}{s.name}{rem != null && rem >= 0 && rem <= 3 ? `（締切あと${rem}日）` : ""}
            </Link>;
          })}
        </div>
      )}
      <p className="mt-2 text-sm font-bold text-white">{storeName}</p>

      <div className="mt-2 space-y-4">
        <ShiftPeriodCard storeId={storeId} today={today}
          period={periodRow ? { id: pid, status: (periodRow.status as string) ?? "collecting", start: (periodRow.start_on as string), end: (periodRow.end_on as string), deadline: (periodRow.submit_deadline as string | null) } : null}
          submitted={submitted} members={members} nextExists={!!nextRow} nextStart={nextStart} />

        {/* スタッフの登録 */}
        <section className={panel}>
          <p className="text-sm font-bold text-white">スタッフの登録</p>
          <p className="mt-0.5 text-sm text-white/85">DO&rsquo;reS に登録 {registered.length}/{people.length}人（社員{nStaff}・アルバイト{nPart}）</p>
          <p className="mt-0.5 text-[11px] text-white/45">登録していない人には、シフトの画面も通知も届きません。</p>
          {notReg.length > 0 && (
            <ul className="mt-2 space-y-1">
              {notReg.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-1 border-t border-white/8 pt-1">
                  <span className="text-sm text-white/85">{p.display_name}<span className="ml-1 text-[10px] text-white/45">{partSet.has(p.id) ? "ア" : "社"}</span></span>
                  <InviteActions personId={p.id} personName={p.display_name} hasActiveInvite={invSet.has(p.id)} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 必要人数・時間帯・締切のきまり・スイッチ（店の設定と同じ部品） */}
        <StoreShiftSettings storeId={storeId} shiftsOn={true} timecardOn={timecardOn} initial={settings} />

        {/* 会社ぜんたい（本部だけ編集） */}
        <CompanyRuleEditor canEdit={isMas} initial={companyRule} />

        <p className="text-center text-[11px] text-white/40">※ 店舗ページの「店の設定」からも同じ設定に行けます（{md(per.start)}〜）</p>
      </div>
    </div>
  );
}
