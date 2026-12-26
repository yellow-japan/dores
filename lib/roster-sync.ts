// ポータル名簿 → DO'reS 反映（サーバー専用）。ポータルは読むだけ。反映は import_store/person/role（service_role）。
//  列の対応は scripts/import/import.mjs と同じ。読むのは必要な列だけ（メール・給与等は読まない）。
//  氏名は記録に残さない（旧番号だけ）。本物の名前・店名はコード/ログに出さない。
import type { SupabaseClient } from "@supabase/supabase-js";

const YELLOW = "0000ffff-0000-0000-0000-000000000001"; // 現状イエローのみ
const FC_NAMES = ["栃木", "所沢", "羽島"];
const isFc = (name: string) => FC_NAMES.some((k) => name.includes(k));

// 列をキーワードで探す（scripts/import/lib/csv.mjs と同じ）
function colIndex(header: string[], inc: string[] | string, exclude: string[] = []): number {
  const ks = Array.isArray(inc) ? inc : [inc];
  for (let i = 0; i < header.length; i++) {
    const h = (header[i] ?? "").normalize("NFKC").trim();
    if (ks.every((k) => h.includes(k)) && !exclude.some((x) => h.includes(x))) return i;
  }
  return -1;
}
const cell = (row: string[], i: number) => (i >= 0 && i < row.length ? (row[i] ?? "").normalize("NFKC").trim() : "");
const empStatus = (s: string) => (s.includes("退社") || s.includes("退職") ? "resigned" : s.includes("休") ? "leave" : "active");

export type SheetData = { header: string[]; rows: string[][] };
export async function readSheet(spreadsheetId: string, sheet: string, token: string): Promise<SheetData> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheet)}?majorDimension=ROWS`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`シート「${sheet}」を読めませんでした（${res.status}）。サービスアカウントに閲覧共有されているか・シート名をご確認ください。`);
  const json = (await res.json()) as { values?: unknown[][] };
  const values = (json.values ?? []).map((r) => r.map((c) => (c == null ? "" : String(c))));
  const header = (values[0] ?? []).map((h) => h.normalize("NFKC").trim());
  const rows = values.slice(1).filter((r) => r.some((c) => (c ?? "").trim() !== ""));
  return { header, rows };
}

export type ReviewItem = { type: string; legacy: string; reason: string; samePersonId?: string; portalName?: string };
type Op = { op: "add" | "resign" | "transfer" | "update_name"; kind: "employee" | "part_time"; legacy: string; name: string; status: string; store: string | null; leftOn: string | null };
type StoreRow = { dinii: string; name: string; area: string; op: "direct" | "fc"; lea: string; sv: string };
export type RosterCounts = { added: number; resigned: number; transferred: number; roles: number; review: number };
export type RosterPlan = {
  stores: StoreRow[]; ops: Op[];
  roleGrants: { legacy: string; role: "LEA" | "AREA"; store: string }[];
  review: ReviewItem[]; counts: RosterCounts;
};
type Cfg = { spreadsheet_id: string; sheet_store: string; sheet_emp: string; sheet_part: string; enabled: boolean };

type Row = Record<string, unknown>;
async function page(sb: SupabaseClient, table: string, select: string, filter?: (q: unknown) => unknown): Promise<Row[]> {
  let out: Row[] = []; let from = 0;
  for (;;) {
    let q = sb.from(table).select(select).range(from, from + 999) as unknown as { data: Row[] | null; error: { message: string } | null };
    if (filter) q = filter(q) as typeof q;
    const { data, error } = await (q as unknown as Promise<{ data: Row[] | null; error: { message: string } | null }>);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = data ?? [];
    out = out.concat(rows);
    if (rows.length < 1000) break;
    from += 1000;
  }
  return out;
}

export type Sheets = { store: SheetData; emp: SheetData; part: SheetData };
export type DoresState = {
  legacyToPid: Map<string, string>;
  person: Map<string, { status: string; registered: boolean; name: string }>;
  extToStore: Map<string, string>;
  curStore: Map<string, string>;
  grants: { person_id: string; role: string; scope_id: string }[];
  pidToLegacy: Map<string, string>;
  reservedPersons: Set<string>; // DO'reS で所属変更の予約がある人（ポータルの異動で上書きしない）
};

// ポータルの3シート＋本番の今の状態を読み、ルールどおりに「やること」を組み立てる（書き込みはしない）。
export async function planRosterSync(sb: SupabaseClient, tenantId: string, cfg: Cfg, token: string): Promise<RosterPlan> {
  const [store, emp, part] = await Promise.all([
    readSheet(cfg.spreadsheet_id, cfg.sheet_store, token),
    readSheet(cfg.spreadsheet_id, cfg.sheet_emp, token),
    readSheet(cfg.spreadsheet_id, cfg.sheet_part, token),
  ]);
  const [codes, ppl, ext, asg, grants, resv] = await Promise.all([
    page(sb, "person_codes", "person_id,code,note", (q) => (q as { eq: (a: string, b: string) => unknown }).eq("kind", "legacy")),
    page(sb, "people", "id,employment_status,auth_user_id,display_name", (q) => (q as { eq: (a: string, b: string) => unknown }).eq("tenant_id", tenantId)),
    page(sb, "store_external_ids", "external_id,store_id", (q) => (q as { eq: (a: string, b: string) => unknown }).eq("provider", "dinii")),
    page(sb, "assignments", "person_id,store_id,end_on", (q) => (q as { is: (a: string, b: null) => unknown }).is("end_on", null)),
    page(sb, "role_grants", "person_id,role,scope,scope_id,end_on", (q) => (q as { is: (a: string, b: null) => unknown }).is("end_on", null)),
    page(sb, "assignment_reservations", "person_id,status", (q) => (q as { eq: (a: string, b: string) => unknown }).eq("status", "pending")),
  ]);
  const curStore = new Map<string, string>();
  for (const a of asg) if (a.store_id) curStore.set(String(a.person_id), String(a.store_id));
  const st: DoresState = {
    legacyToPid: new Map(codes.map((c) => [String(c.code), String(c.person_id)])),
    person: new Map(ppl.map((p) => [String(p.id), { status: String(p.employment_status), registered: p.auth_user_id != null, name: String(p.display_name ?? "") }])),
    extToStore: new Map(ext.map((x) => [String(x.external_id), String(x.store_id)])),
    curStore,
    grants: grants.map((g) => ({ person_id: String(g.person_id), role: String(g.role), scope_id: String(g.scope_id) })),
    pidToLegacy: new Map(codes.map((c) => [String(c.person_id), String(c.code)])),
    reservedPersons: new Set(resv.map((r) => String(r.person_id))),
  };
  return buildPlan({ store, emp, part }, st);
}

// 純関数：シート＋本番状態 → やること（テストしやすいよう分離）。
export function buildPlan(sheets: Sheets, st: DoresState): RosterPlan {
  const { store: storeS, emp: empS, part: partS } = sheets;
  const sI = { id: colIndex(storeS.header, "id"), name: colIndex(storeS.header, "店舗名"), area: colIndex(storeS.header, "エリア"), lea: colIndex(storeS.header, "店長"), sv: colIndex(storeS.header, ["担当", "SV"]) };
  const eI = { id: colIndex(empS.header, "id"), name: colIndex(empS.header, "氏名"), zai: colIndex(empS.header, "在籍"), store: colIndex(empS.header, ["担当", "店"]), left: colIndex(empS.header, "退社") };
  const pI = { id: colIndex(partS.header, "id"), name: colIndex(partS.header, "氏名"), store: colIndex(partS.header, "店舗"), stat: colIndex(partS.header, "ステ") };

  const stores: StoreRow[] = storeS.rows.filter((r) => cell(r, sI.id)).map((r) => ({
    dinii: cell(r, sI.id), name: cell(r, sI.name), area: cell(r, sI.area),
    op: isFc(cell(r, sI.name)) ? "fc" : "direct", lea: cell(r, sI.lea), sv: cell(r, sI.sv),
  }));

  const { legacyToPid, person, extToStore, curStore, grants, pidToLegacy, reservedPersons } = st;
  const ops: Op[] = []; const review: ReviewItem[] = [];
  const nameOf = (pid: string) => person.get(pid)?.name ?? "";
  // DO'reS で手で登録した人（ポータルの番号なし）を名前で引く。同じ名前の人がポータルに新しく出ても、新しく作らずに確認待ちにする
  //  （2026-12：手で登録した社員と同じ人を、取り込みがもう1人作ってしまった。重複は人のページの「同じ人としてまとめる」で直す）
  const normName = (n: string) => n.replace(/[\s　]/g, "");
  const noLegacyByName = new Map<string, string[]>();
  for (const [pid, p] of person) {
    if (pidToLegacy.has(pid) || (p.status !== "active" && p.status !== "leave")) continue;
    const k = normName(p.name); if (!k) continue;
    noLegacyByName.set(k, [...(noLegacyByName.get(k) ?? []), pid]);
  }
  const registered = (pid: string) => person.get(pid)?.registered === true;

  const classify = (legacy: string, kind: "employee" | "part_time", portalName: string, statusRaw: string, storeDinii: string, leftOn: string | null) => {
    if (!legacy) return;
    const status = empStatus(statusRaw);
    const pid = legacyToPid.get(legacy);
    const storeKnown = !storeDinii || extToStore.has(storeDinii);
    if (!pid) {
      // 新規
      if (status === "resigned") return; // 退社済みで未登録は入れない
      if (!storeKnown) { review.push({ type: "add", legacy, reason: "知らない店（先に店舗を追加）" }); return; }
      const same = kind === "employee" ? noLegacyByName.get(normName(portalName)) : undefined; // 社員だけ（アルバイトは同じ名前の別人が多い）
      if (same) { review.push({ type: "same_name", legacy, reason: "DO'reS に同じ名前の社員がいます（ポータルの番号なし）。同じ人なら「同じ人（番号を付ける）」", samePersonId: same[0], portalName }); return; }
      ops.push({ op: "add", kind, legacy, name: portalName, status, store: storeDinii || null, leftOn: null });
      return;
    }
    const p = person.get(pid); if (!p) return;
    const dStatus = p.status;
    // ルール2：本番で退職済み・ポータル在籍 → 戻さない・要確認
    if (dStatus === "resigned" && status !== "resigned") { review.push({ type: "conflict", legacy, reason: "本番は退職・ポータルは在籍" }); return; }
    // 退職反映
    if (status === "resigned") {
      if (dStatus !== "resigned") ops.push({ op: "resign", kind, legacy, name: nameOf(pid), status: "resigned", store: null, leftOn });
      return;
    }
    // 在籍：店の確認
    if (storeDinii && !storeKnown) { review.push({ type: "store", legacy, reason: "知らない店" }); return; }
    const wantStore = storeDinii ? extToStore.get(storeDinii) ?? null : null;
    const curr = curStore.get(pid) ?? null;
    const transferring = !!(wantStore && curr && curr !== wantStore);
    const nameToPass = registered(pid) ? nameOf(pid) : portalName;      // 登録済みはニックネームを変えない
    const nameChanges = !registered(pid) && portalName && portalName !== nameOf(pid);
    if (transferring && reservedPersons.has(pid)) { review.push({ type: "transfer", legacy, reason: "DO'reSで所属変更を予約ずみ（自動では上書きしません）" }); return; }
    if (transferring) ops.push({ op: "transfer", kind, legacy, name: nameToPass, status: "active", store: storeDinii || null, leftOn: null });
    else if (nameChanges) ops.push({ op: "update_name", kind, legacy, name: portalName, status: "active", store: storeDinii || null, leftOn: null });
    // それ以外（変化なし・登録済みで店も同じ）は何もしない
  };

  for (const r of empS.rows) classify(cell(r, eI.id), "employee", cell(r, eI.name), cell(r, eI.zai), cell(r, eI.store), cell(r, eI.left) || null);
  for (const r of partS.rows) classify(cell(r, pI.id), "part_time", cell(r, pI.name), cell(r, pI.stat), cell(r, pI.store), null);

  // 役割（店長=LEA / 担当SV=AREA）。付与は自動、外れたぶんは要確認。
  const roleGrants: { legacy: string; role: "LEA" | "AREA"; store: string }[] = [];
  const portalGrantKeys = new Set<string>(); // person_id|role|store_id
  for (const s of stores) {
    for (const [legacy, role] of [[s.lea, "LEA"], [s.sv, "AREA"]] as const) {
      if (!legacy) continue;
      roleGrants.push({ legacy, role, store: s.dinii });
      const pid = legacyToPid.get(legacy); const sid = extToStore.get(s.dinii);
      if (pid && sid) portalGrantKeys.add(`${pid}|${role}|${sid}`);
    }
  }
  // いま付いているLEA/AREAのうち、旧番号がある人でポータルに無いもの＝外れた候補（自動では消さない）
  let rolesToAdd = 0;
  for (const g of roleGrants) { const pid = legacyToPid.get(g.legacy); const sid = extToStore.get(g.store); if (pid && sid && !isGranted(grants, pid, g.role, sid)) rolesToAdd++; }
  for (const gr of grants) {
    const role = String(gr.role); if (role !== "LEA" && role !== "AREA") continue;
    const pid = String(gr.person_id); if (!pidToLegacy.has(pid)) continue; // DO'reS独自付与は触らない
    // scope_id が store(LEA) の場合のみ素直に判定（AREAはエリア単位なので簡易）
    if (role === "LEA") {
      const sid = String(gr.scope_id);
      if (!portalGrantKeys.has(`${pid}|LEA|${sid}`)) review.push({ type: "role", legacy: pidToLegacy.get(pid)!, reason: "店長から外れた可能性（自動では消しません）" });
    }
  }

  const counts: RosterCounts = {
    added: ops.filter((o) => o.op === "add").length,
    resigned: ops.filter((o) => o.op === "resign").length,
    transferred: ops.filter((o) => o.op === "transfer").length,
    roles: rolesToAdd,
    review: review.length,
  };
  return { stores, ops, roleGrants, review, counts };
}

function isGranted(grants: Row[], pid: string, role: string, storeId: string): boolean {
  return grants.some((g) => String(g.person_id) === pid && String(g.role) === role && (role === "LEA" ? String(g.scope_id) === storeId : true));
}

async function rpc(sb: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { error } = await sb.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
}

// 反映（service_role）。店舗→人→役割の順。
export async function applyRosterSync(sb: SupabaseClient, tenantId: string, plan: RosterPlan): Promise<void> {
  for (const s of plan.stores) {
    await rpc(sb, "import_store", { p_tenant: tenantId, p_dinii: s.dinii, p_name: s.name, p_area: s.area || null, p_operation: s.op, p_company_name: s.op === "fc" ? "FCパートナー" : "自社", p_company_type: s.op === "fc" ? "fc_partner" : "own" });
  }
  for (const o of plan.ops) {
    if (o.op === "resign") await rpc(sb, "import_person", { p_tenant: tenantId, p_legacy: o.legacy, p_kind: o.kind, p_name: o.name, p_status: "resigned", p_left_on: o.leftOn, p_store_dinii: null });
    else await rpc(sb, "import_person", { p_tenant: tenantId, p_legacy: o.legacy, p_kind: o.kind, p_name: o.name, p_status: o.status, p_left_on: null, p_store_dinii: o.store });
  }
  for (const g of plan.roleGrants) await rpc(sb, "import_role", { p_tenant: tenantId, p_person_legacy: g.legacy, p_role: g.role, p_store_dinii: g.store });
}

export type RunResult = { skipped?: boolean; dry: boolean; counts?: RosterCounts; review?: ReviewItem[]; runId?: string | null; error?: string };

// 取り込みを1回まわす（下見 or 反映）。cron と「今すぐ取り込む」から呼ぶ。
export async function runRosterSync(sb: SupabaseClient, opts: { source: "cron" | "manual"; runBy?: string | null; dry: boolean }): Promise<RunResult> {
  const { data: cfg } = await sb.from("roster_sync_config").select("*").eq("tenant_id", YELLOW).maybeSingle();
  if (!cfg || !cfg.spreadsheet_id) throw new Error("スプレッドシートが未設定です。本部の画面でURLを入れてください。");
  if (opts.source === "cron" && !cfg.enabled) return { skipped: true, dry: opts.dry };
  const { getAccessToken } = await import("@/lib/google/drive");
  const token = await getAccessToken();
  const plan = await planRosterSync(sb, YELLOW, cfg as Cfg, token);
  let error: string | null = null;
  if (!opts.dry) { try { await applyRosterSync(sb, YELLOW, plan); } catch (e) { error = (e as Error).message; } }
  const { data: run } = await sb.from("roster_sync_runs").insert({
    tenant_id: YELLOW, finished_at: new Date().toISOString(), source: opts.source, run_by: opts.runBy ?? null, dry: opts.dry,
    added: plan.counts.added, resigned: plan.counts.resigned, transferred: plan.counts.transferred, roles: plan.counts.roles, review: plan.counts.review,
    review_items: plan.review, error,
  }).select("id").single();
  return { dry: opts.dry, counts: plan.counts, review: plan.review, runId: (run as { id: string } | null)?.id ?? null, error: error ?? undefined };
}
