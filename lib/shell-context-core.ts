import type { SupabaseClient } from "@supabase/supabase-js";

// 画面の枠に要る「自分の」情報（my_shell_context() 1回）の読み込みと形。react に依存しない（pglite のテストから直接読む）。
// 関数がまだ本番に無い（SQL の Run 前）・失敗したときは null を返す → 呼ぶ側は今までのやり方で動く。
export type ShellContext = {
  personId: string | null;
  displayName: string | null;
  storeName: string | null;
  bgDim: boolean;
  isPart: boolean;
  canUseTasks: boolean;
  shiftStoreId: string | null;
  useShifts: boolean;
  useTimecard: boolean;
  homeTenantId: string | null;
  actingTenantId: string | null;
  companyName: string | null;
  backgroundPath: string | null;
  ops: { sessionId: string; companyName: string } | null;
};

type Row = {
  person_id: string | null; display_name: string | null; store_name: string | null; bg_dim: boolean | null;
  is_part: boolean | null; can_use_tasks: boolean | null; shift_store_id: string | null;
  use_shifts: boolean | null; use_timecard: boolean | null; home_tenant_id: string | null;
  acting_tenant_id: string | null; company_name: string | null; background_image_path: string | null;
  ops_session_id: string | null; ops_company_name: string | null;
};

export function toShellContext(row: Row | null | undefined): ShellContext | null {
  if (!row) return null;
  return {
    personId: row.person_id ?? null,
    displayName: row.display_name ?? null,
    storeName: row.store_name ?? null,
    bgDim: row.bg_dim === true,
    isPart: row.is_part === true,
    canUseTasks: row.can_use_tasks === true,
    shiftStoreId: row.shift_store_id ?? null,
    useShifts: row.use_shifts === true,
    useTimecard: row.use_timecard === true,
    homeTenantId: row.home_tenant_id ?? null,
    actingTenantId: row.acting_tenant_id ?? null,
    companyName: row.company_name ?? null,
    backgroundPath: row.background_image_path ?? null,
    ops: row.ops_session_id ? { sessionId: row.ops_session_id, companyName: row.ops_company_name ?? "会社" } : null,
  };
}

export async function fetchShellContext(supabase: Pick<SupabaseClient, "rpc">): Promise<ShellContext | null> {
  try {
    const { data, error } = await supabase.rpc("my_shell_context");
    if (error) return null;
    return toShellContext(Array.isArray(data) ? (data[0] as Row | undefined) : (data as Row | null));
  } catch {
    return null;
  }
}
