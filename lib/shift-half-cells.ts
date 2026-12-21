// ③半月の表：1人ぶんのマス（日ごとのコマの並び）を作る純ロジック。サーバー（build/page.tsx）とテストで共用。
//  1日に何行あっても全部コマにする（営業＋MTG・中抜け・ヘルプに出る／来る）。上書きしない。
//  休み希望・希望は、コマが1つもない日だけ。所属変更の灰色は、コマを消さずに印を重ねる。

export type Seg = { start: number; end: number; memo?: string };
// 1つのコマ：自店の営業／MTG等／来たヘルプ（storeName＝どこから）／出たヘルプ（storeName＝どこへ）
export type HPart = { kind: "store" | "other" | "help_in" | "help_out"; start: number; end: number; work?: string; label?: string; storeName?: string; memo?: string; byRequest?: boolean };
// マス：その日のコマの並び（work）。コマが無い日だけ off／req。moved は所属変更の灰色（コマは残す）
export type HCell = { kind: "work" | "off" | "req" | "moved"; parts: HPart[]; reqSegs?: { start: number; end: number }[]; reqText?: string; changed?: boolean; moveLabel?: string };

export type CellInput = {
  storeId: string;
  dates: string[]; // 期間の全日（YYYY-MM-DD）
  shifts: { business_date: string; segments: Seg[]; work: string; by_request: boolean }[]; // この人・この店の shifts
  help: { business_date: string; segments: Seg[]; from_store: string; to_store: string }[]; // この人の labor_help（この店から出る／来る）
  offDates: string[]; // 休み希望の日
  requests: { business_date: string; start_min: number; end_min: number }[]; // 提出した希望
  changedDates?: Set<string>; // 公開後に直した日
  moveOut?: { on: string; toName: string }; // この店から移る（移る日以降は灰色）
  moveIn?: { on: string }; // この店へ来る（移る日より前は灰色）
  storeName: (id: string) => string;
  workLabel: (key: string) => string;
  hhmm: (min: number) => string;
};

const d10 = (s: string) => s.slice(0, 10);
const dur = (segs: { start: number; end: number }[]) => (segs ?? []).reduce((a, s) => a + (s.end - s.start), 0);

export function buildPersonCells(x: CellInput): { cells: Record<string, HCell>; hours: number; helpOutHours: number; days: number } {
  const cells: Record<string, HCell> = {};
  const cellOf = (date: string) => (cells[date] ??= { kind: "work", parts: [] });
  let hours = 0, helpOutHours = 0;
  for (const r of x.shifts) {
    const c = cellOf(d10(r.business_date)); hours += dur(r.segments) / 60;
    const kind = r.work === "store" ? "store" : "other";
    for (const s of r.segments ?? []) c.parts.push({ kind, start: s.start, end: s.end, work: r.work, label: kind === "other" ? x.workLabel(r.work) : undefined, memo: s.memo || undefined, byRequest: r.by_request });
  }
  for (const h of x.help) {
    if (h.to_store === x.storeId) { const c = cellOf(d10(h.business_date)); for (const s of h.segments ?? []) c.parts.push({ kind: "help_in", start: s.start, end: s.end, storeName: x.storeName(h.from_store), memo: s.memo || undefined }); }
    else if (h.from_store === x.storeId) { const c = cellOf(d10(h.business_date)); helpOutHours += dur(h.segments) / 60; for (const s of h.segments ?? []) c.parts.push({ kind: "help_out", start: s.start, end: s.end, storeName: x.storeName(h.to_store), memo: s.memo || undefined }); }
  }
  for (const c of Object.values(cells)) c.parts.sort((a, b) => a.start - b.start);
  const days = Object.keys(cells).length; // 出勤した日＝何かしらのコマがある日
  for (const d of x.offDates) if (!cells[d10(d)]) cells[d10(d)] = { kind: "off", parts: [] };
  for (const r of x.requests) if (!cells[d10(r.business_date)]) cells[d10(r.business_date)] = { kind: "req", parts: [], reqSegs: [{ start: r.start_min, end: r.end_min }] };
  // 公開後に変えた印・提出した時間（自店のコマが希望と違えば）
  const reqBy = new Map(x.requests.map((r) => [d10(r.business_date), r]));
  for (const date of Object.keys(cells)) {
    const c = cells[date];
    if (x.changedDates?.has(date)) c.changed = true;
    const rq = reqBy.get(date);
    const own = c.parts.filter((p) => p.kind === "store" || p.kind === "other");
    if (rq && own.length > 0 && !(own.length === 1 && own[0].start === rq.start_min && own[0].end === rq.end_min))
      c.reqText = `提出 ${x.hhmm(rq.start_min)}-${x.hhmm(rq.end_min)}`;
  }
  // 所属変更の予約：灰色の印を重ねる（コマは残す。残っていれば画面が赤い「！」を出す）
  for (const ds of x.dates) {
    const keep = cells[ds]?.kind === "work" ? cells[ds] : undefined;
    if (x.moveOut && ds >= x.moveOut.on) cells[ds] = { ...keep, kind: "moved", parts: keep?.parts ?? [], moveLabel: `${x.moveOut.toName}へ` };
    else if (x.moveIn && ds < x.moveIn.on) cells[ds] = { ...keep, kind: "moved", parts: keep?.parts ?? [], moveLabel: "まだ" };
  }
  return { cells, hours: Math.round(hours * 10) / 10, helpOutHours: Math.round(helpOutHours * 10) / 10, days };
}

// 背景にする種類：自店の営業があれば営業、なければいちばん長いコマ
export function mainKind(parts: HPart[]): HPart["kind"] | null {
  if (parts.length === 0) return null;
  if (parts.some((p) => p.kind === "store")) return "store";
  return [...parts].sort((a, b) => (b.end - b.start) - (a.end - a.start))[0].kind;
}
