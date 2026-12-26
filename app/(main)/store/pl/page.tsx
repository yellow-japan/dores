import { createClient } from "@/lib/supabase/server";
import { jstDate, monthStart } from "@/lib/store-page";
import PlForm from "@/components/store/PlForm";

export const dynamic = "force-dynamic";

export default async function PlPage({ searchParams }: { searchParams: Promise<{ s?: string; m?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const storeId = sp.s;
  if (!storeId) return <div className="rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗が指定されていません。</div>;
  const { data: can } = await supabase.rpc("can_manage_store", { p_store_id: storeId });
  if (can !== true) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">PLを入力できるのは店長以上です。</div>;

  const month = sp.m ? monthStart(sp.m) : monthStart(jstDate());
  const { data: store } = await supabase.from("stores").select("name").eq("id", storeId).maybeSingle();
  const { data: st } = await supabase.from("pl_statement").select("id, status").eq("store_id", storeId).eq("month", month).maybeSingle();
  const values: Record<string, number> = {};
  let status: "draft" | "confirmed" | null = null;
  if (st) {
    status = (st as { status: "draft" | "confirmed" }).status;
    const { data: lines } = await supabase.from("pl_line").select("account_key, amount").eq("statement_id", (st as { id: string }).id);
    for (const l of (lines ?? []) as { account_key: string; amount: number }[]) values[l.account_key] = Number(l.amount);
  }
  const { data: isMas } = await supabase.rpc("is_mas");

  return <PlForm key={`${storeId}:${month}`} storeId={storeId} storeName={store?.name ?? "店舗"} month={month} initialValues={values} status={status} isMas={isMas === true} />;
}
