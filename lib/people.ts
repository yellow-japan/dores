import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 人材ページ（本部・エリア長・店長の道具）用のデータ。
 * 見える範囲は RLS（can_see_person）に任せる：本部=全員 / エリア長=担当エリア / 店長=自店 / 本人=自分。
 * 主役はニックネーム（display_name）。本名はここでは扱わない（個人ページの「個人情報」だけ）。
 */

// 社員かアルバイトか（番号の付け方で判定：YA… = アルバイト、Y… = 社員）
export function kindOfCode(code: string): "employee" | "part" {
  return /^YA/i.test(code) ? "part" : "employee";
}
export const kindLabel: Record<string, string> = { employee: "社員", part: "アルバイト" };

export type PersonLite = {
  id: string;
  display_name: string;
  employee_code: string;
  auth_user_id: string | null;
  employment_status: string;
  kind: "employee" | "part";
  store_id: string | null;
  store_name: string | null;
  area_id: string | null;
  position: string | null;      // 役職の表示（店長/スーパーバイザー/本部）。なしは null
  rank_name: string | null;
  isTopDreamer: boolean;
  joined_on: string | null;
  left_on: string | null;
  roles: string[];
};

type RawPerson = {
  id: string;
  display_name: string;
  employee_code: string;
  auth_user_id: string | null;
  employment_status: string;
  joined_on: string | null;
  left_on: string | null;
  is_top_dreamer: boolean | null;
  assignments: {
    store_id: string | null;
    position: string | null;
    end_on: string | null;
    assignment_type: string;
    stores: { name: string; area_id: string | null } | null;
  }[];
  rank_history: { rank_id: string; achieved_on: string; ranks: { name: string } | null }[];
  role_grants: { role: string; end_on: string | null }[];
};

// 役職の付与（LEA/AREA/MGR/MAS）を日本語の役職名に。区分だけ（MEM/PART）は役職なし＝null。
const POSITION_ROLE: Record<string, string> = { MAS: "本部", AREA: "スーパーバイザー", MGR: "マネージャー", LEA: "店長" };
// 一番上の役職を選ぶための強さ（本部 > SV＝マネージャー > 店長）
const ROLE_RANK: Record<string, number> = { MAS: 4, AREA: 3, MGR: 3, LEA: 2 };
// 区分（社員/アルバイト）は role で決める：PART=アルバイト、社員系ロールがあれば社員。無ければ番号で推定。
function kindOfRoles(roles: string[], code: string): "employee" | "part" {
  if (roles.includes("PART")) return "part";
  if (roles.some((r) => ["MEM", "LEA", "AREA", "MGR", "MAS"].includes(r))) return "employee";
  return kindOfCode(code);
}

function shape(p: RawPerson): PersonLite {
  const cur = p.assignments
    ?.filter((a) => a.end_on === null && a.store_id)
    .sort((x, y) => Number(y.assignment_type === "primary") - Number(x.assignment_type === "primary"))[0];
  const rank = (p.rank_history ?? [])
    .slice()
    .sort((a, b) => (a.achieved_on < b.achieved_on ? 1 : -1))[0];
  const roles = [...new Set((p.role_grants ?? []).filter((g) => g.end_on === null).map((g) => g.role))];
  const posRole = roles.filter((r) => r in POSITION_ROLE).sort((a, b) => ROLE_RANK[b] - ROLE_RANK[a])[0] ?? null;
  return {
    id: p.id,
    display_name: p.display_name,
    employee_code: p.employee_code,
    auth_user_id: p.auth_user_id,
    employment_status: p.employment_status,
    kind: kindOfRoles(roles, p.employee_code),
    store_id: cur?.store_id ?? null,
    store_name: cur?.stores?.name ?? null,
    area_id: cur?.stores?.area_id ?? null,
    position: posRole ? POSITION_ROLE[posRole] : null,
    rank_name: rank?.ranks?.name ?? null,
    isTopDreamer: p.is_top_dreamer === true,
    joined_on: p.joined_on,
    left_on: p.left_on,
    roles,
  };
}

// rank_history は people への外部キーが2本ある（person_id と changed_by）。
// どちらで結ぶか明示しないと embed があいまいになりエラーになるため、person_id の外部キーを指定する。
const SELECT =
  "id, display_name, employee_code, auth_user_id, employment_status, joined_on, left_on, is_top_dreamer, " +
  "assignments(store_id, position, end_on, assignment_type, stores(name, area_id)), " +
  "rank_history!rank_history_person_id_fkey(rank_id, achieved_on, ranks(name)), " +
  "role_grants(role, end_on)";

export const roleLabel: Record<string, string> = {
  MAS: "本部", AREA: "スーパーバイザー", MGR: "マネージャー", LEA: "店長", MEM: "社員", PART: "アルバイト", FC: "FC",
};

// 読み込みでエラーが出たら、握りつぶさずログに残して投げる（画面側で「読み込みに失敗しました」を出す）。
function throwIfError(error: { message?: string } | null, where: string): void {
  if (error) {
    console.error(`[people] ${where} の読み込みに失敗:`, error.message ?? error);
    throw new Error(`${where}の読み込みに失敗しました（${error.message ?? "原因不明"}）`);
  }
}

// 見える範囲の在籍者（退職を除く）。RLS により範囲は自動で絞られる。
export async function listVisiblePeople(supabase: SupabaseClient): Promise<PersonLite[]> {
  const { data, error } = await supabase
    .from("people")
    .select(SELECT)
    .not("employment_status", "in", "(resigned,merged)"); // まとめた重複（merged）も出さない
  throwIfError(error, "人材一覧");
  return ((data ?? []) as unknown as RawPerson[]).map(shape);
}

// 見える範囲の退職者（退職フォルダー用）。退職日の新しい順。RLS で範囲は自動で絞られる。
export async function listResignedPeople(supabase: SupabaseClient): Promise<PersonLite[]> {
  const { data, error } = await supabase
    .from("people")
    .select(SELECT)
    .eq("employment_status", "resigned");
  throwIfError(error, "退職者一覧");
  return ((data ?? []) as unknown as RawPerson[])
    .map(shape)
    .sort((a, b) => (b.left_on ?? "").localeCompare(a.left_on ?? ""));
}

// ある店舗の在籍者（退職を除く）。
export async function listStorePeople(
  supabase: SupabaseClient,
  storeId: string,
): Promise<PersonLite[]> {
  // assignments 経由だと RLS の都合で取りこぼすため、人を取ってから店舗で絞る
  const all = await listVisiblePeople(supabase);
  return all.filter((p) => p.store_id === storeId);
}

// いま有効な登録リンク（送付済み）の person_id 集合
export async function activeInviteSet(supabase: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("registration_invites")
    .select("person_id")
    .eq("status", "active");
  throwIfError(error, "登録リンク");
  return new Set((data ?? []).map((r) => r.person_id as string));
}

// 登録リンクの進み具合（店長の「登録」の列で、本人がどこで止まっているかを出す）。
//  列がまだ無い（本番で SQL を Run する前）・読めないときは空にする（一覧は止めない）。
export type InviteProgress = Record<string, { step: string; at: string | null }>;
export async function inviteProgressMap(supabase: SupabaseClient): Promise<InviteProgress> {
  const { data, error } = await supabase.from("registration_invites").select("person_id, last_step, last_step_at").eq("status", "active").not("last_step", "is", null);
  if (error) return {};
  const out: InviteProgress = {};
  for (const r of (data ?? []) as { person_id: string; last_step: string; last_step_at: string | null }[]) out[r.person_id] = { step: r.last_step, at: r.last_step_at };
  return out;
}
// 未登録の人のバッジ：止まっているところがあれば、そちらを出す
export function stuckBadge(pr: { step: string } | undefined): { t: string; c: string } | null {
  if (!pr) return null;
  if (pr.step === "opened") return { t: "リンクを開いた", c: "bg-[#E3ECF5] text-[#2F5D8A]" };
  if (pr.step === "code_sent") return { t: "メールで止まっています", c: "bg-surface-soft text-accent-strong" };
  if (pr.step === "code_ok") return { t: "パスワードの画面で止まっています", c: "bg-surface-soft text-accent-strong" };
  if (pr.step === "failed") return { t: "最後で止まっています", c: "bg-[#FBE9E4] text-danger" };
  return null;
}

export type StoreSummary = {
  id: string;
  name: string;
  area_id: string | null;
  employees: number;
  parts: number;
  registered: number;
  total: number;
};

// 店舗ごとの人数・登録の進み。見える人だけを数える。
export function storeSummaries(people: PersonLite[]): StoreSummary[] {
  const byStore = new Map<string, StoreSummary>();
  for (const p of people) {
    if (!p.store_id || !p.store_name) continue;
    let s = byStore.get(p.store_id);
    if (!s) {
      s = { id: p.store_id, name: p.store_name, area_id: p.area_id, employees: 0, parts: 0, registered: 0, total: 0 };
      byStore.set(p.store_id, s);
    }
    s.total++;
    if (p.kind === "part") s.parts++;
    else s.employees++;
    if (p.auth_user_id) s.registered++;
  }
  return [...byStore.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

// 人材ページを使える人か（本部の道具：MAS / AREA / MGR / LEA、または有効な「見られる段階」を持つ人）
export const canUsePeopleTool = cache(
  async (supabase: SupabaseClient, meId: string): Promise<boolean> => {
    const today = new Date().toISOString().slice(0, 10);
    const [roleRes, ovrRes] = await Promise.all([
      supabase.from("role_grants").select("id")
        .eq("person_id", meId).in("role", ["MAS", "AREA", "MGR", "LEA"])
        .is("end_on", null).lte("start_on", today).limit(1),
      supabase.from("access_overrides").select("id, expires_on")
        .eq("person_id", meId).lte("starts_on", today).limit(5),
    ]);
    if ((roleRes.data?.length ?? 0) > 0) return true;
    return ((ovrRes.data ?? []) as { expires_on: string | null }[])
      .some((o) => o.expires_on === null || o.expires_on >= today);
  },
);

// ランクの選択肢（絞り込み用）。無ければ空（UIは「未設定」を出す）。
export async function listRanks(
  supabase: SupabaseClient,
): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase.from("ranks").select("id, name").order("sort_order");
  throwIfError(error, "ランク一覧");
  return (data ?? []).map((r) => ({ id: r.id, name: r.name as string }));
}

// ---- 立場カード（本部の設定）用 ----
export type RankOpt = { id: string; name: string; kind: "part" | "employee" | null };
export type StoreOpt = { id: string; name: string; area_id: string | null; area_name: string | null };
export type PositionOptions = {
  ranks: RankOpt[];
  stores: StoreOpt[];
  areas: { id: string; name: string }[];
};

// 立場カードの選択肢（ランク（区分つき）・店・エリア）。見える範囲は RLS が絞る。
export async function loadPositionOptions(supabase: SupabaseClient): Promise<PositionOptions> {
  const [rankRes, storeRes, areaRes] = await Promise.all([
    supabase.from("ranks").select("id, name, kind").order("sort_order"),
    supabase.from("stores").select("id, name, area_id, status, store_code, areas(name)").order("store_code"),
    supabase.from("areas").select("id, name").order("name"),
  ]);
  throwIfError(rankRes.error, "ランク選択肢");
  throwIfError(storeRes.error, "店舗選択肢");
  throwIfError(areaRes.error, "エリア選択肢");
  const ranks = ((rankRes.data ?? []) as { id: string; name: string; kind: string | null }[])
    .map((r) => ({ id: r.id, name: r.name, kind: (r.kind as "part" | "employee" | null) }));
  const stores = ((storeRes.data ?? []) as unknown as { id: string; name: string; area_id: string | null; status: string; areas: { name: string } | null }[])
    .filter((s) => s.status !== "closed")
    .map((s) => ({ id: s.id, name: s.name, area_id: s.area_id, area_name: s.areas?.name ?? null }));
  const areas = ((areaRes.data ?? []) as { id: string; name: string }[]);
  return { ranks, stores, areas };
}

export type PositionRole = { role: "LEA" | "AREA" | "MGR" | "MAS"; scope: "all" | "area" | "store"; scope_id: string | null };
export type AccessOverride = { level: "LEA" | "AREA" | "MAS"; scope_ids: string[]; expires_on: string | null };
export type PersonPosition = {
  kind: "employee" | "part";
  roles: PositionRole[];          // 役職は複数持てる（なし＝空）
  primary_store_id: string | null;
  concurrent_store_ids: string[];
  rank_id: string | null;
  is_top_dreamer: boolean;
  daily_report_exempt: boolean; // 日報を書かない人（代表など）
  override: AccessOverride | null; // 人ごとの「見られる段階」（期限内のみ）
};

// その人の「今の立場」（カードの初期値）。RLS により見てよい人だけ取れる。
export async function loadPersonPosition(
  supabase: SupabaseClient,
  personId: string,
): Promise<PersonPosition> {
  const today = new Date().toISOString().slice(0, 10);
  const [grantRes, asgRes, rankRes, pRes, ovrRes] = await Promise.all([
    supabase.from("role_grants").select("role, scope, scope_id")
      .eq("person_id", personId).is("end_on", null).in("role", ["MAS", "AREA", "MGR", "LEA", "MEM", "PART"]),
    supabase.from("assignments").select("store_id, assignment_type, start_on")
      .eq("person_id", personId).is("end_on", null).not("store_id", "is", null)
      .order("start_on", { ascending: false }),
    supabase.from("rank_history").select("rank_id, achieved_on")
      .eq("person_id", personId).order("achieved_on", { ascending: false }).limit(1),
    supabase.from("people").select("is_top_dreamer, daily_report_exempt").eq("id", personId).maybeSingle(),
    supabase.from("access_overrides").select("level, scope_id, expires_on").eq("person_id", personId),
  ]);
  const grants = (grantRes.data ?? []) as { role: string; scope: string; scope_id: string | null }[];
  const kind: "employee" | "part" = grants.some((g) => g.role === "PART") ? "part" : "employee";
  const roles: PositionRole[] = grants
    .filter((g) => ["LEA", "AREA", "MGR", "MAS"].includes(g.role))
    .map((g) => ({ role: g.role as PositionRole["role"], scope: g.scope as PositionRole["scope"], scope_id: g.scope_id }));
  const asg = (asgRes.data ?? []) as { store_id: string; assignment_type: string }[];
  const primary = asg.find((a) => a.assignment_type === "primary")?.store_id ?? null;
  const concurrent = asg.filter((a) => a.assignment_type === "concurrent").map((a) => a.store_id);
  const rankId = ((rankRes.data ?? []) as { rank_id: string }[])[0]?.rank_id ?? null;
  const td = (pRes.data as { is_top_dreamer: boolean } | null)?.is_top_dreamer === true;
  const exempt = (pRes.data as { daily_report_exempt: boolean } | null)?.daily_report_exempt === true;
  // 見られる段階（期限内のものだけ）。同じ level でまとめる。
  const ovrRows = ((ovrRes.data ?? []) as { level: string; scope_id: string | null; expires_on: string | null }[])
    .filter((o) => o.expires_on === null || o.expires_on >= today);
  let override: AccessOverride | null = null;
  if (ovrRows.length > 0) {
    const level = ovrRows[0].level as AccessOverride["level"];
    override = {
      level,
      scope_ids: ovrRows.filter((o) => o.scope_id).map((o) => o.scope_id as string),
      expires_on: ovrRows[0].expires_on,
    };
  }
  return { kind, roles, primary_store_id: primary, concurrent_store_ids: concurrent, rank_id: rankId, is_top_dreamer: td, daily_report_exempt: exempt, override };
}
