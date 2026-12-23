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
  if (!storeId) return <div className="p-6 text-white/80">店舗が指定されていません。</div>;
  const supabase = await createClient();
  const [{ data: store }, data] = await Promise.all([
    supabase.from("stores").select("name").eq("id", storeId).maybeSingle(),
    loadClosedDays(supabase, storeId, jstDate(-31)),
  ]);
  if (!store) return <div className="mx-auto max-w-md p-6 text-white/80">この店は見られません。</div>;
  return (
    <div className="mx-auto max-w-xl px-4 pb-28 pt-4">
      <StoreBg />
      <Link href={`/store?s=${storeId}`} className="text-sm text-white/60">‹ 店舗ページへ戻る</Link>
      <h1 className="mt-2 text-xl font-bold text-white">定休日 — {store.name}</h1>
      <div className="mt-4 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
        <ClosedDaysEditor key={storeId} storeId={storeId} data={data} />
      </div>
    </div>
  );
}
