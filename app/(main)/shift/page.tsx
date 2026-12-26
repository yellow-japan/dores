import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { shiftPeriodFor } from "@/lib/shifts";
import ShiftSubmit, { type DayRow, type AskRow, type ConfirmedDay } from "@/components/shift/ShiftSubmit";

export const dynamic = "force-dynamic";

// シフト：店長以上は「シフトの管理」、アルバイト・社員は自分の提出・シフト。
export default async function ShiftPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "shifts") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフトはまだ使えません。</div>;
  }
  const me = await getMe(supabase);
  if (!me) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">ログインしてください。</div>;

  // 店長・SV・本部は、押したらすぐ③作成画面へ（これから作る半月＝今日より後でまだ公開していないいちばん早い半月。無ければ③が自動でつくる）。
  const mgrStores = await getViewableStores(supabase);
  if (mgrStores.length > 0) {
    const selected = mgrStores.find((s) => s.id === sp.s) ?? mgrStores[0];
    const sid = selected.id;
    const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: sid });
    if (canManage === true) {
      let half = shiftPeriodFor(jstDate());
      for (let i = 0; i < 3; i++) {
        const { data: pr } = await supabase.from("shift_periods").select("status").eq("store_id", sid).eq("start_on", half.start).maybeSingle();
        const st = pr?.status as string | undefined;
        if (!st || (st !== "published" && st !== "locked")) break;
        const n = new Date(half.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); half = shiftPeriodFor(n.toISOString().slice(0, 10));
      }
      redirect(`/shift/build?s=${sid}&p=${half.start}`);
    }
  }

  // 予約の自動反映（冪等。日付が来た所属変更をここでも反映）
  await supabase.rpc("apply_part_transfers");

  // 提出する期間：今日の半月。締切を過ぎていたら次の半月。
  const today = jstDate();
  let per = shiftPeriodFor(today);
  if (today > per.deadline) { // 次の半月
    const nextStart = new Date(per.end + "T00:00:00Z"); nextStart.setUTCDate(nextStart.getUTCDate() + 1);
    per = shiftPeriodFor(nextStart.toISOString().slice(0, 10));
  }

  // 提出の計画：日ごとにどの店へ出すか（予約つきの所属変更に対応）
  const { data: planRows } = await supabase.rpc("shift_submit_plan", { p_person: me.id, p_start: per.start, p_end: per.end });
  const plan = ((planRows ?? []) as { business_date: string; store_id: string | null; store_name: string | null; uses_shifts: boolean }[])
    .map((r) => ({ date: r.business_date.slice(0, 10), storeId: r.store_id, storeName: r.store_name ?? "お店", uses: r.uses_shifts }));
  const firstDay = plan[0] ?? null;
  const storeId = firstDay?.storeId ?? null;
  const storeName = firstDay?.storeName ?? "お店";
  if (!storeId) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">所属している店舗がありません。店長にご確認ください。</div>;

  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });

  // どの日もシフト未使用なら、シフト機能は出さない（らくしふのまま）。店長には設定への入口。
  if (!plan.some((p) => p.uses)) {
    return (
      <div className="mx-auto mt-2 max-w-md space-y-3 rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
        <p>このお店（{storeName}）はまだシフト機能を使っていません。いまはらくしふをご利用ください。</p>
        {canManage === true && <Link href={`/shift/settings?s=${storeId}`} className="inline-block rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white">店の設定でオンにする</Link>}
      </div>
    );
  }

  // 1日ごとの提出先・この半月に関わる店（シフト使用）
  const dayStore: Record<string, { id: string; name: string }> = {};
  for (const p of plan) if (p.storeId && p.uses) dayStore[p.date] = { id: p.storeId, name: p.storeName };
  const distinctStores = [...new Map(plan.filter((p) => p.storeId && p.uses).map((p) => [p.storeId!, { id: p.storeId!, name: p.storeName }])).values()];
  const split = distinctStores.length > 1;
  const primary = { id: storeId, name: storeName };

  // 所属変更の予約（提出先の案内バンド用）
  const { data: ptRow } = await supabase.rpc("pending_transfer", { p_person: me.id });
  const pt = ptRow as { to: string; to_name: string; from: string | null; on: string; uses_shifts: boolean } | null;
  const transferBand = pt && pt.uses_shifts && pt.on <= per.end
    ? { toName: pt.to_name, on: pt.on.slice(0, 10), splitDate: pt.on.slice(0, 10) > per.start ? pt.on.slice(0, 10) : null }
    : null;

  // アルバイトの提出の時間ルールは「会社ごと」
  const { data: crRows } = await supabase.rpc("my_shift_company_rule");
  const cr = (Array.isArray(crRows) ? crRows[0] : crRows) as { part_rule_on: boolean; part_starts: number[]; part_end: number } | null;
  const partRule = cr?.part_rule_on ? { starts: cr.part_starts ?? [600, 630], end: cr.part_end ?? 1380 } : null;

  const { data: eh } = await supabase.from("employment_history").select("kind").eq("person_id", me.id).order("start_on", { ascending: false }).limit(1).maybeSingle();
  const isEmployee = (eh?.kind as string | undefined) === "employee";

  // 提出状態：関わる店ごとの shift_submissions（一番おくれている状態を全体の状態にする）
  const periodByStore = new Map<string, string>();
  const subByStore = new Map<string, string>();
  await Promise.all(distinctStores.map(async (s) => {
    const { data: pr } = await supabase.from("shift_periods").select("id").eq("store_id", s.id).eq("start_on", per.start).maybeSingle();
    const pid = (pr?.id as string | undefined) ?? null;
    if (pid) {
      periodByStore.set(s.id, pid);
      const { data: sub } = await supabase.from("shift_submissions").select("status").eq("period_id", pid).eq("person_id", me.id).maybeSingle();
      subByStore.set(s.id, ((sub as { status?: string } | null)?.status) ?? "todo");
    } else subByStore.set(s.id, "todo");
  }));
  const rank = (s: string) => (s === "todo" ? 0 : s === "draft" ? 1 : 2); // 小さいほど未完
  const submitStatus = distinctStores.map((s) => subByStore.get(s.id) ?? "todo").sort((a, b) => rank(a) - rank(b))[0] ?? "todo";

  // 日ごとの件数（人数オーバー）：関わる店ごとに取り、日付→その日の店の件数に割り当てる
  const countsByStore = new Map<string, Map<string, { lunch: number; dinner: number; need_lunch: number; need_dinner: number }>>();
  await Promise.all(distinctStores.map(async (s) => {
    const { data: counts } = await supabase.rpc("shift_day_counts", { p_store: s.id, p_start: per.start, p_end: per.end });
    countsByStore.set(s.id, new Map(((counts ?? []) as { business_date: string; lunch: number; dinner: number; need_lunch: number; need_dinner: number }[]).map((c) => [c.business_date.slice(0, 10), c])));
  }));

  // 自分の希望・休み希望・お願い・確定シフト（人で絞る＝店またぎでも拾う）・募集（提出先ごと）・お店のシフト
  const [{ data: myReq }, { data: dayOff }, { data: asks }, { data: confirmed }, { data: stores }, { data: wants }, { data: storeShifts }, { data: myHelp }] = await Promise.all([
    supabase.from("shift_requests").select("business_date, start_min, end_min, memo, help_ok, help_stores").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_day_off").select("business_date").eq("person_id", me.id).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_asks").select("id, business_date, start_min, end_min, message, status").eq("person_id", me.id).eq("status", "sent").order("business_date"),
    supabase.from("shifts").select("business_date, segments, work, by_request, stores:store_id(name)").eq("person_id", me.id).gte("business_date", today).order("business_date"),
    supabase.from("stores").select("id, name").neq("id", storeId).neq("status", "closed").order("name"),
    supabase.from("shift_wants").select("id, business_date, start_min, end_min, count, message").in("store_id", distinctStores.map((s) => s.id)).eq("status", "open").gte("business_date", per.start).lte("business_date", per.end).order("business_date"),
    supabase.from("shifts").select("business_date, person_id, segments, work, by_request, people(display_name)").eq("store_id", storeId).gte("business_date", today).order("business_date"),
    supabase.from("labor_help").select("business_date, segments, to_store, stores:to_store(name)").eq("person_id", me.id).gte("business_date", today).order("business_date"),
  ]);
  const storeDays = Object.values(((storeShifts ?? []) as unknown as { business_date: string; person_id: string | null; segments: { start: number; end: number }[]; work: string; by_request: boolean; people: { display_name: string } | null }[])
    .reduce((acc, s) => { const d = s.business_date.slice(0, 10); (acc[d] ??= { date: d, rows: [] }).rows.push({ name: s.people?.display_name ?? "—", segs: s.segments ?? [], work: s.work, byRequest: s.by_request }); return acc; }, {} as Record<string, { date: string; rows: { name: string; segs: { start: number; end: number }[]; work: string; byRequest: boolean }[] }>))
    .sort((a, b) => a.date.localeCompare(b.date));
  const wantRows = ((wants ?? []) as { id: string; business_date: string; start_min: number; end_min: number; count: number; message: string | null }[])
    .map((w) => ({ id: w.id, date: w.business_date.slice(0, 10), start: w.start_min, end: w.end_min, count: w.count, message: w.message ?? "" }));

  const rmap = new Map(((myReq ?? []) as { business_date: string; start_min: number; end_min: number; memo: string | null; help_ok: boolean; help_stores: string[] }[]).map((r) => [r.business_date.slice(0, 10), r]));
  const days: DayRow[] = [];
  const d0 = new Date(per.start + "T00:00:00Z"); const dEnd = new Date(per.end + "T00:00:00Z");
  for (let d = new Date(d0); d <= dEnd; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = d.toISOString().slice(0, 10);
    const sid = dayStore[ds]?.id ?? storeId;
    const c = countsByStore.get(sid)?.get(ds);
    const r = rmap.get(ds);
    days.push({
      date: ds, dow: d.getUTCDay(),
      lunchOver: !!c && c.need_lunch > 0 && c.lunch > c.need_lunch,
      dinnerOver: !!c && c.need_dinner > 0 && c.dinner > c.need_dinner,
      req: r ? { start: r.start_min, end: r.end_min, memo: r.memo ?? "", helpOk: r.help_ok, helpStores: r.help_stores ?? [] } : null,
      dayOff: ((dayOff ?? []) as { business_date: string }[]).some((x) => x.business_date.slice(0, 10) === ds),
      store: split && dayStore[ds] ? { id: dayStore[ds].id, name: dayStore[ds].name } : undefined,
    });
  }
  const askRows: AskRow[] = ((asks ?? []) as { id: string; business_date: string; start_min: number | null; end_min: number | null; message: string | null; status: string }[])
    .map((a) => ({ id: a.id, date: a.business_date.slice(0, 10), start: a.start_min, end: a.end_min, message: a.message ?? "" }));
  // 次の出勤：1日に複数のコマ（MTG＋営業・ヘルプ）を日ごとにまとめて、時間の順に全部出す
  const { data: wtRows } = await supabase.rpc("my_shift_work_types");
  const workLabel = new Map(((wtRows ?? []) as { key: string; label: string }[]).map((w) => [w.key, w.label]));
  const byDate = new Map<string, ConfirmedDay>();
  const dayOf = (d: string) => byDate.get(d) ?? byDate.set(d, { date: d, parts: [], byRequest: false }).get(d)!;
  for (const c of (confirmed ?? []) as unknown as { business_date: string; segments: { start: number; end: number }[]; work: string; by_request: boolean; stores: { name: string } | null }[]) {
    const day = dayOf(c.business_date.slice(0, 10)); if (c.by_request) day.byRequest = true;
    for (const s of c.segments ?? []) day.parts.push({ start: s.start, end: s.end, label: c.work === "store" ? "営業" : workLabel.get(c.work) ?? c.work, storeName: c.stores?.name ?? storeName, help: false });
  }
  for (const h of (myHelp ?? []) as unknown as { business_date: string; segments: { start: number; end: number }[]; stores: { name: string } | null }[]) {
    const day = dayOf(h.business_date.slice(0, 10));
    for (const s of h.segments ?? []) day.parts.push({ start: s.start, end: s.end, label: "ヘルプ", storeName: h.stores?.name ?? "よその店", help: true });
  }
  const confirmedDays = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of confirmedDays) d.parts.sort((a, b) => a.start - b.start);

  return (
    <div className="mx-auto w-full max-w-md px-4 pb-28 pt-4">
      <div className="flex items-center gap-2"><Link href="/" className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ ホーム</Link><h1 className="dores-title-cream text-xl font-bold text-ink">シフト（{storeName}）</h1></div>
      {canManage === true && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href={`/shift/manage?s=${storeId}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink">希望の確認</Link>
          <Link href={`/shift/build?s=${storeId}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink">シフトを作る（半月の表）</Link>
          <Link href={`/shift/settings?s=${storeId}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink">店の設定</Link>
        </div>
      )}
      <ShiftSubmit
        storeId={storeId} storeName={storeName} personId={me.id} isEmployee={isEmployee}
        periodStart={per.start} periodEnd={per.end} deadline={per.deadline} today={today}
        days={days} asks={askRows} confirmed={confirmedDays}
        otherStores={((stores ?? []) as { id: string; name: string }[])}
        partRule={partRule} submitStatus={submitStatus} wants={wantRows}
        storeDays={storeDays}
        submitStores={distinctStores} split={split} transferBand={transferBand}
      />
    </div>
  );
}
