import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import TimecardManage, { type TRow, type TDevice } from "@/components/timecard/TimecardManage";

export const dynamic = "force-dynamic";

// 店長：タイムカード（端末の登録・今日の勤怠・直し・締め・書き出し）。
export default async function TimecardPage({ searchParams }: { searchParams: Promise<{ s?: string; d?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (stateOf(await featureStates(supabase), "timecard") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">タイムカードはまだ使えません。</div>;
  }
  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-white/80">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto max-w-md p-6 text-white/80">タイムカードを見られるのは店長以上・SV・本部だけです。</div>;

  // 店ごとのスイッチ：この店が use_timecard オフなら、設定画面へ誘導
  const { data: sss } = await supabase.from("shift_store_setting").select("use_timecard").eq("store_id", storeId).maybeSingle();
  if ((sss?.use_timecard as boolean | undefined) !== true) {
    return (
      <div className="mx-auto max-w-md space-y-3 p-6 text-white/80">
        <p>このお店（{store.name}）はまだタイムカードを使う設定になっていません。</p>
        <Link href={`/shift/settings?s=${storeId}`} className="inline-block rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">店の設定でオンにする</Link>
      </div>
    );
  }

  const date = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : jstDate();
  const monthStart = date.slice(0, 7) + "-01";

  const [{ data: devs }, { data: asg }, { data: shifts }, { data: days }, { data: closed }, { data: offs }, { data: isMas }] = await Promise.all([
    supabase.from("timecard_devices").select("id, label, last_used_at, revoked_at").eq("store_id", storeId).order("created_at"),
    supabase.from("assignments").select("person_id, people(display_name)").eq("store_id", storeId).is("end_on", null),
    supabase.from("shifts").select("person_id, name, segments").eq("store_id", storeId).eq("business_date", date),
    supabase.from("timecard_days").select("person_id, in_at, out_at, work_min, break_min, night_min").eq("store_id", storeId).eq("business_date", date),
    supabase.from("timecard_month_close").select("month").eq("store_id", storeId).eq("month", monthStart).maybeSingle(),
    supabase.from("timecard_punches").select("person_id").eq("store_id", storeId).eq("business_date", date).eq("offline", true).eq("voided", false),
    supabase.rpc("is_mas"),
  ]);
  const offline = new Set(((offs ?? []) as { person_id: string }[]).map((o) => o.person_id));

  const name = new Map<string, string>();
  for (const a of (asg ?? []) as unknown as { person_id: string; people: { display_name: string } | null }[]) name.set(a.person_id, a.people?.display_name ?? "（名前なし）");
  const shiftBy = new Map<string, { start: number; end: number }>();
  for (const s of (shifts ?? []) as { person_id: string | null; name: string; segments: { start: number; end: number }[] }[]) {
    if (!s.person_id) continue; const segs = s.segments ?? []; if (segs.length === 0) continue;
    shiftBy.set(s.person_id, { start: Math.min(...segs.map((x) => x.start)), end: Math.max(...segs.map((x) => x.end)) });
    if (!name.has(s.person_id)) name.set(s.person_id, s.name);
  }
  const dayBy = new Map<string, { in_at: string | null; out_at: string | null; work_min: number; break_min: number; night_min: number }>();
  for (const d of (days ?? []) as { person_id: string; in_at: string | null; out_at: string | null; work_min: number; break_min: number; night_min: number }[]) dayBy.set(d.person_id, d);

  const ids = new Set<string>([...name.keys(), ...shiftBy.keys(), ...dayBy.keys()]);
  const rows: TRow[] = [...ids].map((pid) => ({
    personId: pid, name: name.get(pid) ?? "（名前なし）",
    shift: shiftBy.get(pid) ?? null, day: dayBy.get(pid) ?? null, offline: offline.has(pid),
  })).sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const devices: TDevice[] = ((devs ?? []) as { id: string; label: string; last_used_at: string | null; revoked_at: string | null }[])
    .map((d) => ({ id: d.id, label: d.label, lastUsed: d.last_used_at, revoked: !!d.revoked_at }));

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="text-sm text-white/60">‹ 店舗</Link>
        <h1 className="text-xl font-bold text-white">タイムカード（{store.name}）</h1>
        <Link href={`/timecard/review?s=${storeId}`} className="ml-auto rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-bold text-black">確かめること</Link>
        {isMas === true && <Link href="/timecard/fixes" className="rounded-lg border border-white/20 px-2.5 py-1 text-xs text-white/85">直した記録（本部）</Link>}
        <Link href={`/shift/settings?s=${storeId}`} className="rounded-lg border border-white/20 px-2.5 py-1 text-xs text-white/85">店の設定</Link>
      </div>
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => <Link key={s.id} href={`/timecard?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-amber-400 text-black font-bold" : "border border-white/15 bg-black/25 text-white/80"}`}>{s.name}</Link>)}
        </div>
      )}
      <TimecardManage storeId={storeId} date={date} monthStart={monthStart} monthClosed={!!closed} devices={devices} rows={rows} />
    </div>
  );
}
