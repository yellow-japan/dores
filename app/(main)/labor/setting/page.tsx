import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { DEFAULT_SETTING, type LaborSetting } from "@/lib/labor";
import LaborSettingForm from "@/components/store/LaborSettingForm";

export const dynamic = "force-dynamic";

export default async function LaborSettingPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="p-6 text-white/80">店舗が指定されていません。</div>;
  if (stateOf(await featureStates(supabase), "labor_sim") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-white/80">人時売上シミュレーターはまだ使えません。</div>;
  }
  const { data: canEdit } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  if (canEdit !== true) return <div className="mx-auto max-w-md p-6 text-white/80">設定を直せるのは店長以上・SV・本部だけです。</div>;

  const [{ data: store }, { data: setRow }] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    supabase.from("labor_store_setting").select("*").eq("store_id", storeId).maybeSingle(),
  ]);
  const setting: LaborSetting = setRow ? {
    part_wage_weekday: Number(setRow.part_wage_weekday), part_wage_weekend: Number(setRow.part_wage_weekend), night_mult: Number(setRow.night_mult),
    staff_monthly: setRow.staff_monthly != null ? Number(setRow.staff_monthly) : null, staff_count: setRow.staff_count,
    staff_coef: Number(setRow.staff_coef), part_coef: Number(setRow.part_coef),
    break_threshold_h: Number(setRow.break_threshold_h), break_minutes: setRow.break_minutes,
    open_min: setRow.open_min, close_min: setRow.close_min, biz_days: setRow.biz_days,
  } : DEFAULT_SETTING;

  return <LaborSettingForm storeId={storeId} storeName={store?.name ?? "店舗"} setting={setting} />;
}
