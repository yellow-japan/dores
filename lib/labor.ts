// 人時売上シミュレーターの計算（DBの labor_compute と同じルール）。プレビュー用にクライアントでも使う。
// gid＝「同じ人（同じ行）」のまとめ役。人IDがあればそれ、無ければ行ごとに別IDを入れる。
// これで「名前なしの行どうし」を同じ人にまとめない。重なり判定もこの gid（＝行/人）単位で行う。
export type LaborLine = { gid?: string | null; person_id?: string | null; name: string; kind: "part" | "staff" | "helpin"; start: number; end: number; position?: string; from_store?: string | null };
export type LaborSetting = {
  part_wage_weekday: number; part_wage_weekend: number; night_mult: number;
  staff_monthly: number | null; staff_count: number | null; staff_coef: number; part_coef: number;
  break_threshold_h: number; break_minutes: number; open_min: number; close_min: number; biz_days: number;
};
export type LaborResult = { totalHours: number; partCost: number; staffCost: number; laborCost: number; warnings: { person: string; gid?: string; type: "break" | "overlap" }[] };

export const DEFAULT_SETTING: LaborSetting = {
  part_wage_weekday: 1100, part_wage_weekend: 1200, night_mult: 1.25,
  staff_monthly: null, staff_count: null, staff_coef: 1.0, part_coef: 1.0,
  break_threshold_h: 6, break_minutes: 60, open_min: 600, close_min: 1380, biz_days: 26,
};

const isNight = (m: number) => { const c = ((m % 1440) + 1440) % 1440; return c >= 1320 || c < 300; }; // 22:00-05:00

export function computeLabor(lines: LaborLine[], s: LaborSetting, weekendOrHoliday: boolean): LaborResult {
  const wage = (weekendOrHoliday ? s.part_wage_weekend : s.part_wage_weekday) * (s.part_coef ?? 1);
  const byPerson = new Map<string, LaborLine[]>();
  for (const l of lines) {
    if (l.end <= l.start) continue;
    // まとめる単位：gid（行/人）優先、次に人ID、次に名前（旧データ互換）。名前なし行は gid があるので合体しない。
    const k = l.gid || l.person_id || l.name || `anon:${Math.random().toString(36).slice(2)}`;
    (byPerson.get(k) ?? byPerson.set(k, []).get(k)!).push(l);
  }
  let totalMin = 0, partCost = 0;
  const warnings: LaborResult["warnings"] = [];
  for (const [gid, ls] of byPerson) {
    const cover = new Set<number>();
    let rawMin = 0, mn = Infinity, mx = -Infinity;
    for (const l of ls) { rawMin += l.end - l.start; for (let m = l.start; m < l.end; m++) { cover.add(m); if (m < mn) mn = m; if (m + 1 > mx) mx = m + 1; } }
    const worked = cover.size;
    let night = 0; for (const m of cover) if (isNight(m)) night++;
    const span = mx - mn;
    const gap = span - worked;
    const req = worked > s.break_threshold_h * 60 ? s.break_minutes : 0;
    const deduct = req - Math.min(gap, req);
    const net = worked - deduct;
    totalMin += net;
    const kind = ls[0].kind;
    if (kind === "part" || kind === "helpin") partCost += wage * (net / 60) + wage * ((s.night_mult ?? 1.25) - 1) * (night / 60);
    const nm = ls[0].name;
    if (worked > s.break_threshold_h * 60 && deduct === 0 && gap < req) warnings.push({ person: nm, gid, type: "break" });
    if (rawMin > worked) warnings.push({ person: nm, gid, type: "overlap" });
  }
  let staffCost = 0;
  if ((s.staff_monthly ?? 0) > 0 && (s.staff_count ?? 0) > 0 && (s.biz_days ?? 0) > 0)
    staffCost = Math.round((s.staff_monthly as number) * (s.staff_count as number) * (s.staff_coef ?? 1) / s.biz_days);
  partCost = Math.round(partCost);
  return { totalHours: Math.round((totalMin / 60) * 100) / 100, partCost, staffCost, laborCost: partCost + staffCost, warnings };
}

// 塗ったマス（分の集合）→ 連続した区間（中抜けは複数区間）に変換
export function cellsToSegments(cells: number[], cellMin = 30): { start: number; end: number }[] {
  const sorted = [...new Set(cells)].sort((a, b) => a - b);
  const segs: { start: number; end: number }[] = [];
  for (const c of sorted) {
    const last = segs[segs.length - 1];
    if (last && last.end === c) last.end = c + cellMin;
    else segs.push({ start: c, end: c + cellMin });
  }
  return segs;
}

export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// らくしふ貼り付け。ParsedShift＝1人1日分（中抜けは segments 複数）。raw＝元のセル文字（他店ヘルプ判定の参考）。
export type ParsedShift = { name: string; segments: { start: number; end: number }[]; raw?: string };
export type ParsedDay = { date: string; shifts: ParsedShift[] };

// 文字列から時刻の範囲（HH:MM-HH:MM、複数可＝中抜け）を取り出す。終了≤開始は翌日（+24h）。
export function parseTimeSegments(text: string): { start: number; end: number }[] {
  const timeRe = /(\d{1,2}):(\d{2})\s*[-~〜ー－]\s*(\d{1,2}):(\d{2})/g;
  const segs: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = timeRe.exec(text))) {
    const st = Number(m[1]) * 60 + Number(m[2]);
    const en0 = Number(m[3]) * 60 + Number(m[4]);
    const en = en0 <= st ? en0 + 1440 : en0;
    if (st >= 0 && st < 1440 * 2) segs.push({ start: st, end: en });
  }
  return segs.sort((a, b) => a.start - b.start);
}

// 1日分：各行「名前 … HH:MM-HH:MM（複数可＝中抜け）」。時刻が無い行は飛ばす。
export function parseRakushifuDay(text: string): ParsedShift[] {
  const out: ParsedShift[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/　/g, " ").trim();
    if (!line) continue;
    const segs = parseTimeSegments(line);
    if (segs.length === 0) continue; // 時刻が無い＝見出し等
    const firstIdx = line.search(/\d{1,2}:\d{2}/);
    let name = firstIdx > 0 ? line.slice(0, firstIdx) : line;
    name = name.split(/[\t,]|\s{2,}/)[0].trim();
    if (!name) name = "（名前なし）";
    out.push({ name, segments: segs, raw: line });
  }
  return out;
}

const ymd = (y: number, mo: number, d: number) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// 複数日の表（らくしふ「Excel出力」）：ヘッダー行の日付→列。各行は 名前＋日ごとのセル。
// baseDate（画面の日付）から年を決める。1〜2月で baseが年末なら翌年扱い。タブ区切り優先、無ければ2スペース/カンマ。
export function parseRakushifuTable(text: string, baseDate: string): ParsedDay[] {
  const baseYear = Number(baseDate.slice(0, 4));
  const baseMonth = Number(baseDate.slice(5, 7));
  const rows = text.split(/\r?\n/).map((r) => r.replace(/　/g, " "));
  const hasTab = text.includes("\t");
  const cells = (row: string) => (hasTab ? row.split("\t") : row.split(/ {2,}|,/)).map((c) => c.trim());
  const dateRe = /(\d{1,2})\s*[\/月]\s*(\d{1,2})/;
  const yearFor = (mo: number) => (baseMonth >= 11 && mo <= 2 ? baseYear + 1 : baseMonth <= 2 && mo >= 11 ? baseYear - 1 : baseYear);

  // 日付が2つ以上並ぶ行＝ヘッダー
  let headerIdx = -1;
  const colDate: Record<number, string> = {};
  for (let i = 0; i < rows.length; i++) {
    const cs = cells(rows[i]);
    const found: Record<number, string> = {};
    let cnt = 0;
    cs.forEach((c, ci) => { const mm = c.match(dateRe); if (mm) { const mo = Number(mm[1]), d = Number(mm[2]); if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) { found[ci] = ymd(yearFor(mo), mo, d); cnt++; } } });
    if (cnt >= 2) { headerIdx = i; Object.assign(colDate, found); break; }
  }
  if (headerIdx < 0) return []; // 複数日の表として読めない

  const dateCols = Object.keys(colDate).map(Number).sort((a, b) => a - b);
  const firstDateCol = dateCols[0];
  const days = new Map<string, ParsedShift[]>();
  for (const d of dateCols) days.set(colDate[d], []);

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const cs = cells(rows[i]);
    if (cs.every((c) => !c)) continue;
    // 名前＝日付列より前の、最初の中身のあるセル（無ければ先頭）
    let name = "";
    for (let ci = 0; ci < firstDateCol; ci++) { if (cs[ci]) { name = cs[ci]; break; } }
    if (!name) name = cs[0] || "";
    // この行自体が日付っぽい（別のヘッダー）なら飛ばす
    if (dateRe.test(name) && parseTimeSegments(cs.join(" ")).length === 0) continue;
    for (const ci of dateCols) {
      const cell = cs[ci] || "";
      const segs = parseTimeSegments(cell);
      if (segs.length) days.get(colDate[ci])!.push({ name: name || "（名前なし）", segments: segs, raw: cell });
    }
  }
  return dateCols.map((ci) => colDate[ci]).filter((d, idx, a) => a.indexOf(d) === idx)
    .map((date) => ({ date, shifts: days.get(date) ?? [] }))
    .filter((d) => d.shifts.length > 0);
}
