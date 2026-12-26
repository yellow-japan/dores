import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { jstDate } from "@/lib/store-page";
import { loadClosedDays } from "@/lib/closed-days";
import ClosedDaysEditor from "@/components/store/ClosedDaysEditor";
import StoreBg from "@/components/store/StoreBg";

// 店の定休日（店舗ページの設定から）。見る＝その店を見られる人、変える＝本部・その店の店長など。
export const dynamic = "force-dynamic";

export default async function ClosedDaysPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const sp = await searchParams;
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  const supabase = await createClient();
  const [{ data: store }, data] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    loadClosedDays(supabase, storeId, jstDate(-31)),
  ]);
  if (!store) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">この店は見られません。</div>;
  return (
    <div className="mx-auto max-w-xl px-4 pb-28 pt-4">
      <StoreBg />
      <Link href={`/store?s=${storeId}`} className="dores-label-cream inline-flex min-h-11 items-center text-sm text-ink">‹ 店舗ページへ戻る</Link>
      <h1 className="dores-title-cream mt-2 text-xl font-bold text-ink">定休日 — {store.name}</h1>
      <div className="mt-4 rounded-2xl border border-line bg-surface-soft p-4 ">
        <ClosedDaysEditor key={storeId} storeId={storeId} data={data} />
      </div>
    </div>
  );
}
