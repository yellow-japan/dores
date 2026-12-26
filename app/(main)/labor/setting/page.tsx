import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { jstDate, getViewableStores } from "@/lib/store-page";
import { DEFAULT_SETTING, type LaborSetting } from "@/lib/labor";
import LaborSettingForm from "@/components/store/LaborSettingForm";
import LaborWageHistory, { type WageRow } from "@/components/store/LaborWageHistory";
import LaborTimeeHistory, { type TimeeRow } from "@/components/store/LaborTimeeHistory";
import LaborExcludeWords from "@/components/store/LaborExcludeWords";
import LaborWorkWords from "@/components/store/LaborWorkWords";
import LaborMarkerMap, { type MarkerRow } from "@/components/store/LaborMarkerMap";
import { DEFAULT_WORK_WORDS, type WorkWords } from "@/lib/labor";

export const dynamic = "force-dynamic";

export default async function LaborSettingPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  if (stateOf(await featureStates(supabase), "labor_sim") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">人時売上シミュレーターはまだ使えません。</div>;
  }
  // 見るのは数字が見える人（店長・SV・本部）。直せるのは本部だけ。
  const { data: canSee } = await supabase.rpc("can_see_sales", { p_store_id: storeId });
  if (canSee !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この店の数字は見られません。</div>;

  const [{ data: store }, { data: setRow }, { data: isMas }] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("labor_store_setting").select("*").eq("store_id", storeId).maybeSingle(),
    supabase.rpc("is_mas"),
  ]);
  const setting: LaborSetting = setRow ? {
    part_wage_weekday: Number(setRow.part_wage_weekday), part_wage_weekend: Number(setRow.part_wage_weekend), night_mult: Number(setRow.night_mult),
    staff_monthly: setRow.staff_monthly != null ? Number(setRow.staff_monthly) : null, staff_count: setRow.staff_count,
    staff_coef: Number(setRow.staff_coef), part_coef: Number(setRow.part_coef),
    break_threshold_h: Number(setRow.break_threshold_h), break_minutes: setRow.break_minutes,
    open_min: setRow.open_min, close_min: setRow.close_min, biz_days: setRow.biz_days,
  } : DEFAULT_SETTING;

  // 時給の履歴（本部は編集、店長/SVは閲覧）
  const { data: wageRows } = await supabase
    .from("labor_wage")
    .select("effective_from, part_wage_weekday, part_wage_weekend, updated_at, updated_by")
    .eq("store_id", storeId)
    .order("effective_from", { ascending: false });
  const rows = (wageRows ?? []) as { effective_from: string; part_wage_weekday: number; part_wage_weekend: number; updated_at: string | null; updated_by: string | null }[];
  const ids = [...new Set(rows.map((w) => w.updated_by).filter(Boolean) as string[])];
  const { data: ppl } = ids.length ? await supabase.from("people").select("id, display_name").in("id", ids) : { data: [] as { id: string; display_name: string }[] };
  const nameById = new Map(((ppl ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
  const wages: WageRow[] = rows.map((w) => ({
    effective_from: w.effective_from, part_wage_weekday: Number(w.part_wage_weekday), part_wage_weekend: Number(w.part_wage_weekend),
    registrant: w.updated_by ? nameById.get(w.updated_by) ?? null : null, updated_at: w.updated_at,
  }));

  // タイミーの設定（履歴）
  const { data: tmRows } = await supabase.from("labor_timee_setting").select("effective_from, hourly, fee_rate, updated_at, updated_by").eq("store_id", storeId).order("effective_from", { ascending: false });
  const tRows = (tmRows ?? []) as { effective_from: string; hourly: number; fee_rate: number; updated_at: string | null; updated_by: string | null }[];
  const tIds = [...new Set(tRows.map((w) => w.updated_by).filter(Boolean) as string[])];
  const { data: tPpl } = tIds.length ? await supabase.from("people").select("id, display_name").in("id", tIds) : { data: [] as { id: string; display_name: string }[] };
  const tNameById = new Map(((tPpl ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
  const timees: TimeeRow[] = tRows.map((w) => ({
    effective_from: w.effective_from, hourly: Number(w.hourly), fee_rate: Number(w.fee_rate),
    registrant: w.updated_by ? tNameById.get(w.updated_by) ?? null : null, updated_at: w.updated_at,
  }));

  // らくしふの印まわり：この店の「外す言葉」＋会社ぜんたいの「印→店」対応（本部だけ編集）
  const excludeWords = (setRow?.rk_exclude_words as string[] | null) ?? ["本部", "研修"];
  const workWords = (setRow?.rk_work_words as WorkWords | null) ?? DEFAULT_WORK_WORDS;
  const stores = await getViewableStores(supabase);
  const { data: markerRows } = await supabase.from("labor_rk_marker").select("marker_key, marker, store_id").order("marker");
  const markers = (markerRows ?? []) as MarkerRow[];

  return (
    <div>
      <LaborSettingForm storeId={storeId} storeName={store?.name ?? "店舗"} setting={setting} canEdit={isMas === true} />
      <div className="mx-auto w-full max-w-md px-4 pb-24">
        <LaborWageHistory storeId={storeId} wages={wages} canEdit={isMas === true} today={jstDate()} />
        <LaborTimeeHistory storeId={storeId} timees={timees} canEdit={isMas === true} today={jstDate()} />
        <LaborWorkWords storeId={storeId} words={workWords} canEdit={isMas === true} />
        <LaborExcludeWords storeId={storeId} words={excludeWords} canEdit={isMas === true} />
        <LaborMarkerMap stores={stores.map((s) => ({ id: s.id, name: s.name }))} markers={markers} canEdit={isMas === true} />
      </div>
    </div>
  );
}
