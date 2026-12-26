import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listStorePeople, activeInviteSet, inviteProgressMap, canUsePeopleTool } from "@/lib/people";
import { featureStates, stateOf } from "@/lib/widgets";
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

  // 人材は「開発と反映」の出し分けに従う（出さない/準備中なら本部でも開けない）
  if (stateOf(await featureStates(supabase), "people") !== "available") {
    return (
      <div className="space-y-4">
        <h1 className="dores-title-cream text-xl font-black text-ink">人材</h1>
        <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">この会社では「人材」はまだ使えません。</p>
      </div>
    );
  }

  const canUse = me ? await canUsePeopleTool(supabase, me.id) : false;
  if (!canUse) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title-cream text-xl font-black text-ink">人材</h1>
        <p className="rounded-xl bg-surface px-3 py-3 text-sm text-ink">この画面は、本部・エリア長・店長が使えます。</p>
      </div>
    );
  }

  // 見てよい店舗だけ（店長=自店/エリア長=担当/本部=全店）。それ以外は 404（店名も出さない）。
  const { data: canSee } = await supabase.rpc("can_see_store", { p_store_id: storeId });
  if (canSee !== true) notFound();
  const { data: store } = await supabase.from("stores").select("name").eq("id", storeId).maybeSingle();
  if (!store) notFound();

  let people, inviteSet, breakdown, progress;
  try {
    const [p, inv, bd, pr] = await Promise.all([
      listStorePeople(supabase, storeId),
      activeInviteSet(supabase),
      supabase.rpc("store_school_breakdown", { p_store: storeId }),
      inviteProgressMap(supabase),
    ]);
    people = p; inviteSet = inv; breakdown = bd.data; progress = pr;
  } catch (e) {
    console.error("[people] 店舗の一覧の読み込みに失敗:", e);
    return (
      <div className="space-y-4">
        <h1 className="dores-title-cream text-xl font-black text-ink">{store.name}</h1>
        <div className="rounded-xl border border-danger/40 bg-[#FBE9E4] px-4 py-3 text-sm text-danger">
          <p className="font-bold">読み込みに失敗しました。</p>
          <p className="mt-1 text-danger">時間をおいて再読み込みしてください。</p>
          <p className="mt-2 break-all text-[11px] text-danger">{(e as Error).message}</p>
        </div>
      </div>
    );
  }
  const school = ((breakdown ?? []) as { school_year: string; cnt: number }[])
    .filter((b) => b.school_year !== "未登録")
    .sort((a, b) => a.school_year.localeCompare(b.school_year, "ja"));

  return (
    <div className="space-y-5">
      <nav className="text-xs text-ink-sub">
        <Link href="/people" className="hover:underline">人材</Link>
        <span className="mx-1">›</span>
        <span className="text-ink">{store.name}</span>
      </nav>

      <h1 className="dores-title-cream text-xl font-black text-ink">{store.name}</h1>

      {school.length > 0 && (
        <section className="rounded-2xl border border-line bg-surface p-4 ">
          <h2 className="dores-label-cream mb-2 text-sm font-bold">学年の内訳</h2>
          <div className="flex flex-wrap gap-2">
            {school.map((b) => (
              <span key={b.school_year} className="rounded-lg border border-line bg-surface-soft px-3 py-1.5 text-sm text-ink">
                {b.school_year} <span className="font-black">{b.cnt}</span>人
              </span>
            ))}
          </div>
        </section>
      )}

      <StorePeopleList people={people} invited={[...inviteSet]} progress={progress} />
    </div>
  );
}
