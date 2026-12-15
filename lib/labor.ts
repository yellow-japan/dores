// 人時売上シミュレーターの計算（DBの labor_compute と同じルール）。プレビュー用にクライアントでも使う。
export type LaborLine = { person_id?: string | null; name: string; kind: "part" | "staff" | "helpin"; start: number; end: number; position?: string; from_store?: string | null };
export type LaborSetting = {
  part_wage_weekday: number; part_wage_weekend: number; night_mult: number;
  staff_monthly: number | null; staff_count: number | null; staff_coef: number; part_coef: number;
  break_threshold_h: number; break_minutes: number; open_min: number; close_min: number; biz_days: number;
};
export type LaborResult = { totalHours: number; partCost: number; staffCost: number; laborCost: number; warnings: { person: string; type: "break" | "overlap" }[] };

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
    const k = l.person_id || l.name || Math.random().toString();
    (byPerson.get(k) ?? byPerson.set(k, []).get(k)!).push(l);
  }
  let totalMin = 0, partCost = 0;
  const warnings: LaborResult["warnings"] = [];
  for (const [, ls] of byPerson) {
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
    if (worked > s.break_threshold_h * 60 && deduct === 0 && gap < req) warnings.push({ person: nm, type: "break" });
    if (rawMin > worked) warnings.push({ person: nm, type: "overlap" });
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

// らくしふ貼り付け（1日分）：各行「名前 … HH:MM-HH:MM（複数可＝中抜け）」を読み取る。
// 時刻の範囲が無い行（見出し・日付だけ）は飛ばす。終了が開始以下なら翌日（+24h）扱い。
export type ParsedShift = { name: string; segments: { start: number; end: number }[] };
export function parseRakushifuDay(text: string): ParsedShift[] {
  const out: ParsedShift[] = [];
  const timeRe = /(\d{1,2}):(\d{2})\s*[-~〜ー－]\s*(\d{1,2}):(\d{2})/g;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/　/g, " ").trim();
    if (!line) continue;
    timeRe.lastIndex = 0;
    const segs: { start: number; end: number }[] = [];
    let firstIdx = -1; let m: RegExpExecArray | null;
    while ((m = timeRe.exec(line))) {
      if (firstIdx < 0) firstIdx = m.index;
      let st = Number(m[1]) * 60 + Number(m[2]);
      let en = Number(m[3]) * 60 + Number(m[4]);
      if (en <= st) en += 1440; // 翌日
      segs.push({ start: st, end: en });
    }
    if (segs.length === 0) continue; // 時刻が無い＝見出し等
    // 名前＝最初の時刻より前の文字（タブ/複数スペース区切りの先頭）。無ければ行頭トークン。
    let name = firstIdx > 0 ? line.slice(0, firstIdx) : line;
    name = name.split(/[\t,]|\s{2,}/)[0].trim();
    if (!name) name = "（名前なし）";
    out.push({ name, segments: segs.sort((a, b) => a.start - b.start) });
  }
  return out;
}
