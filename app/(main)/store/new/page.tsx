import { createClient } from "@/lib/supabase/server";
import { getIsMas } from "@/lib/data";
import { getAreas } from "@/lib/store-page";
import StoreNewForm from "@/components/store/StoreNewForm";

export const dynamic = "force-dynamic";

// 店舗の追加（本部だけ）。
export default async function StoreNewPage() {
  const supabase = await createClient();
  const isMas = await getIsMas(supabase);
  if (!isMas) return <div className="mx-auto max-w-md p-6 text-white/80">店舗を追加できるのは本部だけです。</div>;
  const areas = await getAreas(supabase);
  return <StoreNewForm areas={areas} />;
}
