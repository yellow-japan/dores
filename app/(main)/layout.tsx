import { createClient } from "@/lib/supabase/server";
import AppShell from "@/components/AppShell";
import OpsBanner from "@/components/platform/OpsBanner";
import LineBrowserNotice from "@/components/LineBrowserNotice";
import { getMe, getActingTenantId, getStoreName, backgroundUrlFor } from "@/lib/data";
import { featureStates, widgetAvailable, stateOf, type FeatureState } from "@/lib/widgets";
import { canUseTasks } from "@/lib/tasks";
import { myStoreShiftFlags } from "@/lib/shift-store";
import { getShellContext, type ShellContext } from "@/lib/shell-context";
import type { SupabaseClient } from "@supabase/supabase-js";

const PLATFORM_URL =
  process.env.NEXT_PUBLIC_PLATFORM_URL ?? "https://dores-home.vercel.app";

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  // 未ログインは middleware(proxy) が /login に送るので、ここでは本人情報と設定を取る。
  // 枠に要る「自分の」情報は my_shell_context() 1回（会社の機能の状態と同時に）。
  const supabase = await createClient();
  const [ctx, states] = await Promise.all([getShellContext(supabase), featureStates(supabase)]);
  const shell = ctx ?? (await legacyShell(supabase, states));

  const backgroundUrl = await backgroundUrlFor(supabase, shell.backgroundPath);
  const me = shell.personId;
  // 日報のドック。アルバイトで店のシフトがオンなら、日報のかわりにシフトを出す（下の showShift）
  const showShift0 = widgetAvailable(states, "shift") && !!shell.personId && shell.useShifts;
  const showReport = widgetAvailable(states, "dailyReport") && !(shell.isPart && showShift0);
  // タスクのドックは、会社で使える＆本人が社員のときだけ
  const showTasks = widgetAvailable(states, "task") && !!me && shell.canUseTasks;
  // カレンダーのドックは、会社で使えるとき
  const showCalendar = widgetAvailable(states, "calendar");
  // シフトのドックは、会社で使える＆本人の店の use_shifts がオンのとき（店ごと）
  const showShift = showShift0;
  // 本人ページ（マイページ・前の PRIVATE）は全員に出す（本部・運営も通知を受け取る側なので。代表決定 2026-12-12）
  const showPrivate = true;
  // 通知のベル（未確認件数）は、通知が使える会社の社員以上。アルバイトは「店の」シフトがオンのときだけ（シフトの通知を受け取るため）。
  const showBell = stateOf(states, "notifications") === "available" && !!me && (!shell.isPart || shell.useShifts);
  // DO'reS運営として「所属以外の会社に入っている」間だけ、上に帯を出す（追加2）
  const ops = shell.ops;
  const companyName = shell.companyName ?? "yellow.inc";
  const storeName = shell.storeName;
  const bgDim = shell.bgDim;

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
        companyName={companyName}
        storeName={storeName}
        backgroundUrl={backgroundUrl}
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

// my_shell_context() がまだ本番に無いとき（SQL の Run 前）・失敗したときの、今までのやり方（答えは同じ）。
async function legacyShell(supabase: SupabaseClient, states: Map<string, FeatureState>): Promise<ShellContext> {
  const [me, actingId] = await Promise.all([getMe(supabase), getActingTenantId(supabase)]);
  const [tenantRes, storeName, bgRes, shiftFlags, isPartRes, canTasks, homeRes, sessRes] = await Promise.all([
    actingId ? supabase.from("tenants").select("display_name, background_image_path").eq("id", actingId).maybeSingle() : Promise.resolve({ data: null }),
    me ? getStoreName(supabase, me.id) : Promise.resolve(null),
    me ? supabase.from("people").select("bg_dim").eq("id", me.id).maybeSingle() : Promise.resolve({ data: null }),
    me && widgetAvailable(states, "shift") ? myStoreShiftFlags(supabase, me.id) : Promise.resolve({ storeId: null, useShifts: false, useTimecard: false }),
    me ? supabase.rpc("am_i_part") : Promise.resolve({ data: false }),
    me && widgetAvailable(states, "task") ? canUseTasks(supabase) : Promise.resolve(false),
    me ? supabase.rpc("current_tenant_id") : Promise.resolve({ data: null }),
    me
      ? supabase.from("company_access_sessions").select("id, target_tenant_id, tenants(display_name)")
          .eq("person_id", me.id).is("exited_at", null).order("entered_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const t = tenantRes.data as { display_name: string; background_image_path: string | null } | null;
  const home = (homeRes.data as string | null) ?? null;
  const sess = sessRes.data as unknown as { id: string; target_tenant_id: string; tenants: { display_name: string } | null } | null;
  return {
    personId: me?.id ?? null,
    displayName: me?.display_name ?? null,
    storeName,
    bgDim: ((bgRes.data as { bg_dim?: boolean } | null)?.bg_dim ?? false) === true,
    isPart: isPartRes.data === true,
    canUseTasks: canTasks,
    shiftStoreId: shiftFlags.storeId,
    useShifts: shiftFlags.useShifts,
    useTimecard: shiftFlags.useTimecard,
    homeTenantId: home,
    actingTenantId: actingId,
    companyName: t?.display_name ?? null,
    backgroundPath: t?.background_image_path ?? null,
    ops: sess && home && sess.target_tenant_id !== home ? { sessionId: sess.id, companyName: sess.tenants?.display_name ?? "会社" } : null,
  };
}
