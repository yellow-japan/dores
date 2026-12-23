import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listTenants } from "@/lib/platform";
import { todayStr } from "@/lib/platform-ui";
import PlatformShell from "@/components/platform/PlatformShell";
import AccessEditor from "@/components/platform/AccessEditor";

export const dynamic = "force-dynamic";

export default async function AccessPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const [me, companies] = await Promise.all([getMe(supabase), listTenants(supabase)]);
  const selected = companies.find((c) => c.id === sp.t) ?? companies[0];

  let rules: { key: string; see_own_min: number; see_all_min: number }[] = [];
  if (selected) {
    const { data } = await supabase.rpc("access_rules_for", { p_tenant: selected.id });
    rules = (data ?? []) as typeof rules;
  }

  return (
    <PlatformShell userName={me?.display_name ?? "運営"} dateStr={todayStr()} active="access">
      <div className="space-y-4">
        <h1 className="text-xl font-black text-white">見られる人の設定</h1>
        {companies.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <Link key={c.id} href={`/platform/access?t=${c.id}`}
                className={`rounded-full border px-3 py-1 text-xs ${selected?.id === c.id ? "border-white/40 bg-white/15 text-white" : "border-white/15 bg-white/5 text-white/60 hover:text-white/85"}`}>
                {c.display_name}
              </Link>
            ))}
          </div>
        )}
        {selected
          ? <AccessEditor key={selected.id} tenantId={selected.id} tenantName={selected.display_name} rules={rules} />
          : <p className="text-sm text-white/70">会社がありません。</p>}
      </div>
    </PlatformShell>
  );
}
