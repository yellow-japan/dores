import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores } from "@/lib/store-page";
import StoreShiftSettings, { type Settings } from "@/components/shift/StoreShiftSettings";
import CompanyRuleEditor from "@/components/shift/CompanyRuleEditor";
import WorkTypesEditor, { type WorkType } from "@/components/shift/WorkTypesEditor";
import InviteActions from "@/components/people/InviteActions";
import { getIsMas } from "@/lib/data";
import { kindOfCode } from "@/lib/people";

export const dynamic = "force-dynamic";

// 店長：店の設定（シフト/タイムカードのスイッチ・時間帯・締切・必要人数）。
export default async function ShiftSettingsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const states = await featureStates(supabase);
  const shiftsOn = stateOf(states, "shifts") === "available";
  const timecardOn = stateOf(states, "timecard") === "available";
  if (!shiftsOn && !timecardOn) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">シフト・タイムカードはまだ使えません。</div>;

  const stores = await getViewableStores(supabase);
  if (stores.length === 0) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canManage !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店の設定ができるのは店長以上・SV・本部だけです。</div>;

  const [{ data: row }, { data: needRows }, { data: crRows }, isMas] = await Promise.all([
    supabase.from("shift_store_setting").select("lunch_start, lunch_end, dinner_start, dinner_end, deadline_a_day, deadline_b_day, use_shifts, use_timecard, use_updated_at, people:use_updated_by(display_name)").eq("store_id", storeId).maybeSingle(),
    supabase.from("shift_need").select("dow_kind, slot, need_count").eq("store_id", storeId),
    supabase.rpc("my_shift_company_rule"),
    getIsMas(supabase),
  ]);
  // スタッフの登録状況（まだ登録していない人＋登録リンク）
  const { data: asg } = await supabase.from("assignments").select("person_id, people(id, display_name, employee_code, auth_user_id, employment_status)").eq("store_id", storeId).is("end_on", null);
  type P = { id: string; display_name: string; employee_code: string | null; auth_user_id: string | null; employment_status: string };
  const ppl = ((asg ?? []) as unknown as { people: P | null }[]).map((a) => a.people).filter((p): p is P => !!p && p.employment_status === "active");
  const notReg = ppl.filter((p) => !p.auth_user_id);
  const invSet = new Set<string>();
  if (notReg.length > 0) { const { data: inv } = await supabase.from("registration_invites").select("person_id").eq("status", "active").in("person_id", notReg.map((p) => p.id)); for (const i of (inv ?? []) as { person_id: string }[]) invSet.add(i.person_id); }

  const { data: wtRows } = isMas ? await supabase.rpc("my_shift_work_types") : { data: [] };
  const workTypes = (wtRows ?? []) as WorkType[];

  const cr = (Array.isArray(crRows) ? crRows[0] : crRows) as { part_rule_on: boolean; part_starts: number[]; part_end: number } | null;
  const companyRule = { on: cr?.part_rule_on ?? false, starts: cr?.part_starts ?? [600, 630], end: cr?.part_end ?? 1380 };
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

  const ua = row?.use_updated_at as string | undefined;
  const uby = (row?.people as unknown as { display_name: string } | null)?.display_name;
  const useLastChanged = ua ? `最後にオン/オフを変えた：${uby ?? "？"}・${ua.slice(5, 16).replace("T", " ")}` : "";

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-28 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/store" className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 店舗</Link>
        <h1 className="dores-title-cream text-xl font-bold text-ink">店の設定（{store.name}）</h1>
      </div>
      {stores.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {stores.map((s) => <Link key={s.id} href={`/shift/settings?s=${s.id}`} className={`rounded-full px-3 py-1 text-sm ${s.id === storeId ? "bg-accent text-white font-bold" : "border border-line bg-surface text-white"}`}>{s.name}</Link>)}
        </div>
      )}
      <div className="mt-3"><CompanyRuleEditor canEdit={isMas} initial={companyRule} /></div>
      {isMas && <div className="mt-4"><WorkTypesEditor types={workTypes} /></div>}
      <div className="mt-4"><StoreShiftSettings key={storeId} storeId={storeId} shiftsOn={shiftsOn} timecardOn={timecardOn} initial={settings} useLastChanged={useLastChanged} /></div>

      {/* スタッフの登録 */}
      <section className="mt-4 rounded-2xl border border-line bg-surface p-4">
        <h2 className="text-base font-bold text-ink">スタッフの登録</h2>
        <p className="mt-0.5 text-sm text-ink">DO&rsquo;reS に登録 {ppl.length - notReg.length}/{ppl.length}人</p>
        <p className="mt-0.5 text-[11px] text-ink-sub">登録していない人には、シフトの画面も通知も届きません。</p>
        {notReg.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {notReg.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-1 border-t border-line pt-1">
                <span className="text-sm text-ink">{p.display_name}<span className="ml-1 text-[10px] text-ink-sub">{kindOfCode(p.employee_code ?? "") === "part" ? "バイト" : "社員"}</span></span>
                <InviteActions personId={p.id} personName={p.display_name} hasActiveInvite={invSet.has(p.id)} />
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-[#4E6B2E]">全員が登録ずみです。</p>}
      </section>
    </div>
  );
}
