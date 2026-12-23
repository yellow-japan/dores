import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { listTenants } from "@/lib/platform";
import { todayStr } from "@/lib/platform-ui";
import PlatformShell from "@/components/platform/PlatformShell";
import NotificationSettingsEditor from "@/components/platform/NotificationSettingsEditor";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const [me, companies] = await Promise.all([getMe(supabase), listTenants(supabase)]);
  const selected = companies.find((c) => c.id === sp.t) ?? companies[0];

  let settings: { type: string; hour: number; enabled: boolean }[] = [];
  if (selected) {
    const { data } = await supabase.rpc("notification_settings_for", { p_tenant: selected.id });
    settings = (data ?? []) as typeof settings;
  }
  const tab = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-white/40 bg-white/15 text-white" : "border-white/15 bg-white/5 text-white/60 hover:text-white/85"}`;

  return (
    <PlatformShell userName={me?.display_name ?? "運営"} dateStr={todayStr()} active="notifications">
      <div className="space-y-4">
        <h1 className="text-xl font-black text-white">スマホの通知</h1>
        {companies.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {companies.map((c) => <Link key={c.id} href={`/platform/notifications?t=${c.id}`} className={tab(selected?.id === c.id)}>{c.display_name}</Link>)}
          </div>
        )}
        {selected
          ? <NotificationSettingsEditor key={selected.id} tenantId={selected.id} tenantName={selected.display_name} settings={settings} />
          : <p className="text-sm text-white/70">会社がありません。</p>}
      </div>
    </PlatformShell>
  );
}
