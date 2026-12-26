import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMe, getIsMas } from "@/lib/data";
import { canUsePeopleTool, kindOfCode, loadPositionOptions, loadPersonPosition } from "@/lib/people";
import { featureStates, widgetAvailable, stateOf } from "@/lib/widgets";
import { getPersonDailySummary } from "@/lib/daily-report";
import { getPersonTaskSummary } from "@/lib/tasks";
import PersonView, { type HistoryRow } from "@/components/people/PersonView";
import MergePersonCard, { type MergedInfo, type MergedChild } from "@/components/people/MergePersonCard";

function tenure(joined: string | null): string | null {
  if (!joined) return null;
  const j = new Date(joined), now = new Date();
  let months = (now.getFullYear() - j.getFullYear()) * 12 + (now.getMonth() - j.getMonth());
  if (now.getDate() < j.getDate()) months--;
  if (months < 0) return "入社まもなく";
  const y = Math.floor(months / 12), m = months % 12;
  if (y === 0) return `入社 ${m}か月`;
  return `入社 ${y}年${m > 0 ? m + "か月" : "目"}`;
}

const empLabel: Record<string, string> = { active: "在籍", leave: "休職", resigned: "退職", merged: "重複（まとめた）" };
const codeKindLabel: Record<string, string> = { employee: "社員番号", part_time: "アルバイト番号", legacy: "旧番号" };

export default async function PersonPage({ params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  const supabase = await createClient();
  const me = await getMe(supabase);

  // 人材は「開発と反映」の出し分けに従う（出さない/準備中なら本部でも開けない）
  if (stateOf(await featureStates(supabase), "people") !== "available") {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この会社では「人材」はまだ使えません。</p>
      </div>
    );
  }

  const canUse = me ? await canUsePeopleTool(supabase, me.id) : false;
  if (!canUse) {
    return (
      <div className="space-y-4">
        <h1 className="dores-title text-xl font-black text-white">人材</h1>
        <p className="rounded-xl bg-black/85 px-3 py-3 text-sm text-white/85">この画面は、本部・エリア長・店長が使えます。</p>
      </div>
    );
  }

  // 本人（RLS can_see_person により、見てよい人だけ取れる）。取れなければ 404。
  const { data: person } = await supabase
    .from("people")
    .select("id, display_name, employee_code, auth_user_id, employment_status, joined_on")
    .eq("id", personId)
    .maybeSingle();
  if (!person) notFound();

  const kind = kindOfCode(person.employee_code);

  const [isMas, states, asgRes, rankRes, codeRes, invRes, roleRes] = await Promise.all([
    getIsMas(supabase),
    featureStates(supabase),
    supabase.from("assignments").select("store_id, position, assignment_type, start_on, end_on, stores(name), departments(name)").eq("person_id", personId).order("start_on", { ascending: false }),
    supabase.from("rank_history").select("achieved_on, basis, ranks(name)").eq("person_id", personId).order("achieved_on", { ascending: false }),
    supabase.from("person_codes").select("code, kind, status, start_on").eq("person_id", personId).order("start_on", { ascending: false }),
    supabase.from("registration_invites").select("id").eq("person_id", personId).eq("status", "active").limit(1),
    me ? supabase.from("role_grants").select("role").eq("person_id", me.id).is("end_on", null) : Promise.resolve({ data: [] as { role: string }[] }),
  ]);

  type Asg = { store_id: string | null; position: string | null; assignment_type: string; start_on: string; end_on: string | null; stores: { name: string } | null; departments: { name: string } | null };
  const asg = (asgRes.data ?? []) as unknown as Asg[];
  const cur = asg.find((a) => a.end_on === null && (a.store_id || a.departments));
  const storeName = cur?.stores?.name ?? cur?.departments?.name ?? null;
  const positionLabel = cur?.position ?? null;

  type Rank = { achieved_on: string; basis: string | null; ranks: { name: string } | null };
  const ranks = (rankRes.data ?? []) as unknown as Rank[];
  const rankName = ranks[0]?.ranks?.name ?? null;

  const viewerRoles = ((roleRes.data ?? []) as { role: string }[]).map((r) => r.role);
  const isAreaOrMas = isMas || viewerRoles.includes("AREA");

  // 立場カード（区分・役職・ランク・所属）。本部は編集、ほかは閲覧。
  // ここが失敗しても、人物の基本情報は出せるように「立場カードだけ」落とす。
  let positionCard: { canEdit: boolean; options: Awaited<ReturnType<typeof loadPositionOptions>>; current: Awaited<ReturnType<typeof loadPersonPosition>> } | null = null;
  try {
    const [positionOptions, personPosition] = await Promise.all([
      loadPositionOptions(supabase),
      loadPersonPosition(supabase, personId),
    ]);
    positionCard = { canEdit: isMas, options: positionOptions, current: personPosition };
  } catch (e) {
    console.error("[people] 立場カードの読み込みに失敗:", e);
  }

  // 履歴（入社・所属・ランク・番号）
  const history: HistoryRow[] = [];
  if (person.joined_on) history.push({ kind: "join", when: person.joined_on, text: "入社" });
  for (const a of asg) {
    const place = a.stores?.name ?? a.departments?.name ?? "所属";
    const span = `${a.start_on}〜${a.end_on ?? "現在"}`;
    history.push({ kind: "assign", when: a.start_on, text: `${place}${a.position ? "・" + a.position : ""}（${span}）` });
  }
  for (const r of ranks) history.push({ kind: "rank", when: r.achieved_on, text: `ランク ${r.ranks?.name ?? "—"}` });
  for (const c of (codeRes.data ?? []) as { code: string; kind: string; status: string; start_on: string }[]) {
    history.push({ kind: "code", when: c.start_on, text: `${codeKindLabel[c.kind] ?? "番号"} ${c.code}${c.status === "past" ? "（過去）" : ""}` });
  }
  history.sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""));

  // 個人情報は「開いたときにだけ」取りに行く（get_person_private）。ここでは読まない＝最初の通信に個人情報は入らない。
  const show = {
    skillRadar: isAreaOrMas && widgetAvailable(states, "skillRadar"),
    dailyReport: kind === "employee" && widgetAvailable(states, "dailyReport"),
    storePage: kind === "employee" && widgetAvailable(states, "myStore"),
    tasks: kind === "employee" && widgetAvailable(states, "task"),
    quests: kind === "part" && widgetAvailable(states, "quests"),
    shifts: widgetAvailable(states, "shift"),
    interviewSheet: isAreaOrMas && widgetAvailable(states, "interviewSheet"),
    privateInfo: isMas,
    procedures: true,
  };

  // 同じ人としてまとめた記録（本部だけ読める）
  let mergedInfo: MergedInfo | null = null;
  let mergedChildren: MergedChild[] = [];
  if (isMas) {
    const { data: mg } = await supabase.from("people_merges").select("id, keep_id, dup_id, conflicts").is("undone_at", null).or(`dup_id.eq.${personId},keep_id.eq.${personId}`);
    const rows = (mg ?? []) as { id: string; keep_id: string; dup_id: string; conflicts: MergedInfo["conflicts"] }[];
    const ids = [...new Set(rows.flatMap((r) => [r.keep_id, r.dup_id]))];
    const { data: ppl } = ids.length ? await supabase.from("people").select("id, employee_code, display_name").in("id", ids) : { data: [] };
    const who = new Map(((ppl ?? []) as { id: string; employee_code: string; display_name: string }[]).map((x) => [x.id, x]));
    const asDup = rows.find((r) => r.dup_id === personId);
    if (asDup) mergedInfo = { mergeId: asDup.id, keepId: asDup.keep_id, keepCode: who.get(asDup.keep_id)?.employee_code ?? "", keepName: who.get(asDup.keep_id)?.display_name ?? "", conflicts: asDup.conflicts ?? [] };
    mergedChildren = rows.filter((r) => r.keep_id === personId).map((r) => ({ mergeId: r.id, dupId: r.dup_id, dupCode: who.get(r.dup_id)?.employee_code ?? "" }));
  }

  return (
    <>
    <PersonView
      personId={person.id}
      nickname={person.display_name}
      code={person.employee_code}
      kind={kind}
      storeName={storeName}
      tenureLabel={tenure(person.joined_on)}
      positionLabel={positionLabel}
      rankName={rankName}
      registered={!!person.auth_user_id}
      hasActiveInvite={(invRes.data?.length ?? 0) > 0}
      employmentLabel={empLabel[person.employment_status] ?? person.employment_status}
      isMas={isMas}
      employmentStatus={person.employment_status}
      pendingResignation={(await supabase.rpc("pending_resignation", { p_person: personId })).data ?? null}
      today={new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" })).toLocaleDateString("sv-SE")}
      roleWarnings={
        isMas && kind === "employee" && person.employment_status === "active"
          ? ((await supabase.rpc("resign_role_warnings", { p_person: personId })).data ?? []) as string[]
          : []
      }
      show={show}
      history={history}
      dailyCard={show.dailyReport ? await getPersonDailySummary(supabase, personId) : null}
      taskCard={show.tasks ? await getPersonTaskSummary(supabase, personId) : null}
      positionCard={positionCard}
      typeCheck={((await supabase.from("person_type_check").select("main, sub, balance, version, result").eq("person_id", personId).maybeSingle()).data) as { main: string[]; sub: string | null; balance: boolean; version: string | null; result: Record<string, unknown> | null } | null}
      typeCheckStatus={((await supabase.rpc("type_check_person_status", { p_person: personId })).data) as { visible: boolean; can_rate?: boolean; has_trial?: boolean; hidden?: boolean; my_rating?: string | null } | null}
    />
    {isMas && <div className="mt-4"><MergePersonCard personId={person.id} personCode={person.employee_code ?? ""} merged={mergedInfo} mergedChildren={mergedChildren} /></div>}
    </>
  );
}
