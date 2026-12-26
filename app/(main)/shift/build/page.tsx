import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { featureStates, stateOf } from "@/lib/widgets";
import { getViewableStores, jstDate } from "@/lib/store-page";
import { shiftPeriodFor, hhmm } from "@/lib/shifts";
import { kindOfCode } from "@/lib/people";
import ShiftHalfTable, { type HPerson, type HDay } from "@/components/shift/ShiftHalfTable";
import { buildPersonCells } from "@/lib/shift-half-cells";

export const dynamic = "force-dynamic";

// 店長：③半月の表（人×日）。全体を見て、日を押すと④（/labor の日画面）で組む。公開もここから。
export default async function ShiftBuildPage({ searchParams }: { searchParams: Promise<{ s?: string; p?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const [states, stores] = await Promise.all([featureStates(supabase), getViewableStores(supabase)]);
  if (stateOf(states, "shifts") !== "available") {
    return <div className="mx-auto max-w-md p-6 text-ink">シフトはまだ使えません。</div>;
  }
  if (stores.length === 0) return <div className="mx-auto max-w-md p-6 text-ink">見られる店舗がありません。</div>;
  const store = stores.find((s) => s.id === sp.s) ?? stores[0];
  const storeId = store.id;
  const { data: canManage } = await supabase.rpc("can_manage_store_staff", { p_store_id: storeId });
  const editable = canManage === true;

  // 期間：指定（p=YYYY-MM-DD の開始日）／なければ今日の半月。締切を過ぎていたら次の半月。
  const today = jstDate();
  let per = sp.p && /^\d{4}-\d{2}-\d{2}$/.test(sp.p) ? shiftPeriodFor(sp.p) : shiftPeriodFor(today);
  if (!sp.p && today > per.deadline) { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); per = shiftPeriodFor(n.toISOString().slice(0, 10)); }

  // 期間が無ければ作る（組める人だけ）
  if (editable) await supabase.rpc("shift_period_ensure", { p_store: storeId, p_date: per.start });

  // この店・この半月に必要な読み取りは、互いに独立なので全部まとめて取る（以前は本体7本のあと尾が1本ずつ順番待ちだった）。
  //  periodRow を要るもの（提出状況・公開後の変更ログ）だけ、このあとの小さな2本目のウェーブに回す。
  const emptyData = { data: [] as never[] };
  const [
    { data: periodRow }, { data: asg }, { data: shifts }, { data: reqs }, { data: offs }, { data: counts }, { data: helpRows },
    { data: mn }, { data: wtRows }, { data: crRows }, { data: outRows }, { data: inRows }, { data: moRows }, { data: dnRows },
  ] = await Promise.all([
    supabase.from("shift_periods").select("id, status").eq("store_id", storeId).eq("start_on", per.start).maybeSingle(),
    supabase.from("assignments").select("person_id, people(display_name, employee_code, auth_user_id)").eq("store_id", storeId).is("end_on", null),
    supabase.from("shifts").select("person_id, name, business_date, segments, work, by_request").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_requests").select("person_id, business_date, start_min, end_min, people(display_name)").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.from("shift_day_off").select("person_id, business_date, people(display_name)").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end),
    supabase.rpc("shift_day_coverage", { p_store: storeId, p_start: per.start, p_end: per.end }),
    supabase.from("labor_help").select("person_id, name, business_date, segments, from_store, to_store").gte("business_date", per.start).lte("business_date", per.end).or(`from_store.eq.${storeId},to_store.eq.${storeId}`),
    editable ? supabase.rpc("shift_minors", { p_store: storeId }) : Promise.resolve(emptyData),               // 18歳未満の印
    supabase.rpc("my_shift_work_types"),                                                                       // 仕事の種類
    supabase.rpc("my_shift_company_rule"),                                                                     // 会社の時間ルール
    editable ? supabase.from("assignment_reservations").select("person_id, effective_on, stores:to_store_id(name)").eq("from_store_id", storeId).eq("status", "pending").lte("effective_on", per.end) : Promise.resolve(emptyData), // 出る予約
    editable ? supabase.rpc("incoming_transfers", { p_store: storeId }) : Promise.resolve(emptyData),          // 来る予約
    supabase.from("shift_member_order").select("person_id, sort_order").eq("store_id", storeId),               // 並び順
    supabase.from("shift_day_notes").select("business_date, note").eq("store_id", storeId).gte("business_date", per.start).lte("business_date", per.end), // 日メモ
  ]);

  // 区分：従業員番号で判定（YA…＝アルバイト／Y…＝社員）。role_grants では取りこぼすため。
  type Asg = { person_id: string; people: { display_name: string; employee_code: string | null; auth_user_id: string | null } | null };
  const roster = ((asg ?? []) as unknown as Asg[]);
  const kindOf = new Map<string, "part" | "employee">();
  for (const a of roster) kindOf.set(a.person_id, kindOfCode(a.people?.employee_code ?? "") === "part" ? "part" : "employee");
  // 18歳未満の印（年齢は出さない）
  const minorSet = new Set<string>();
  for (const m of (mn ?? []) as { person_id: string }[]) minorSet.add(m.person_id);

  const unregistered = roster.filter((a) => a.people && !a.people.auth_user_id).length;
  const prevStart = (() => { const n = new Date(per.start + "T00:00:00Z"); n.setUTCDate(0); return shiftPeriodFor(n.toISOString().slice(0, 10)).start; })();
  const nextStart = (() => { const n = new Date(per.end + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); return n.toISOString().slice(0, 10); })();
  // 仕事の種類（会社ごと・見えるもの）＋会社の時間ルール（よく使うボタン用）
  const workTypes = ((wtRows ?? []) as { key: string; label: string; counts_sph: boolean; hidden: boolean }[]).filter((w) => !w.hidden).map((w) => ({ key: w.key, label: w.label }));
  const crr = (Array.isArray(crRows) ? crRows[0] : crRows) as { part_starts: number[]; part_end: number } | null;
  const companyRule = { starts: crr?.part_starts ?? [600, 630], end: crr?.part_end ?? 1380 };

  // 所属変更の予約：この店から出る人（移る日以降は入れられない）／この店へ来る人（移る日から出てくる）
  const moveOut = new Map<string, { on: string; toName: string }>();
  const moveIn: { person_id: string; name: string; on: string; fromName: string }[] = [];
  for (const r of (outRows ?? []) as unknown as { person_id: string; effective_on: string; stores: { name: string } | null }[])
    moveOut.set(r.person_id, { on: r.effective_on.slice(0, 10), toName: r.stores?.name ?? "別の店" });
  for (const r of (inRows ?? []) as unknown as { person_id: string; name: string; effective_on: string; from_store_name: string | null }[])
    if (r.effective_on.slice(0, 10) <= per.end) moveIn.push({ person_id: r.person_id, name: r.name, on: r.effective_on.slice(0, 10), fromName: r.from_store_name ?? "別の店" });
  const moveInBy = new Map(moveIn.map((t) => [t.person_id, t]));
  // 並び順（保存したもの）・日ごとのメモ
  const moMap = new Map(((moRows ?? []) as { person_id: string; sort_order: number }[]).map((r) => [r.person_id, r.sort_order]));
  const noteMap = new Map(((dnRows ?? []) as { business_date: string; note: string }[]).map((n) => [n.business_date.slice(0, 10), n.note]));

  // periodRow が要るものだけ 2本目のウェーブで（提出状況＝periodId、公開後の変更ログ＝status）。
  const published = (periodRow?.status as string | undefined) === "published" || (periodRow?.status as string | undefined) === "locked";
  const [{ data: ss }, { data: cl }] = await Promise.all([
    periodRow?.id ? supabase.rpc("shift_submission_status", { p_store: storeId, p_period: periodRow.id }) : Promise.resolve(emptyData),
    published ? supabase.from("shift_change_log").select("person_id, business_date").eq("store_id", storeId).eq("action", "edit").gte("business_date", per.start).lte("business_date", per.end) : Promise.resolve(emptyData),
  ]);
  // 提出状況・登録状況
  const sub = { submitted: 0, draft: 0, none: 0, todo: 0 };
  for (const r of (ss ?? []) as { status: string }[]) { if (r.status === "submitted") sub.submitted++; else if (r.status === "draft") sub.draft++; else if (r.status === "none") sub.none++; else sub.todo++; }
  // 公開後に直した日（この人・この日）＝公開前/後の印
  const changedSet = new Set<string>();
  for (const c of (cl ?? []) as { person_id: string | null; business_date: string }[]) if (c.person_id) changedSet.add(c.person_id + ":" + c.business_date.slice(0, 10));

  // 人の集合（名簿＋シフト／希望／ヘルプに出てくる人）
  const nameById = new Map<string, string>();
  for (const a of roster) nameById.set(a.person_id, a.people?.display_name ?? "（名前なし）");
  type ShiftRow = { person_id: string | null; name: string; business_date: string; segments: { start: number; end: number; memo?: string }[]; work: string; by_request: boolean };
  type ReqRow = { person_id: string; business_date: string; start_min: number; end_min: number; people: { display_name: string } | null };
  type OffRow = { person_id: string; business_date: string; people: { display_name: string } | null };
  type HelpRow = { person_id: string | null; name: string; business_date: string; segments: { start: number; end: number; memo?: string }[]; from_store: string; to_store: string };
  const shRows = (shifts ?? []) as ShiftRow[];
  const rqRows = (reqs ?? []) as unknown as ReqRow[];
  const ofRows = (offs ?? []) as unknown as OffRow[];
  const hpRows = (helpRows ?? []) as HelpRow[];
  for (const r of rqRows) if (r.people?.display_name) nameById.set(r.person_id, r.people.display_name);
  for (const r of ofRows) if (r.people?.display_name) nameById.set(r.person_id, r.people.display_name);

  // 行の並び：名簿 → それ以外（ヘルプで来た人など）。キーは person_id、無ければ name。
  const order: { key: string; personId: string | null; name: string; kindLabel: string }[] = [];
  const seen = new Set<string>();
  const labelFor = (pid: string | null) => (pid && kindOf.get(pid) === "part") ? "バイト" : (pid && kindOf.get(pid) === "employee") ? "社員" : "";
  const addP = (personId: string | null, name: string, kindLabel: string) => {
    const key = personId ?? "n:" + name;
    if (seen.has(key)) return; seen.add(key);
    order.push({ key, personId, name, kindLabel });
  };
  for (const a of roster) addP(a.person_id, nameById.get(a.person_id) ?? "（名前なし）", labelFor(a.person_id));
  for (const r of shRows) addP(r.person_id, r.person_id ? (nameById.get(r.person_id) ?? r.name) : r.name, labelFor(r.person_id));
  for (const h of hpRows) if (h.to_store === storeId) addP(h.person_id, h.person_id ? (nameById.get(h.person_id) ?? h.name) : h.name, "ヘルプ");
  for (const t of moveIn) addP(t.person_id, nameById.get(t.person_id) ?? t.name, "バイト");
  // 保存した並び順（自分で決めた順）を先頭に。無い人はそのあと（新しく入った人は下）。moMap は上のウェーブで取得ずみ。
  order.sort((a, b) => { const sa = a.personId ? moMap.get(a.personId) : undefined; const sb = b.personId ? moMap.get(b.personId) : undefined; if (sa != null && sb != null) return sa - sb; if (sa != null) return -1; if (sb != null) return 1; return 0; });

  const d10 = (s: string) => s.slice(0, 10);
  // 提出した時間（この人・この日・最後の希望）＝マスの下に小さく出す
  const reqMap = new Map<string, Map<string, { start: number; end: number }>>();
  for (const r of rqRows) { const m = reqMap.get(r.person_id) ?? reqMap.set(r.person_id, new Map()).get(r.person_id)!; m.set(d10(r.business_date), { start: r.start_min, end: r.end_min }); }
  // 編集用：その人・その日のブロック（自店のシフト＝store_id=storeId／ヘルプ＝to_store）
  type Blk = { start: number; end: number; store_id: string; work: string; memo?: string };
  const blockMap: Record<string, Record<string, Blk[]>> = {};
  const pushBlk = (pid: string | null, date: string, b: Blk) => { if (!pid) return; ((blockMap[pid] ??= {})[date] ??= []).push(b); };
  for (const r of shRows) if (r.person_id) for (const s of (r.segments ?? [])) pushBlk(r.person_id, d10(r.business_date), { start: s.start, end: s.end, store_id: storeId, work: r.work || "store", memo: s.memo ?? "" });
  for (const h of hpRows) if (h.from_store === storeId && h.person_id) for (const s of ((h.segments ?? []) as { start: number; end: number; memo?: string }[])) pushBlk(h.person_id, d10(h.business_date), { start: s.start, end: s.end, store_id: h.to_store, work: "store", memo: s.memo ?? "" });
  // 日ごとのメモ（noteMap は上のウェーブで取得ずみ）
  const allDates: string[] = [];
  { const a = new Date(per.start + "T00:00:00Z"), b = new Date(per.end + "T00:00:00Z"); for (const d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) allDates.push(d.toISOString().slice(0, 10)); }
  // ヘルプの相手の店名（見られない店でも名前だけ出す）
  const helpStoreIds = [...new Set(hpRows.map((h) => (h.to_store === storeId ? h.from_store : h.to_store)))];
  const storeNameById = new Map(stores.map((s) => [s.id, s.name]));
  if (helpStoreIds.some((id) => !storeNameById.has(id))) {
    const { data: sn } = await supabase.from("stores").select("id, name").in("id", helpStoreIds);
    for (const s of (sn ?? []) as { id: string; name: string }[]) storeNameById.set(s.id, s.name);
  }
  const workLabel = new Map(workTypes.map((w) => [w.key, w.label]));
  const people: HPerson[] = order.map((o) => {
    const match = (pid: string | null, nm: string) => (o.personId ? pid === o.personId : nm === o.name);
    const out = o.personId ? moveOut.get(o.personId) : undefined;
    const inc = o.personId ? moveInBy.get(o.personId) : undefined;
    const prefix = o.personId ? o.personId + ":" : null;
    const { cells, hours, helpOutHours, days } = buildPersonCells({
      storeId, dates: allDates,
      shifts: shRows.filter((r) => match(r.person_id, r.name)),
      help: hpRows.filter((h) => match(h.person_id, h.name)),
      offDates: ofRows.filter((r) => match(r.person_id, r.people?.display_name ?? "")).map((r) => r.business_date),
      requests: rqRows.filter((r) => match(r.person_id, r.people?.display_name ?? "")),
      changedDates: prefix ? new Set([...changedSet].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))) : undefined,
      moveOut: out, moveIn: inc,
      storeName: (id) => storeNameById.get(id) ?? "他店", workLabel: (k) => workLabel.get(k) ?? k, hhmm,
    });
    let note: string | undefined;
    if (out) note = `${out.on.slice(5).replaceAll("-", "/")}〜 ${out.toName}へ`;
    else if (inc) note = `${inc.on.slice(5).replaceAll("-", "/")}〜 ${inc.fromName}から`;
    return { key: o.key, personId: o.personId, name: o.name, kindLabel: o.kindLabel, minor: o.personId ? minorSet.has(o.personId) : false, cells, hours, helpOutHours, days, note };
  });

  type Cov = { business_date: string; built_lunch_min: number; built_lunch_max: number; built_dinner_min: number; built_dinner_max: number; wish_lunch_min: number; wish_dinner_min: number; need_lunch: number; need_dinner: number };
  const cmap = new Map(((counts ?? []) as Cov[]).map((c) => [d10(c.business_date), c]));
  // 店の定休日（灰色の列・必要人数の判定に入れない。入力は止めない＝オープン前研修などがあるため）
  const { data: closedRows } = await supabase.rpc("store_closed_days_in_range", { p_store: storeId, p_from: per.start, p_to: per.end });
  const closedSet = new Set(((closedRows ?? []) as unknown[]).map((x) => d10(String(typeof x === "object" && x ? Object.values(x)[0] : x))));
  const days: HDay[] = [];
  const d0 = new Date(per.start + "T00:00:00Z"), dEnd = new Date(per.end + "T00:00:00Z");
  for (let d = new Date(d0); d <= dEnd; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = d.toISOString().slice(0, 10); const c = cmap.get(ds);
    days.push({ date: ds, dow: d.getUTCDay(),
      lunch: c?.built_lunch_min ?? 0, lunchMax: c?.built_lunch_max ?? 0, wishLunch: c?.wish_lunch_min ?? 0,
      dinner: c?.built_dinner_min ?? 0, dinnerMax: c?.built_dinner_max ?? 0, wishDinner: c?.wish_dinner_min ?? 0,
      needLunch: closedSet.has(ds) ? 0 : c?.need_lunch ?? 0, needDinner: closedSet.has(ds) ? 0 : c?.need_dinner ?? 0, note: noteMap.get(ds) ?? "",
      closed: closedSet.has(ds) });
  }

  return (
    <div className="relative ml-[calc(50%-50vw)] w-screen max-w-[100vw] px-4 pb-[calc(200px+env(safe-area-inset-bottom))] pt-4 sm:pb-[calc(130px+env(safe-area-inset-bottom))]">
      {/* 見出しはカードの上に（写真の上にじかに置かない） */}
      <div className="flex flex-wrap items-center gap-2 rounded-[18px] border border-line bg-surface px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
        <Link href="/store" className="flex min-h-11 items-center text-sm text-ink-sub">‹ 店舗</Link>
        <h1 className="m-0 font-serif text-xl font-semibold text-ink">シフト作成</h1>
        <Link href={`/shift/manage?s=${storeId}`} className="ml-auto flex min-h-11 items-center rounded-lg border border-line bg-surface-soft px-2.5 text-xs font-bold text-ink">希望の確認</Link>
        <Link href={`/shift/settings?s=${storeId}`} className="flex min-h-11 items-center rounded-lg border border-line bg-surface-soft px-2.5 text-xs font-bold text-ink">設定</Link>
      </div>
      <ShiftHalfTable
        key={`${storeId}:${per.start}`}  // 店・半月を変えたら締切・並び順などの状態を作り直す
        storeId={storeId} storeName={store.name} editable={editable}
        stores={stores.map((s) => ({ id: s.id, name: s.name }))}
        periodStart={per.start} periodEnd={per.end} deadline={per.deadline} prevStart={prevStart} nextStart={nextStart}
        periodId={(periodRow?.id as string | undefined) ?? null} status={(periodRow?.status as string | undefined) ?? "collecting"}
        sub={sub} unregistered={unregistered}
        people={people} days={days}
        workTypes={workTypes} blockMap={blockMap} companyRule={companyRule} published={published}
      />
    </div>
  );
}
