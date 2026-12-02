import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import {
  listVisiblePeople, activeInviteSet, storeSummaries, canUsePeopleTool, listRanks,
} from "@/lib/people";
import PeopleTop from "@/components/people/PeopleTop";

/**
 * 人材トップ（本部・エリア長・店長の道具）。4つの入口。
 * 出し方は“権限”で決める（people 機能の ON/OFF とは別。Q1 代表決定 2026-12-02）。
 * 見える範囲は RLS が絞る：本部=全員 / エリア長=担当 / 店長=自店。
 */
export default async function PeoplePage() {
  const supabase = await createClient();
  const me = await getMe(supabase);

  const canUse = me ? await canUsePeopleTool(supabase, me.id) : false;
  if (!canUse) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/80">
          この画面は、本部・エリア長・店長が使えます。
        </p>
      </div>
    );
  }

  const [people, inviteSet, ranks] = await Promise.all([
    listVisiblePeople(supabase),
    activeInviteSet(supabase),
    listRanks(supabase),
  ]);

  const stores = storeSummaries(people);

  return (
    <PeopleTop
      people={people}
      ranks={ranks}
      invited={[...inviteSet]}
      stores={stores}
    />
  );
}
