import { createClient } from "@/lib/supabase/server";
import AppShell from "@/components/AppShell";
import OpsBanner from "@/components/platform/OpsBanner";
import LineBrowserNotice from "@/components/LineBrowserNotice";
import { getMe, getBranding, getStoreName } from "@/lib/data";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { canUseTasks } from "@/lib/tasks";
import { myStoreShiftFlags } from "@/lib/shift-store";

const PLATFORM_URL =
  process.env.NEXT_PUBLIC_PLATFORM_URL ?? "https://dores-home.vercel.app";

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  // 未ログインは middleware が /login に送るので、ここでは本人情報と設定を並行取得する
  const supabase = await createClient();
  const [me, branding, states] = await Promise.all([
    getMe(supabase),
    getBranding(supabase),
    featureStates(supabase),
  ]);
  const storeName = me ? await getStoreName(supabase, me.id) : null;
  // 本人設定「背景を薄くする」
  const bgDim = me
    ? ((await supabase.from("people").select("bg_dim").eq("id", me.id).maybeSingle()).data?.bg_dim ?? false)
    : false;
  const showReport = widgetAvailable(states, "dailyReport");
  // タスクのドックは、会社で使える＆本人が社員のときだけ
  const showTasks = widgetAvailable(states, "task") && (me ? await canUseTasks(supabase) : false);
  // カレンダーのドックは、会社で使えるとき
  const showCalendar = widgetAvailable(states, "calendar");
  // シフトのドックは、会社で使える＆本人の店の use_shifts がオンのとき（店ごと）
  const shiftFlags = me && widgetAvailable(states, "shift") ? await myStoreShiftFlags(supabase, me.id) : { useShifts: false, useTimecard: false };
  const showShift = widgetAvailable(states, "shift") && shiftFlags.useShifts;
  // 本人ページ(PRIVATE)は全員に出す（本部・運営も通知を受け取る側なので。代表決定 2026-12-12）
  const showPrivate = true;
  // 通知のベル（未確認件数）は、通知が使える会社の社員以上。アルバイトは「店の」シフトがオンのときだけ（シフトの通知を受け取るため）。
  const isPart = me ? ((await supabase.rpc("am_i_part")).data === true) : false;
  const showBell = stateOf(states, "notifications") === "available" && !!me && (!isPart || shiftFlags.useShifts);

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
      <LineBrowserNotice />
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
        showShift={showShift}
        showPrivate={showPrivate}
        showBell={showBell}
        bgDim={bgDim}
      >
        {children}
      </AppShell>
    </>
  );
}
