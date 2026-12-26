import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores } from "@/lib/store-page";
import TimecardManage, { type TRow, type TDevice, type TPunch } from "@/components/timecard/TimecardManage";

export const dynamic = "force-dynamic";

// 営業日（朝5時くぎり）の今日
function businessToday(): string {
  const j = new Date(Date.now() + 9 * 3600 * 1000);
  if (j.getUTCHours() < 5) j.setUTCDate(j.getUTCDate() - 1);
  return j.toISOString().slice(0, 10);
}

// 店長：タイムカード（今日の人の状態・勤怠・直し・締め・書き出し・iPad の登録）。
export default async function TimecardPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "timecard") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">タイムカードはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">タイムカードを見られるのは店長以上・SV・本部だけです。</div>;

  // 店ごとのスイッチ：この店が use_timecard オフなら、設定画面へ誘導
  const { data: sss } = await supabase.from("shift_store_setting").select("use_timecard").eq("store_id", storeId).maybeSingle();
  if ((sss?.use_timecard as boolean | undefined) !== true) {
    return (
      <div className="mx-auto mt-2 max-w-md space-y-3 rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
        <p>このお店（{store.name}）はまだタイムカードを使う設定になっていません。</p>
        <Link href={`/shift/settings?s=${storeId}`} className="inline-block rounded-lg bg-accent px-3 py-1.5 text-sm font-bold text-white">店の設定でオンにする</Link>
      </div>
    );
  }

  const today = businessToday();
  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const monthStart = date.slice(0, 7) + "-01";

  const [{ data: devs }, { data: asg }, { data: shifts }, { data: days }, { data: closed }, { data: punches }, { data: isMas }, reqs, offs] = await Promise.all([
    supabase.from("timecard_devices").select("id, label, last_used_at, revoked_at").eq("store_id", storeId).order("created_at"),
    supabase.from("assignments").select("person_id, people(display_name)").eq("store_id", storeId).is("end_on", null),
    supabase.from("shifts").select("person_id, name, segments").eq("store_id", storeId).eq("business_date", date),
    supabase.from("timecard_days").select("person_id, in_at, out_at, work_min, break_min, night_min").eq("store_id", storeId).eq("business_date", date),
    supabase.from("timecard_month_close").select("month").eq("store_id", storeId).eq("month", monthStart).maybeSingle(),
    supabase.from("timecard_punches").select("person_id, kind, punched_at, offline").eq("store_id", storeId).eq("business_date", date).eq("voided", false).order("punched_at"),
    supabase.rpc("is_mas"),
    supabase.from("timecard_fix_requests").select("id", { count: "exact", head: true }).eq("store_id", storeId).eq("status", "pending"),
    supabase.from("timecard_offline_pending").select("id", { count: "exact", head: true }).eq("store_id", storeId).eq("status", "pending"),
  ]);

  const name = new Map<string, string>();
  for (const a of (asg ?? []) as unknown as { person_id: string; people: { display_name: string } | null }[]) name.set(a.person_id, a.people?.display_name ?? "（名前なし）");
  const shiftBy = new Map<string, { start: number; end: number }>();
  for (const s of (shifts ?? []) as { person_id: string | null; name: string; segments: { start: number; end: number }[] }[]) {
    if (!s.person_id) continue; const segs = s.segments ?? []; if (segs.length === 0) continue;
    shiftBy.set(s.person_id, { start: Math.min(...segs.map((x) => x.start)), end: Math.max(...segs.map((x) => x.end)) });
    if (!name.has(s.person_id)) name.set(s.person_id, s.name);
  }
  const dayBy = new Map<string, TRow["day"]>();
  for (const d of (days ?? []) as ({ person_id: string } & NonNullable<TRow["day"]>)[]) dayBy.set(d.person_id, d);
  const punchBy = new Map<string, TPunch[]>();
  for (const p of (punches ?? []) as (TPunch & { person_id: string })[]) (punchBy.get(p.person_id) ?? punchBy.set(p.person_id, []).get(p.person_id)!).push({ kind: p.kind, punched_at: p.punched_at, offline: p.offline });

  const ids = new Set<string>([...name.keys(), ...shiftBy.keys(), ...dayBy.keys(), ...punchBy.keys()]);
  const rows: TRow[] = [...ids].map((pid) => ({
    personId: pid, name: name.get(pid) ?? "（名前なし）",
    shift: shiftBy.get(pid) ?? null, day: dayBy.get(pid) ?? null, punches: punchBy.get(pid) ?? [],
  }));

  const devices: TDevice[] = ((devs ?? []) as { id: string; label: string; last_used_at: string | null; revoked_at: string | null }[])
    .map((d) => ({ id: d.id, label: d.label, lastUsed: d.last_used_at, revoked: !!d.revoked_at }));

  return (
    <div className="w-full px-2 pb-36 pt-3">
      {stores.length > 1 && (
        <div className="mx-auto mb-2 flex max-w-3xl flex-wrap gap-1.5 rounded-[18px] border border-line bg-surface p-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
          {stores.map((s) => <Link key={s.id} href={`/timecard?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-accent font-bold text-white" : "border border-line bg-surface text-ink"}`}>{s.name}</Link>)}
        </div>
      )}
      <TimecardManage storeId={storeId} storeName={store.name} date={date} today={today} monthStart={monthStart} monthClosed={!!closed}
        devices={devices} rows={rows} isMas={isMas === true} toCheck={(reqs.count ?? 0) + (offs.count ?? 0)} />
    </div>
  );
}
