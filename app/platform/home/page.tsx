import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listTenants } from "@/lib/platform";
import { todayStr } from "@/lib/platform-ui";
import PlatformShell from "@/components/platform/PlatformShell";
import HomeLayoutEditor from "@/components/platform/HomeLayoutEditor";
import type { HomeItem } from "@/app/platform/home/actions";

export const dynamic = "force-dynamic";

const LEVELS: [number, string][] = [
  [6, "本部"], [5, "SV・マネージャー"], [4, "店長"], [3, "社員"], [2, "トップドリーマー"], [1, "アルバイト"],
];

export default async function PlatformHomePage({ searchParams }: { searchParams: Promise<{ t?: string; lv?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const [me, companies] = await Promise.all([getMe(supabase), listTenants(supabase)]);
  const selected = companies.find((c) => c.id === sp.t) ?? companies[0];
  const level = LEVELS.some(([lv]) => String(lv) === sp.lv) ? Number(sp.lv) : 6;
  const levelLabel = LEVELS.find(([lv]) => lv === level)![1];

  let items: HomeItem[] = [];
  if (selected) {
    const { data } = await supabase.rpc("home_layout_for", { p_tenant: selected.id, p_level: level });
    items = (Array.isArray(data) ? data : []) as HomeItem[];
  }

  const tab = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-white/40 bg-white/15 text-white" : "border-white/15 bg-white/5 text-white/60 hover:text-white/85"}`;

  return (
    <PlatformShell userName={me?.display_name ?? "運営"} dateStr={todayStr()} active="homewidgets">
      <div className="space-y-4">
        <h1 className="text-xl font-black text-white">ホームのウィジェット</h1>
        {companies.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <Link key={c.id} href={`/platform/home?t=${c.id}&lv=${level}`} className={tab(selected?.id === c.id)}>{c.display_name}</Link>
            ))}
          </div>
        )}
        {selected && (
          <div className="flex flex-wrap gap-2">
            {LEVELS.map(([lv, lb]) => (
              <Link key={lv} href={`/platform/home?t=${selected.id}&lv=${lv}`} className={tab(level === lv)}>{lb}</Link>
            ))}
          </div>
        )}
        {selected
          ? <HomeLayoutEditor tenantId={selected.id} tenantName={selected.display_name} level={level} levelLabel={levelLabel} items={items} />
          : <p className="text-sm text-white/70">会社がありません。</p>}
      </div>
    </PlatformShell>
  );
}
