import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listFeatures, listFeatureCategories } from "@/lib/platform";
import { featureStates, featureCatalog, audienceOf, canSeeFeature } from "@/lib/widgets";
import { canUsePeopleTool, kindOfCode } from "@/lib/people";
import AppsLaunchpad, { type AppItem } from "@/components/AppsLaunchpad";

// 機能一覧（Launchpad）。並ぶのは、その会社で available / preparing の機能だけ。
// 人の権限で見られない機能は出さない。hidden は出さない。
const HREF: Record<string, string> = {
  notices: "/notices",
  people: "/people",
  calendar: "/calendar",
  recruiting: "/recruiting",
  store_page: "/store",
  store_staff_list: "/store?tab=people",
  store_people_power: "/store?tab=people",
  meeting_notes: "/store?tab=meeting",
  budget_admin: "/budget",
};

export default async function AppsPage() {
  const supabase = await createClient();
  const me = await getMe(supabase);

  const [features, categories, states, isManager, isRecruiterData, isMasData] = await Promise.all([
    listFeatures(supabase),
    listFeatureCategories(supabase),
    featureStates(supabase),
    me ? canUsePeopleTool(supabase, me.id) : Promise.resolve(false),
    supabase.rpc("is_recruiter"),
    supabase.rpc("is_mas"),
  ]);
  const isRecruiter = isRecruiterData?.data === true;
  const isMas = isMasData?.data === true;

  // 自分の区分（番号から）。社員=staff。
  const myCode = me
    ? (await supabase.from("people").select("employee_code").eq("id", me.id).maybeSingle()).data?.employee_code ?? ""
    : "";
  const isStaff = myCode ? kindOfCode(myCode) === "employee" : false;

  // 店舗ページの子部品（parent_keyあり）は一覧に出さない（「開発と反映」で親の下にまとめる）
  const catalog = await featureCatalog(supabase);
  const items: AppItem[] = features
    .filter((f) => {
      const st = states.get(f.key) ?? "hidden";
      if (st !== "available" && st !== "preparing") return false;
      if (catalog.get(f.key)?.parent_key) return false;
      // 採用は採用部（管理職でなくても）にも出す
      if (f.key === "recruiting") return isManager || isRecruiter;
      return canSeeFeature(audienceOf(f.key), isManager, isStaff);
    })
    .map((f) => ({
      key: f.key,
      name: f.name,
      description: f.description,
      category: f.category,
      state: (states.get(f.key) as "available" | "preparing") ?? "preparing",
      href: HREF[f.key] ?? null,
    }));

  // 「人材」は本部の道具（Q1 代表決定）。people 機能の出し分けに関係なく、
  //   本部・エリア長・店長にはいつでも出す（登録リンク・名簿・個人ページの入口）。
  if (isManager && !items.some((it) => it.key === "people")) {
    const pf = features.find((f) => f.key === "people");
    items.push({
      key: "people",
      name: pf?.name ?? "人材",
      description: "店舗→一覧→個人。登録リンク・名簿",
      category: pf?.category ?? "people",
      state: "available",
      href: "/people",
    });
  }

  // 売上の取り込み（本部の道具）。店舗ページの土台。本部だけに出す。
  if (isMas) {
    items.push({
      key: "sales_import",
      name: "売上の取り込み",
      description: "ダイニーCSVの取り込み・店名の対応表・記録",
      category: "__other",
      state: "available",
      href: "/sales/import",
    });
    // 通知の設定（本部の道具）。会社で要らない通知をオフにできる。
    items.push({
      key: "notif_admin",
      name: "通知の設定",
      description: "会社で要らない通知をオフにする（既定は全部オン）",
      category: "__other",
      state: "available",
      href: "/notifications",
    });
  }

  const cats = [...categories, { code: "__other", label: "その他", sort_order: 999 }];
  const groups = cats
    .map((c) => ({
      code: c.code,
      label: c.label,
      items: items.filter((it) => (it.category ?? "__other") === c.code),
    }))
    .filter((g) => g.items.length > 0);

  const catLabel =
    isManager ? "本部の道具もここから入れます。" : "";

  return <AppsLaunchpad groups={groups} catLabel={catLabel} />;
}
