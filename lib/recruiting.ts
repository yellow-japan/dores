import type { SupabaseClient } from "@supabase/supabase-js";

// アルバイト採用 v1 のデータ層。応募者の個人情報は get_application 経由（開いたら記録）。見える範囲は RLS。

export type AppStatus = "applied" | "hired" | "rejected";
export const APP_STATUS_LABEL: Record<AppStatus, string> = { applied: "応募", hired: "採用", rejected: "不採用" };

export type ApplicationRow = {
  id: string;
  applicant_name: string | null;
  store_name: string | null;
  source_name: string | null;
  status: AppStatus;
  interview_on: string;
  decided_by_name: string | null;
  decided_at: string | null;
  hired_name: string | null; // 採用したあとの名簿の名前（ニックネーム）
  hired_code: string | null; // YA番号
};

type RawApp = {
  id: string; applicant_name: string | null; status: AppStatus; interview_on: string; decided_at: string | null;
  stores: { name: string } | null; recruit_sources: { name: string } | null; decider: { display_name: string } | null;
  hired_nickname: string | null; hired: { display_name: string; employee_code: string } | null;
};

const APP_SELECT = "id, applicant_name, status, interview_on, decided_at, hired_nickname, stores(name), recruit_sources(name), decider:decided_by(display_name), hired:hired_person_id(display_name, employee_code)";
// 採用したあとの名前：名簿が見えればその名前と番号、見えなければ採用のときのニックネーム
const hiredOf = (a: RawApp) => ({ hired_name: a.hired?.display_name ?? a.hired_nickname ?? null, hired_code: a.hired?.employee_code ?? null });

export async function isRecruiter(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase.rpc("is_recruiter");
  return data === true;
}

export async function getApplications(supabase: SupabaseClient): Promise<ApplicationRow[]> {
  const { data } = await supabase.from("applications").select(APP_SELECT).order("interview_on", { ascending: false });
  return ((data ?? []) as unknown as RawApp[]).map((a) => ({
    id: a.id, applicant_name: a.applicant_name, store_name: a.stores?.name ?? null, source_name: a.recruit_sources?.name ?? null,
    status: a.status, interview_on: a.interview_on, decided_by_name: a.decider?.display_name ?? null, decided_at: a.decided_at, ...hiredOf(a),
  }));
}

export type AppPrivate = {
  purged: boolean;
  contact: string | null; age: number | null; answers: Record<string, unknown>;
  school: string | null; school_year: string | null; origin: string | null; residence: string | null;
  minutes_to_store: number | null; past_jobs: string | null; impression: string | null; stars: number | null;
};
export type ApplicationDetail = {
  row: ApplicationRow;
  hiredPersonId: string | null;
  // 開いたら記録される個人情報
  priv: AppPrivate | null;
} | null;

export async function getApplicationDetail(supabase: SupabaseClient, id: string): Promise<ApplicationDetail> {
  const { data } = await supabase.from("applications")
    .select(APP_SELECT + ", hired_person_id").eq("id", id).maybeSingle();
  if (!data) return null;
  const a = data as unknown as RawApp & { hired_person_id: string | null };
  // 個人情報を開く（記録が残る）
  const { data: p } = await supabase.rpc("get_application", { p_app: id });
  const pj = (p ?? null) as AppPrivate | null;
  return {
    row: {
      id: a.id, applicant_name: a.applicant_name, store_name: a.stores?.name ?? null, source_name: a.recruit_sources?.name ?? null,
      status: a.status, interview_on: a.interview_on, decided_by_name: a.decider?.display_name ?? null, decided_at: a.decided_at, ...hiredOf(a),
    },
    hiredPersonId: a.hired_person_id,
    priv: pj,
  };
}

export type RecruitOptions = {
  isMas: boolean;
  sources: { id: string; name: string }[];
  interviewers: { id: string; name: string }[];      // 面接官の候補（社員）
  departments: { id: string; name: string; is_recruiting: boolean }[];
};
export async function getRecruitOptions(supabase: SupabaseClient): Promise<RecruitOptions> {
  const { data: isMas } = await supabase.rpc("is_mas");
  if (isMas === true) await supabase.rpc("recruit_seed_sources").then(() => {}, () => {});
  const [{ data: sources }, { data: people }, { data: depts }] = await Promise.all([
    supabase.from("recruit_sources").select("id, name").eq("is_active", true).order("sort_order"),
    supabase.from("people").select("id, display_name").order("employee_code"),
    isMas === true ? supabase.from("departments").select("id, name, is_recruiting").order("sort_order") : Promise.resolve({ data: [] }),
  ]);
  return {
    isMas: isMas === true,
    sources: (sources ?? []) as { id: string; name: string }[],
    interviewers: ((people ?? []) as { id: string; display_name: string }[]).map((p) => ({ id: p.id, name: p.display_name })),
    departments: (depts ?? []) as { id: string; name: string; is_recruiting: boolean }[],
  };
}

export type SessionRow = { id: string; label: string; expires_at: string; used_count: number; revoked_at: string | null; is_open: boolean; url_token: string | null };
export async function getSessions(supabase: SupabaseClient): Promise<SessionRow[]> {
  const { data } = await supabase.from("interview_sessions")
    .select("id, label, expires_at, used_count, revoked_at, is_open, url_token")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  return (data ?? []) as SessionRow[];
}

// ---- 分析 ----
export type FunnelRow = { ym: string; store_name: string | null; area_name: string | null; source_name: string | null; applied: number; hired: number };
export async function getFunnel(supabase: SupabaseClient, from: string, to: string): Promise<FunnelRow[]> {
  const { data } = await supabase.rpc("recruit_funnel", { p_from: from, p_to: to });
  return ((data ?? []) as { ym: string; store_name: string | null; area_name: string | null; source_name: string | null; applied: number; hired: number }[])
    .map((r) => ({ ym: r.ym, store_name: r.store_name, area_name: r.area_name, source_name: r.source_name, applied: Number(r.applied), hired: Number(r.hired) }));
}
export type RateRow = { interviewer_name: string; decided: number; hired: number; rejected: number };
export async function getRecruiterRates(supabase: SupabaseClient, from: string, to: string): Promise<RateRow[]> {
  const { data } = await supabase.rpc("recruiter_rates", { p_from: from, p_to: to });
  return ((data ?? []) as { interviewer_name: string; decided: number; hired: number; rejected: number }[])
    .map((r) => ({ interviewer_name: r.interviewer_name, decided: Number(r.decided), hired: Number(r.hired), rejected: Number(r.rejected) }));
}
export type RetentionRow = { interviewer_name: string; hired: number; elig1: number; stay1: number; elig3: number; stay3: number; elig6: number; stay6: number };
export async function getRetention(supabase: SupabaseClient): Promise<RetentionRow[]> {
  const { data } = await supabase.rpc("recruiter_retention");
  return ((data ?? []) as Record<string, string>[]).map((r) => ({
    interviewer_name: r.interviewer_name, hired: Number(r.hired),
    elig1: Number(r.elig1), stay1: Number(r.stay1), elig3: Number(r.elig3), stay3: Number(r.stay3), elig6: Number(r.elig6), stay6: Number(r.stay6),
  }));
}

export function pct(num: number, den: number): string {
  if (!den) return "—";
  return `${Math.round((num / den) * 100)}%`;
}

// ---- 分析v2（絞り込み×切り口） ----
export type AnalyticsGroup = "month" | "area" | "store" | "interviewer" | "source";
export type AnalyticsRow = {
  gkey: string; label: string;
  applied: number; hired: number; rejected: number; pending: number;
  stay3_elig: number; stay3_stay: number;
};
export type AnalyticsFilters = { from: string; to: string; area: string | null; store: string | null; interviewer: string | null };

export async function getAnalytics(
  supabase: SupabaseClient, f: AnalyticsFilters, group: AnalyticsGroup,
): Promise<AnalyticsRow[]> {
  const { data } = await supabase.rpc("recruit_analytics", {
    p_from: f.from, p_to: f.to, p_area: f.area, p_store: f.store, p_interviewer: f.interviewer, p_group: group,
  });
  return ((data ?? []) as Record<string, string>[]).map((r) => ({
    gkey: r.gkey, label: r.label,
    applied: Number(r.applied), hired: Number(r.hired), rejected: Number(r.rejected), pending: Number(r.pending),
    stay3_elig: Number(r.stay3_elig), stay3_stay: Number(r.stay3_stay),
  }));
}
