import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { shiftPeriodFor } from "@/lib/shifts";
import ShiftHalfTable, { type HPerson, type HDay } from "@/components/shift/ShiftHalfTable";

export const dynamic = "force-dynamic";

// 店長：③半月の表（人×日）。全体を見て、日を押すと④（/labor の日画面）で組む。公開もここから。
export default async function ShiftBuildPage({ searchParams }: { searchParams: Promise<{ s?: string; p?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "shifts") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">シフトはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  const editable = canManage === true;

  // 期間：指定（p=YYYY-MM-DD の開始日）／なければ今日の半月。締切を過ぎていたら次の半月。
  const today = jstDate();
  let per = sp.p && /^\d{4}-\d{2}-\d{2}$/.test(sp.p) ? shiftPeriodFor(sp.p) : shiftPeriodFor(today);
  if (!sp.p && today > per.deadline) { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); per = shiftPeriodFor(n.toISOString().slice(0, 10)); }

  // 期間が無ければ作る（組める人だけ）
  if (editable) await supabase.rpc("shift_period_ensure", { p_store: storeId, p_date: per.start });

  const [{ data: periodRow }, { data: asg }, { data: shifts }, { data: reqs }, { data: offs }, { data: counts }, { data: helpRows }] = await Promise.all([
    supabase.from("shift_periods").select("id, status").eq("store_id", storeId).eq("start_on", per.start).maybeSingle(),
    supabase.from("assignments").select("person_id, people(display_name)").eq("store_id", storeId).is("end_on", null),
    supabase.from("shifts").select("person_id, name, business_date, segments, work, by_request").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_requests").select("person_id, business_date, start_min, end_min, people(display_name)").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_day_off").select("person_id, business_date, people(display_name)").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.rpc("shift_day_counts", { p_store: storeId, p_start: per.start, p_end: per.end }),
    supabase.from("labor_help").select("person_id, name, business_date, segments, from_store, to_store").gte("business_date", per.start).lte("business_date", per.end).or(`from_store.eq.${storeId},to_store.eq.${storeId}`),
  ]);

  // 区分（アルバイト）の人
  const roster = ((asg ?? []) as unknown as { person_id: string; people: { display_name: string } | null }[]);
  const rosterIds = roster.map((a) => a.person_id);
  const partSet = new Set<string>();
  if (rosterIds.length > 0) {
    const { data: pg } = await supabase.from("role_grants").select("person_id").eq("role", "PART").is("end_on", null).in("person_id", rosterIds);
    for (const g of (pg ?? []) as { person_id: string }[]) partSet.add(g.person_id);
  }
  // 18歳未満の印（年齢は出さない）
  const minorSet = new Set<string>();
  if (editable) { const { data: mn } = await supabase.rpc("shift_minors", { p_store: storeId }); for (const m of (mn ?? []) as { person_id: string }[]) minorSet.add(m.person_id); }

  const dur = (segs: { start: number; end: number }[]) => (segs ?? []).reduce((a, s) => a + (s.end - s.start), 0);
  // 人の集合（名簿＋シフト／希望／ヘルプに出てくる人）
  const nameById = new Map<string, string>();
  for (const a of roster) nameById.set(a.person_id, a.people?.display_name ?? "（名前なし）");
  type ShiftRow = { person_id: string | null; name: string; business_date: string; segments: { start: number; end: number }[]; work: string; by_request: boolean };
  type ReqRow = { person_id: string; business_date: string; start_min: number; end_min: number; people: { display_name: string } | null };
  type OffRow = { person_id: string; business_date: string; people: { display_name: string } | null };
  type HelpRow = { person_id: string | null; name: string; business_date: string; segments: { start: number; end: number }[]; from_store: string; to_store: string };
  const shRows = (shifts ?? []) as ShiftRow[];
  const rqRows = (reqs ?? []) as unknown as ReqRow[];
  const ofRows = (offs ?? []) as unknown as OffRow[];
  const hpRows = (helpRows ?? []) as HelpRow[];
  for (const r of rqRows) if (r.people?.display_name) nameById.set(r.person_id, r.people.display_name);
  for (const r of ofRows) if (r.people?.display_name) nameById.set(r.person_id, r.people.display_name);

  // 行の並び：名簿 → それ以外（ヘルプで来た人など）。キーは person_id、無ければ name。
  const order: { key: string; personId: string | null; name: string; part: boolean }[] = [];
  const seen = new Set<string>();
  const addP = (personId: string | null, name: string) => {
    const key = personId ?? "n:" + name;
    if (seen.has(key)) return; seen.add(key);
    order.push({ key, personId, name, part: personId ? partSet.has(personId) : true });
  };
  for (const a of roster) addP(a.person_id, nameById.get(a.person_id) ?? "（名前なし）");
  for (const r of shRows) addP(r.person_id, r.person_id ? (nameById.get(r.person_id) ?? r.name) : r.name);
  for (const h of hpRows) if (h.to_store === storeId) addP(h.person_id, h.person_id ? (nameById.get(h.person_id) ?? h.name) : h.name);

  const d10 = (s: string) => s.slice(0, 10);
  const people: HPerson[] = order.map((o) => {
    const cells: HPerson["cells"] = {};
    let hours = 0, days = 0;
    const match = (pid: string | null, nm: string) => (o.personId ? pid === o.personId : nm === o.name);
    for (const r of shRows) if (match(r.person_id, r.name)) { const date = d10(r.business_date); const h = dur(r.segments) / 60; hours += h; if (r.work === "store") days++; cells[date] = { kind: r.work === "store" ? "store" : "other", segs: r.segments, work: r.work, byRequest: r.by_request }; }
    for (const h of hpRows) { const date = d10(h.business_date); if (cells[date]) continue;
      if (h.to_store === storeId && match(h.person_id, h.name)) cells[date] = { kind: "help_in", segs: h.segments };
      else if (h.from_store === storeId && match(h.person_id, h.name)) cells[date] = { kind: "help_out", segs: h.segments }; }
    for (const r of ofRows) if (match(r.person_id, r.people?.display_name ?? "") && !cells[d10(r.business_date)]) cells[d10(r.business_date)] = { kind: "off", segs: [] };
    for (const r of rqRows) if (match(r.person_id, r.people?.display_name ?? "") && !cells[d10(r.business_date)]) cells[d10(r.business_date)] = { kind: "req", segs: [{ start: r.start_min, end: r.end_min }] };
    return { key: o.key, name: o.name, part: o.part, minor: o.personId ? minorSet.has(o.personId) : false, cells, hours: Math.round(hours * 10) / 10, days };
  });

  const cmap = new Map(((counts ?? []) as { business_date: string; lunch: number; dinner: number; need_lunch: number; need_dinner: number }[]).map((c) => [d10(c.business_date), c]));
  const days: HDay[] = [];
  const d0 = new Date(per.start + "T00:00:00Z"), dEnd = new Date(per.end + "T00:00:00Z");
  for (let d = new Date(d0); d <= dEnd; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = d.toISOString().slice(0, 10); const c = cmap.get(ds);
    days.push({ date: ds, dow: d.getUTCDay(), lunch: c?.lunch ?? 0, dinner: c?.dinner ?? 0, needLunch: c?.need_lunch ?? 0, needDinner: c?.need_dinner ?? 0 });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="text-sm text-white/60">‹ 店舗</Link>
        <h1 className="text-xl font-bold text-white">シフト作成（{store.name}）</h1>
        <Link href={`/shift/manage?s=${storeId}`} className="ml-auto rounded-lg border border-white/20 px-2.5 py-1 text-xs text-white/85">希望の確認</Link>
        <Link href={`/shift/settings?s=${storeId}`} className="rounded-lg border border-white/20 px-2.5 py-1 text-xs text-white/85">店の設定</Link>
      </div>
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => <Link key={s.id} href={`/shift/build?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-amber-400 text-black font-bold" : "border border-white/15 bg-black/25 text-white/80"}`}>{s.name}{s.id === storeId ? "（作る）" : ""}</Link>)}
        </div>
      )}
      <ShiftHalfTable
        storeId={storeId} editable={editable}
        periodStart={per.start} periodEnd={per.end} deadline={per.deadline}
        periodId={(periodRow?.id as string | undefined) ?? null} status={(periodRow?.status as string | undefined) ?? "collecting"}
        people={people} days={days}
      />
    </div>
  );
}
