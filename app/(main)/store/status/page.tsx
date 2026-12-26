import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import { featureStates, stateOf } from "@/lib/widgets";
import StoreStatusAdmin, { type StoreStatusRow } from "@/components/store/StoreStatusAdmin";
import MeetingTemplateReset from "@/components/store/MeetingTemplateReset";

export const dynamic = "force-dynamic";

function jstToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

// 本部：店の状態（準備中/営業中/休業/閉店）とオープン日を設定。
export default async function StoreStatusPage() {
  const supabase = await createClient();
  const states = await featureStates(supabase);
  if (stateOf(states, "store_page") !== "available") {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗ページはまだ準備中です。</div>;
  }
  if (!(await getIsMas(supabase))) {
    return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店の状態を変えられるのは本部だけです。</div>;
  }

  const { data } = await supabase.rpc("stores_for_status");
  const rows = ((data ?? []) as { store_id: string; store_name: string; area_name: string | null; status: string; opened_on: string | null }[])
    .map((r) => ({ store_id: r.store_id, store_name: r.store_name, area_name: r.area_name, status: r.status, opened_on: r.opened_on })) as StoreStatusRow[];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <StoreStatusAdmin initial={rows} today={jstToday()} />
      <MeetingTemplateReset />
    </div>
  );
}
