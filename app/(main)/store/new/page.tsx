import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import { getAreas } from "@/lib/store-page";
import StoreNewForm from "@/components/store/StoreNewForm";

export const dynamic = "force-dynamic";

// 店舗の追加（本部だけ）。
export default async function StoreNewPage() {
  const supabase = await createClient();
  const isMas = await getIsMas(supabase);
  if (!isMas) return <div className="mx-auto mt-2 max-w-md rounded-[18px] border border-line bg-surface p-6 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">店舗を追加できるのは本部だけです。</div>;
  const areas = await getAreas(supabase);
  return <StoreNewForm areas={areas} />;
}
