import type { SupabaseClient } from "@supabase/supabase-js";
import { jstToday, addDays } from "@/lib/daily-report";

// タスク v1 のデータ層。時刻は日本時間(JST)で考える。見える範囲は RLS が保証する。

export type TaskKind = "personal" | "store" | "department" | "broadcast";
export type TaskStatus = "todo" | "doing" | "done";

export const KIND_LABEL: Record<TaskKind, string> = {
  personal: "個人", store: "店舗", department: "部署", broadcast: "全店一斉",
};
export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "未着手", doing: "進行中", done: "完了",
};

export type TaskRow = {
  id: string;
  kind: TaskKind;
  title: string;
  due_on: string | null;
  status: TaskStatus;
  assignee_name: string | null;
  place: string | null;     // 店 or 部署 or 一斉
  overdue: boolean;
  over3: boolean;
};

type RawTask = {
  id: string; kind: TaskKind; title: string; due_on: string | null; status: TaskStatus;
  people: { display_name: string } | null;
  stores: { name: string } | null;
  departments: { name: string } | null;
};

function toRow(t: RawTask, today: string): TaskRow {
  const overdue = t.status !== "done" && !!t.due_on && t.due_on < today;
  const over3 = t.status !== "done" && !!t.due_on && t.due_on < addDays(today, -3);
  const place =
    t.kind === "store" ? (t.stores?.name ?? "店舗")
    : t.kind === "department" ? (t.departments?.name ?? "部署")
    : t.kind === "broadcast" ? "全店一斉" : null;
  return {
    id: t.id, kind: t.kind, title: t.title, due_on: t.due_on, status: t.status,
    assignee_name: t.people?.display_name ?? null, place, overdue, over3,
  };
}

const SELECT = "id, kind, title, due_on, status, people:assignee_person_id(display_name), stores(name), departments(name)";

// タスクを使える人か（社員。本部は常に可）
export async function canUseTasks(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase.rpc("can_use_tasks");
  return data === true;
}

// 自分のタスク（担当＝自分、または 自分が作った個人タスク）。期限切れを上に。
export async function getMyTasks(supabase: SupabaseClient, meId: string): Promise<TaskRow[]> {
  const today = jstToday();
  const { data } = await supabase
    .from("tasks").select(SELECT)
    .or(`assignee_person_id.eq.${meId},and(kind.eq.personal,created_by.eq.${meId})`)
    .order("due_on", { ascending: true, nullsFirst: false });
  const rows = ((data ?? []) as unknown as RawTask[]).map((t) => toRow(t, today));
  return sortTasks(rows);
}

// 見える範囲の期限切れタスク（店長・エリア長・本部・部署責任者の「期限切れ一覧」）。
export async function getOverdueTasks(supabase: SupabaseClient): Promise<TaskRow[]> {
  const today = jstToday();
  const { data } = await supabase
    .from("tasks").select(SELECT)
    .neq("status", "done").not("due_on", "is", null).lt("due_on", today)
    .order("due_on", { ascending: true });
  return ((data ?? []) as unknown as RawTask[]).map((t) => toRow(t, today));
}

// 一覧の並べ方：期限切れ→期限あり（近い順）→期限なし。完了は下。
export function sortTasks(rows: TaskRow[]): TaskRow[] {
  const rank = (r: TaskRow) => (r.status === "done" ? 3 : r.overdue ? 0 : r.due_on ? 1 : 2);
  return [...rows].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999");
  });
}

export type ChecklistItem = { id: string; label: string; done: boolean; done_by_name: string | null };
export type Extension = { from_due: string | null; to_due: string | null; reason: string; at: string; by_name: string | null };
export type Target = { store_id: string; store_name: string; status: "todo" | "done"; completed_by_name: string | null; completed_at: string | null; photo_path: string | null };

export type TaskDetail = {
  id: string; kind: TaskKind; title: string; body: string | null; due_on: string | null; status: TaskStatus;
  assignee_name: string | null; assignee_person_id: string | null; place: string | null;
  created_by_name: string | null; created_at: string;
  completed_at: string | null; completed_by_name: string | null; completed_on_time: boolean | null;
  canEdit: boolean;
  checklist: ChecklistItem[];
  extensions: Extension[];
  targets: Target[];           // 一斉のみ
  sourceNoticeTitle: string | null;
} | null;

export async function getTaskDetail(supabase: SupabaseClient, taskId: string): Promise<TaskDetail> {
  const { data } = await supabase
    .from("tasks")
    .select("id, kind, title, body, due_on, status, assignee_person_id, completed_at, completed_on_time, created_at, people:assignee_person_id(display_name), creator:created_by(display_name), completer:completed_by(display_name), stores(name), departments(name), notices:source_notice_id(title)")
    .eq("id", taskId).maybeSingle();
  if (!data) return null;
  const d = data as unknown as {
    id: string; kind: TaskKind; title: string; body: string | null; due_on: string | null; status: TaskStatus;
    assignee_person_id: string | null; completed_at: string | null; completed_on_time: boolean | null; created_at: string;
    people: { display_name: string } | null; creator: { display_name: string } | null; completer: { display_name: string } | null;
    stores: { name: string } | null; departments: { name: string } | null; notices: { title: string } | null;
  };
  const [{ data: cl }, { data: ex }, canEdit] = await Promise.all([
    supabase.from("task_checklist_items").select("id, label, done, by:done_by(display_name)").eq("task_id", taskId).order("sort_order"),
    supabase.from("task_extensions").select("from_due, to_due, reason, at, by:extended_by(display_name)").eq("task_id", taskId).order("at", { ascending: false }),
    supabase.rpc("can_edit_task", { p_task: taskId }).then((r) => r.data === true),
  ]);
  let targets: Target[] = [];
  if (d.kind === "broadcast") {
    const { data: tg } = await supabase
      .from("task_targets")
      .select("store_id, status, completed_at, photo_path, stores(name), by:completed_by(display_name)")
      .eq("task_id", taskId);
    targets = ((tg ?? []) as unknown as { store_id: string; status: "todo" | "done"; completed_at: string | null; photo_path: string | null; stores: { name: string } | null; by: { display_name: string } | null }[])
      .map((t) => ({ store_id: t.store_id, store_name: t.stores?.name ?? "店舗", status: t.status, completed_by_name: t.by?.display_name ?? null, completed_at: t.completed_at, photo_path: t.photo_path }))
      .sort((a, b) => a.store_name.localeCompare(b.store_name, "ja"));
  }
  const place = d.kind === "store" ? (d.stores?.name ?? "店舗") : d.kind === "department" ? (d.departments?.name ?? "部署") : d.kind === "broadcast" ? "全店一斉" : "個人";
  return {
    id: d.id, kind: d.kind, title: d.title, body: d.body, due_on: d.due_on, status: d.status,
    assignee_name: d.people?.display_name ?? null, assignee_person_id: d.assignee_person_id, place,
    created_by_name: d.creator?.display_name ?? null, created_at: d.created_at,
    completed_at: d.completed_at, completed_by_name: d.completer?.display_name ?? null, completed_on_time: d.completed_on_time,
    canEdit,
    checklist: ((cl ?? []) as unknown as { id: string; label: string; done: boolean; by: { display_name: string } | null }[])
      .map((c) => ({ id: c.id, label: c.label, done: c.done, done_by_name: c.by?.display_name ?? null })),
    extensions: ((ex ?? []) as unknown as { from_due: string | null; to_due: string | null; reason: string; at: string; by: { display_name: string } | null }[])
      .map((e) => ({ from_due: e.from_due, to_due: e.to_due, reason: e.reason, at: e.at, by_name: e.by?.display_name ?? null })),
    targets, sourceNoticeTitle: d.notices?.title ?? null,
  };
}

// ===== 作る側の選択肢 =====
export type CreateOptions = {
  canPersonal: boolean;
  managerStores: { id: string; name: string }[];   // 店舗タスクを作れる店（店長以上）
  myDepartments: { id: string; name: string }[];    // 部署タスクを作れる部署（責任者 or 本部）
  isMas: boolean;                                    // 一斉タスクを作れる
  allStores: { id: string; name: string }[];         // 一斉の対象店の選択肢（本部は全店）
  people: { id: string; name: string }[];            // 担当の選択肢（見える人）
};

export async function getCreateOptions(supabase: SupabaseClient, meId: string): Promise<CreateOptions> {
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: isMasData }, { data: grants }, { data: leads }, { data: people }] = await Promise.all([
    supabase.rpc("is_mas"),
    supabase.from("role_grants").select("role, scope, scope_id").eq("person_id", meId).is("end_on", null).lte("start_on", today),
    supabase.from("department_leads").select("department_id, departments(name)").eq("person_id", meId).is("end_on", null),
    supabase.from("people").select("id, display_name").order("employee_code"),
  ]);
  const isMas = isMasData === true;
  const g = (grants ?? []) as { role: string; scope: string; scope_id: string | null }[];

  // 店長以上として見られる店（＝店舗タスクを作れる店）
  const managerStores = new Map<string, { id: string; name: string }>();
  if (isMas) {
    const { data } = await supabase.from("stores").select("id, name").neq("status", "closed").order("name");
    (data ?? []).forEach((s) => managerStores.set(s.id, s));
  } else {
    const storeIds = g.filter((x) => x.role === "LEA" && x.scope === "store" && x.scope_id).map((x) => x.scope_id!);
    const areaIds = g.filter((x) => x.role === "AREA" && x.scope === "area" && x.scope_id).map((x) => x.scope_id!);
    const companyIds = g.filter((x) => x.role === "FC" && x.scope_id).map((x) => x.scope_id!);
    if (storeIds.length) { const { data } = await supabase.from("stores").select("id, name").in("id", storeIds); (data ?? []).forEach((s) => managerStores.set(s.id, s)); }
    if (areaIds.length) { const { data } = await supabase.from("stores").select("id, name").in("area_id", areaIds); (data ?? []).forEach((s) => managerStores.set(s.id, s)); }
    if (companyIds.length) { const { data } = await supabase.from("stores").select("id, name").in("company_id", companyIds).eq("operation_type", "fc"); (data ?? []).forEach((s) => managerStores.set(s.id, s)); }
  }

  // 責任者の部署（本部は全部署）
  let myDepartments: { id: string; name: string }[] = [];
  if (isMas) {
    const { data } = await supabase.from("departments").select("id, name").order("sort_order");
    myDepartments = (data ?? []) as { id: string; name: string }[];
  } else {
    myDepartments = ((leads ?? []) as unknown as { department_id: string; departments: { name: string } | null }[])
      .map((l) => ({ id: l.department_id, name: l.departments?.name ?? "部署" }));
  }

  // 一斉の対象店の選択肢（本部のみ使う）
  let allStores: { id: string; name: string }[] = [];
  if (isMas) {
    const { data } = await supabase.from("stores").select("id, name").neq("status", "closed").order("name");
    allStores = (data ?? []) as { id: string; name: string }[];
  }

  return {
    canPersonal: true,
    managerStores: [...managerStores.values()].sort((a, b) => a.name.localeCompare(b.name, "ja")),
    myDepartments,
    isMas,
    allStores,
    people: ((people ?? []) as { id: string; display_name: string }[]).map((p) => ({ id: p.id, name: p.display_name })),
  };
}

// 個人ページの「タスク」カード用：抱えている数・期限切れ・今月の完了率
export type PersonTaskSummary = { open: number; overdue: number; rate: number | null };
export async function getPersonTaskSummary(supabase: SupabaseClient, personId: string): Promise<PersonTaskSummary> {
  const today = jstToday();
  const from = today.slice(0, 7) + "-01";
  const [{ data: open }, { data: rate }] = await Promise.all([
    supabase.from("tasks").select("id, due_on, status").eq("assignee_person_id", personId).neq("status", "done"),
    supabase.rpc("task_rate_person", { p_person: personId, p_from: from, p_to: today }),
  ]);
  const rows = (open ?? []) as { id: string; due_on: string | null; status: string }[];
  const overdue = rows.filter((r) => r.due_on && r.due_on < today).length;
  const rr = (Array.isArray(rate) ? rate[0] : rate) as { total: number; done: number } | undefined;
  const total = rr?.total ?? 0;
  const r = total > 0 ? Math.round(((rr?.done ?? 0) / total) * 100) : null;
  return { open: rows.length, overdue, rate: r };
}
