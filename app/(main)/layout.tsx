import { createClient } from "@/lib/supabase/server";
import AppShell from "@/components/AppShell";
import OpsBanner from "@/components/platform/OpsBanner";
import { getMe, getBranding, getStoreName, getIsMas } from "@/lib/data";
import { getIsPlatformAdmin } from "@/lib/platform";
import { featureStates, widgetAvailable } from "@/lib/widgets";
import { canUseTasks } from "@/lib/tasks";

const PLATFORM_URL =
  process.env.NEXT_PUBLIC_PLATFORM_URL ?? "https://dores-home.vercel.app";

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  // 未ログインは middleware が /login に送るので、ここでは本人情報と設定を並行取得する
  const supabase = await createClient();
  const [me, branding, states, isMas, isPlatform] = await Promise.all([
    getMe(supabase),
    getBranding(supabase),
    featureStates(supabase),
    getIsMas(supabase),
    getIsPlatformAdmin(supabase),
  ]);
  const storeName = me ? await getStoreName(supabase, me.id) : null;
  const showReport = widgetAvailable(states, "dailyReport");
  // タスクのドックは、会社で使える＆本人が社員のときだけ
  const showTasks = widgetAvailable(states, "task") && (me ? await canUseTasks(supabase) : false);
  // カレンダーのドックは、会社で使えるとき
  const showCalendar = widgetAvailable(states, "calendar");
  // 本人ページ(PRIVATE)は、本部(MAS)・運営には出さない。一般スタッフにだけ出す（代表決定 2026-12-02）
  const showPrivate = !(isMas || isPlatform);

  // DO'reS運営として「所属以外の会社に入っている」間だけ、上に帯を出す（追加2）
  let ops: { companyName: string; sessionId: string } | null = null;
  if (me) {
    const { data: homeTenantId } = await supabase.rpc("current_tenant_id");
    const { data: sess } = await supabase
      .from("company_access_sessions")
      .select("id, target_tenant_id, tenants(display_name)")
      .is("exited_at", null)
      .order("entered_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const s = sess as unknown as
      | { id: string; target_tenant_id: string; tenants: { display_name: string } | null }
      | null;
    if (s && homeTenantId && s.target_tenant_id !== homeTenantId) {
      ops = { companyName: s.tenants?.display_name ?? "会社", sessionId: s.id };
    }
  }

  return (
    <>
      {ops && (
        <OpsBanner
          companyName={ops.companyName}
          sessionId={ops.sessionId}
          platformUrl={PLATFORM_URL}
        />
      )}
      <AppShell
        companyName={branding.companyName}
        storeName={storeName}
        backgroundUrl={branding.backgroundUrl}
        showReport={showReport}
        showTasks={showTasks}
        showCalendar={showCalendar}
        showPrivate={showPrivate}
      >
        {children}
      </AppShell>
    </>
  );
}
