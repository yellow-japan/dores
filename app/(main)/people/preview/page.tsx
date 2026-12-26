import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, featureCatalog, audienceOf, canSeeFeature, stateOf } from "@/lib/widgets";
import { listFeatures, getIsPlatformAdmin } from "@/lib/platform";
import { homeShowFor, LEVEL_LABEL } from "@/lib/home";
import HomeView from "@/components/HomeView";

export const dynamic = "force-dynamic";

// みんなの見え方の確認（本部）：立場を選ぶと、その立場で実際のホームを表示＋機能一覧に出る機能を確認。
const RANGE: Record<number, string> = {
  1: "自分のシフトなど最小限。売上・人材は見られない。",
  2: "自店のことが少し。売上は自店のKPIまで。",
  3: "全店の売上・数字が見られる（社員以上）。",
  4: "自店の管理（店長）。人材・予算の入力も。",
  5: "担当のエリア・店（SV／マネージャー）。見られる段階の設定も効く。",
  6: "全店・全機能（本部）。",
};

export default async function PeoplePreviewPage({ searchParams }: { searchParams: Promise<{ lv?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const isRep = await getIsPlatformAdmin(supabase);
  if (!isRep) {
    return (
      <div className="space-y-3">
        <h1 className="dores-title-cream text-xl font-black text-ink">みんなの見え方</h1>
        <p className="text-sm text-ink-sub">この画面は代表（運営）が使えます。</p>
      </div>
    );
  }

  const lv = Math.min(6, Math.max(1, Number(sp.lv ?? 3) || 3));
  const [states, features, catalog, tenantRes] = await Promise.all([
    featureStates(supabase),
    listFeatures(supabase),
    featureCatalog(supabase),
    supabase.rpc("current_acting_tenant_id"),
  ]);
  const tenant = tenantRes.data as string | null;
  const { data: layoutJson } = tenant ? await supabase.rpc("home_layout_for", { p_tenant: tenant, p_level: lv }) : { data: [] };
  const layout = (Array.isArray(layoutJson) ? layoutJson : []) as { widget_key: string; size: "small" | "medium" | "large"; enabled: boolean }[];

  const show = homeShowFor(states, lv);
  const isManager = lv >= 4, isStaff = lv >= 3, isPart = lv < 3;

  // 機能一覧にその立場で出る機能
  const apps = features
    .filter((f) => {
      const st = stateOf(states, f.key);
      if (st !== "available" && st !== "preparing") return false;
      if (catalog.get(f.key)?.parent_key) return false;
      if (f.key === "notifications") return !isPart;
      if (f.key === "recruiting") return isManager;
      return canSeeFeature(audienceOf(f.key), isManager, isStaff);
    })
    .map((f) => f.name);

  const tab = (level: number) => (
    <Link key={level} href={`/people/preview?lv=${level}`}
      className={`rounded-full px-3 py-1 text-sm ${lv === level ? "bg-accent text-white" : "border border-line bg-surface text-ink-sub"}`}>
      {LEVEL_LABEL[level]}
    </Link>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="dores-title-cream text-xl font-black text-ink">みんなの見え方</h1>
        <Link href="/" className="text-sm text-ink-sub underline">ホームへ</Link>
      </div>
      <p className="text-sm text-ink-sub">立場を選ぶと、その立場での実際のホーム画面・機能一覧に出る機能・見られる範囲を確認できます。</p>
      <div className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5, 6].map(tab)}</div>

      <section className="rounded-2xl border border-line bg-surface p-3">
        <p className="mb-1 text-xs text-ink-sub">見られる範囲：{RANGE[lv]}</p>
        <p className="text-xs text-ink-sub">機能一覧に出る：{apps.length ? apps.join("・") : "（なし）"}</p>
      </section>

      {/* その立場での実際のホーム（データは見本・レイアウトと出し分けはそのまま） */}
      <section className="rounded-2xl border border-line bg-surface p-3">
        <p className="mb-2 text-xs text-ink-sub">▼ {LEVEL_LABEL[lv]} のホーム画面</p>
        <HomeView userName={`${LEVEL_LABEL[lv]}（見本）`} dateStr="見え方の確認" unreadCount={0} latest={[]}
          show={show} layout={layout} daily={null} tasks={null} agenda={null} showHqPeoplePower={false} />
      </section>
    </div>
  );
}
