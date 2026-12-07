import { createClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/data";
import { todayStr } from "@/lib/platform-ui";
import PlatformShell from "@/components/platform/PlatformShell";
import PwaIconAdmin from "@/components/platform/PwaIconAdmin";

export default async function PlatformSettingsPage() {
  const supabase = await createClient();
  const me = await getMe(supabase);
  const { data: tenants } = await supabase
    .from("tenants")
    .select("id, slug, display_name, icon_path")
    .order("slug");
  const companies = (tenants ?? []) as { id: string; slug: string; display_name: string; icon_path: string | null }[];

  return (
    <PlatformShell userName={me?.display_name ?? "運営"} dateStr={todayStr()} active="settings">
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-white">設定</h1>
        {companies.length > 0 ? (
          <PwaIconAdmin companies={companies} />
        ) : (
          <p className="text-sm text-white/55">会社がありません。</p>
        )}
        <p className="text-xs text-white/45">会社名・背景・運営スタッフの管理は、ここに順次追加していきます。</p>
      </div>
    </PlatformShell>
  );
}
