import { createClient } from "@/lib/supabase/server";
import DailyTargetSettings, { type TargetSettings } from "@/components/daily/DailyTargetSettings";
import { PageHeader, Card } from "@/components/ui/cream";

export const dynamic = "force-dynamic";

// 日報の目標と集計の設定（本部）：目標%・判定に使う率・店長への「まだの人」通知の時刻・集計に入れない日。
export default async function DailySettingsPage() {
  const supabase = await createClient();
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas !== true) return <div className="flex flex-col gap-4"><PageHeader title="目標と集計の設定" /><Card>変えられるのは本部だけです。</Card></div>;
  const [{ data }, { data: stores }] = await Promise.all([
    supabase.rpc("daily_report_target_settings"),
    supabase.from("stores").select("id, name").neq("status", "closed").order("store_code"),
  ]);
  return <DailyTargetSettings s={data as TargetSettings} stores={(stores ?? []) as { id: string; name: string }[]} />;
}
