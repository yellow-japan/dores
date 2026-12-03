import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listStorePeople, activeInviteSet, canUsePeopleTool } from "@/lib/people";
import StorePeopleList from "@/components/people/StorePeopleList";

// STEP3：店舗の中の一覧。パンくず・絞り込み・登録リンク・名前から個人ページへ。
export default async function StorePeoplePage({
  params,
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  const supabase = await createClient();
  const me = await getMe(supabase);

  const canUse = me ? await canUsePeopleTool(supabase, me.id) : false;
  if (!canUse) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">この画面は、本部・エリア長・店長が使えます。</p>
      </div>
    );
  }

  // 見てよい店舗だけ（店長=自店/エリア長=担当/本部=全店）。それ以外は 404（店名も出さない）。
  const { data: canSee } = await supabase.rpc("can_see_store", { p_store_id: storeId });
  if (canSee !== true) notFound();
  const { data: store } = await supabase.from("stores").select("name").eq("id", storeId).maybeSingle();
  if (!store) notFound();

  const [people, inviteSet] = await Promise.all([
    listStorePeople(supabase, storeId),
    activeInviteSet(supabase),
  ]);

  return (
    <div className="space-y-5">
      <nav className="text-xs text-white/55">
        <Link href="/people" className="hover:underline">人材</Link>
        <span className="mx-1">›</span>
        <span className="text-white/80">{store.name}</span>
      </nav>

      <h1 className="text-xl font-black text-white">{store.name}</h1>

      <StorePeopleList people={people} invited={[...inviteSet]} />
    </div>
  );
}
