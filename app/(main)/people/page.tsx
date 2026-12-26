import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import {
  type PersonLite,
  listVisiblePeople, listResignedPeople, activeInviteSet, inviteProgressMap, storeSummaries, canUsePeopleTool, listRanks, loadPositionOptions,
} from "@/lib/people";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import PeopleTop from "@/components/people/PeopleTop";

/**
 * 人材トップ（本部・エリア長・店長の道具）。4つの入口。
 * 出し方は“権限”で決める（people 機能の ON/OFF とは別。Q1 代表決定 2026-12-02）。
 * 見える範囲は RLS が絞る：本部=全員 / エリア長=担当 / 店長=自店。
 */
export default async function PeoplePage() {
  const supabase = await createClient();
  const me = await getMe(supabase);

  // 機能の状態と「使える人か」は互いに独立なのでまとめて取る（featureStates は cache 済みで下の本体では往復しない）。
  const [states0, canUse] = await Promise.all([
    featureStates(supabase),
    me ? canUsePeopleTool(supabase, me.id) : Promise.resolve(false),
  ]);

  // 人材は「開発と反映」の出し分けに従う（出さない/準備中なら本部でも開けない）
  if (stateOf(states0, "people") !== "available") {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社では「人材」はまだ使えません。</p>
      </div>
    );
  }

  if (!canUse) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">
          この画面は、本部・エリア長・店長が使えます。
        </p>
      </div>
    );
  }

  let people, resigned, inviteSet, ranks, states, isMas, areaRes, options, progress;
  try {
    [people, resigned, inviteSet, ranks, states, isMas, areaRes, options, progress] = await Promise.all([
      listVisiblePeople(supabase),
      listResignedPeople(supabase),
      activeInviteSet(supabase),
      listRanks(supabase),
      featureStates(supabase),
      getIsMas(supabase),
      supabase.from("role_grants").select("id").eq("person_id", me!.id).eq("role", "AREA").is("end_on", null).limit(1),
      loadPositionOptions(supabase),
      inviteProgressMap(supabase),
    ]);
  } catch (e) {
    console.error("[people] 人材トップの読み込みに失敗:", e);
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">人材</h1>
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
          <p className="font-bold">読み込みに失敗しました。</p>
          <p className="mt-1 text-rose-200/80">時間をおいて再読み込みしてください。続くときは本部にご連絡ください。</p>
          <p className="mt-2 break-all text-[11px] text-rose-200/60">{(e as Error).message}</p>
        </div>
      </div>
    );
  }

  const stores = storeSummaries(people);
  // 人材分析ボタン：people_analytics が使えて、本部(MAS)かエリア長のときだけ出す（中身は2回目）
  const isArea = (areaRes.data?.length ?? 0) > 0;
  const showAnalytics = widgetAvailable(states, "peopleAnalytics") && (isMas || isArea);

  // 画面に渡すのは画面で使う列だけ（以前は全列で約206KB）。見られる人・項目は同じ。
  //   ログインのID（auth_user_id）は「登録ずみか」にしか使わないので印だけにする（IDそのものは画面に渡さない）。
  const slim = (p: PersonLite, keepLeft: boolean): PersonLite => ({
    id: p.id, display_name: p.display_name, employee_code: p.employee_code,
    auth_user_id: p.auth_user_id ? "1" : null, employment_status: "", kind: p.kind,
    store_id: p.store_id, store_name: p.store_name, area_id: p.area_id, position: p.position,
    rank_name: p.rank_name, isTopDreamer: p.isTopDreamer, joined_on: null, left_on: keepLeft ? p.left_on : null,
    roles: p.roles,
  });

  return (
    <PeopleTop
      people={people.map((p) => slim(p, false))}
      resigned={resigned.map((p) => slim(p, true))}
      ranks={ranks}
      invited={[...inviteSet]}
      progress={progress}
      stores={stores}
      showAnalytics={showAnalytics}
      isMas={isMas}
      areas={options.areas}
      options={options}
    />
  );
}
