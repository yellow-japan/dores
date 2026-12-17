// 人時売上シミュレーターの計算（DBの labor_compute と同じルール）。プレビュー用にクライアントでも使う。
// gid＝「同じ人（同じ行）」のまとめ役。人IDがあればそれ、無ければ行ごとに別IDを入れる。
// これで「名前なしの行どうし」を同じ人にまとめない。重なり判定もこの gid（＝行/人）単位で行う。
// kind: part=アルバイト, staff=社員, helpin=よそから来たヘルプ(この店で時給計算), helpstaff=社員のヘルプ(時間だけ・費用は元の店), timee=タイミー
// work: その時間の仕事の種類。store=店舗勤務（人時売上に入る）, meeting/recruit/conference=人件費には入るが人時売上の時間には入らない。なし＝store（旧データ互換）。
export type WorkType = "store" | "meeting" | "recruit" | "conference";
export const WORK_LABEL: Record<WorkType, string> = { store: "店舗勤務", meeting: "ミーティング", recruit: "採用", conference: "会議" };
const WORK_RANK: Record<WorkType, number> = { store: 0, meeting: 1, recruit: 2, conference: 3 };
export type LaborLine = { gid?: string | null; person_id?: string | null; name: string; kind: "part" | "staff" | "helpin" | "helpstaff" | "timee"; start: number; end: number; work?: WorkType; position?: string; from_store?: string | null; source?: string | null };
export type LaborSetting = {
  part_wage_weekday: number; part_wage_weekend: number; night_mult: number;
  staff_monthly: number | null; staff_count: number | null; staff_coef: number; part_coef: number;
  break_threshold_h: number; break_minutes: number; open_min: number; close_min: number; biz_days: number;
  timee_wage?: number | null; timee_fee?: number; // タイミーの時給・手数料率（その日に有効な履歴）
};
// totalHours＝全部の時間（人件費のベース）。storeHours＝人時売上に使う時間（店舗勤務だけ）。otherHours＝種類ごと（人時売上には入らない）。
export type LaborResult = { totalHours: number; storeHours: number; otherHours: { meeting: number; recruit: number; conference: number }; partCost: number; staffCost: number; timeeCost: number; laborCost: number; warnings: { person: string; gid?: string; type: "break" | "overlap" }[] };

export const DEFAULT_SETTING: LaborSetting = {
  part_wage_weekday: 1100, part_wage_weekend: 1200, night_mult: 1.25,
  staff_monthly: null, staff_count: null, staff_coef: 1.0, part_coef: 1.0,
  break_threshold_h: 6, break_minutes: 60, open_min: 600, close_min: 1380, biz_days: 26,
  timee_wage: null, timee_fee: 0.30,
};

// タイミーの時給・手数料率の履歴。その日に有効なもの（開始日<=日付の最新）を使う。
export type LaborTimee = { effective_from: string; hourly: number; fee_rate: number };
export function effectiveTimee(rates: LaborTimee[], date: string): { hourly: number; fee: number } | null {
  const a = rates.filter((w) => w.effective_from <= date).sort((x, y) => (x.effective_from < y.effective_from ? 1 : -1))[0];
  return a ? { hourly: Number(a.hourly), fee: Number(a.fee_rate) } : null;
}
export function nextTimee(rates: LaborTimee[], date: string): LaborTimee | null {
  return rates.filter((w) => w.effective_from > date).sort((x, y) => (x.effective_from < y.effective_from ? -1 : 1))[0] ?? null;
}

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
  let totalMin = 0, partCost = 0, timeeCost = 0;
  let storeMinTot = 0, meetMinTot = 0, recMinTot = 0, confMinTot = 0;
  const warnings: LaborResult["warnings"] = [];
  for (const [gid, ls] of byPerson) {
    // 同じ人の全部の線を合わせて休憩・深夜・重なりを計算（今までどおり）。各分の仕事の種類は store>meeting>recruit>conference 優先。
    const cover = new Map<number, WorkType>();
    let rawMin = 0, mn = Infinity, mx = -Infinity;
    for (const l of ls) {
      rawMin += l.end - l.start; const w = l.work ?? "store";
      for (let m = l.start; m < l.end; m++) {
        const cur = cover.get(m);
        if (cur === undefined || WORK_RANK[w] < WORK_RANK[cur]) cover.set(m, w);
        if (m < mn) mn = m; if (m + 1 > mx) mx = m + 1;
      }
    }
    const worked = cover.size;
    let night = 0, storeMin = 0, meetMin = 0, recMin = 0, confMin = 0;
    for (const [m, w] of cover) { if (isNight(m)) night++; if (w === "store") storeMin++; else if (w === "meeting") meetMin++; else if (w === "recruit") recMin++; else confMin++; }
    const span = mx - mn;
    const gap = span - worked;
    const req = worked > s.break_threshold_h * 60 ? s.break_minutes : 0;
    const deduct = req - Math.min(gap, req);
    const net = worked - deduct;
    totalMin += net;
    // 休憩は店舗勤務から先に引く（足りない分だけミーティング→採用→会議から）
    let d = deduct; const take = (v: number) => { const t = Math.min(d, v); d -= t; return v - t; };
    storeMinTot += take(storeMin); meetMinTot += take(meetMin); recMinTot += take(recMin); confMinTot += take(confMin);
    const kind = ls[0].kind;
    // part / helpin（よそから来たヘルプ）＝この店で時給計算。helpstaff（社員のヘルプ）と staff は時間だけ（費用は別＝社員費や元の店）。
    if (kind === "part" || kind === "helpin") partCost += wage * (net / 60) + wage * ((s.night_mult ?? 1.25) - 1) * (night / 60);
    else if (kind === "timee" && s.timee_wage && s.timee_wage > 0) timeeCost += s.timee_wage * (net / 60) * (1 + (s.timee_fee ?? 0.30));
    const nm = ls[0].name;
    if (worked > s.break_threshold_h * 60 && deduct === 0 && gap < req) warnings.push({ person: nm, gid, type: "break" });
    if (rawMin > worked) warnings.push({ person: nm, gid, type: "overlap" });
  }
  let staffCost = 0;
  if ((s.staff_monthly ?? 0) > 0 && (s.staff_count ?? 0) > 0 && (s.biz_days ?? 0) > 0)
    staffCost = Math.round((s.staff_monthly as number) * (s.staff_count as number) * (s.staff_coef ?? 1) / s.biz_days);
  partCost = Math.round(partCost); timeeCost = Math.round(timeeCost);
  const h = (min: number) => Math.round((min / 60) * 100) / 100;
  return { totalHours: h(totalMin), storeHours: h(storeMinTot), otherHours: { meeting: h(meetMinTot), recruit: h(recMinTot), conference: h(confMinTot) }, partCost, staffCost, timeeCost, laborCost: partCost + staffCost + timeeCost, warnings };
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

// アルバイト時給の履歴（店×適用開始日）。計算はその日に有効なもの（開始日<=日付の最新）を使う。
export type LaborWage = { effective_from: string; part_wage_weekday: number; part_wage_weekend: number };
// その日に有効な時給。無ければ fallback（labor_store_setting の既定）。
export function effectiveWage(wages: LaborWage[], date: string, fallback: { weekday: number; weekend: number }): { weekday: number; weekend: number; from: string | null } {
  const applicable = wages.filter((w) => w.effective_from <= date).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0];
  if (applicable) return { weekday: Number(applicable.part_wage_weekday), weekend: Number(applicable.part_wage_weekend), from: applicable.effective_from };
  return { weekday: fallback.weekday, weekend: fallback.weekend, from: null };
}
// その日より後で、次に始まる時給（未来の変更予告用）。無ければ null。
export function nextWage(wages: LaborWage[], date: string): LaborWage | null {
  return wages.filter((w) => w.effective_from > date).sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1))[0] ?? null;
}

// らくしふ貼り付け。ParsedShift＝1人1日分（中抜けは segments 複数）。
//  segment.marker＝らくしふのセルの [ ] の中身（例「イエ本部」「Ye渋谷」）。印なし＝この店の勤務。
//  raw＝元のセル文字（参考）。
export type Seg = { start: number; end: number; marker?: string | null };
export type ParsedShift = { name: string; segments: Seg[]; raw?: string };
export type ParsedDay = { date: string; shifts: ParsedShift[] };

// 文字列から時刻の範囲（HH:MM-HH:MM、複数可＝中抜け）を取り出す。終了≤開始は翌日（+24h）。印は見ない（1日分の素の貼り付け用）。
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

// 1日分：各行「名前 … HH:MM-HH:MM（複数可＝中抜け）」。時刻が無い行は飛ばす。印（[ ]）も拾う。
export function parseRakushifuDay(text: string): ParsedShift[] {
  const out: ParsedShift[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/　/g, " ").trim();
    if (!line) continue;
    const firstIdx = line.search(/[\[［]|\d{1,2}:\d{2}/);
    const segs = parseMarkedSegments(firstIdx >= 0 ? line.slice(firstIdx) : ""); // 名前のあとの時間部分だけ読む
    if (segs.length === 0) continue; // 時刻が無い＝見出し等
    let name = firstIdx > 0 ? line.slice(0, firstIdx) : line;
    name = name.split(/[\t,]|\s{2,}/)[0].trim();
    if (!name) name = "（名前なし）";
    out.push({ name, segments: segs, raw: line });
  }
  return out;
}

const ymd = (y: number, mo: number, d: number) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// らくしふ表記を正規化：全角数字→半角、全角コロン/読点→半角、全角[]→半角、各種チルダ/ハイフン→~、全角空白→空白。
// （ポータルGAS labor_rkNormalize_ と同じ＋印の[]）
function rkNormalize(s: string): string {
  s = String(s ?? "");
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  s = s.replace(/[：]/g, ":").replace(/[，]/g, ",").replace(/[［]/g, "[").replace(/[］]/g, "]");
  s = s.replace(/[〜～~−–—\-]/g, "~");
  return s.replace(/　/g, " ").trim();
}
// 印（らくしふの [ ] の中身）を比べるためのキー。全角正規化＋空白除去。例「 イエ本部 」「イエ 本部」→「イエ本部」。
export function markerKey(s: string): string {
  return rkNormalize(s).replace(/\s+/g, "");
}

// 印つきの時間を取り出す。「[印]10:00~15:00,18:00~20:00」＝印は次の[印]まで続く。印なしの頭＝この店。終了≤開始は翌日。
//  連続・重なりは「同じ印どうし」だけ1本に結合（違う印は別の区間として残す）。
export function parseMarkedSegments(text: string): Seg[] {
  const s = rkNormalize(text);
  if (!s) return [];
  const parts = s.split(",").map((x) => x.trim()).filter(Boolean);
  let cur: string | null = null; // いまの印（null＝この店）
  const raw: { a: number; b: number; marker: string | null }[] = [];
  for (let p of parts) {
    const mk = p.match(/^\[([^\]]*)\]\s*/); // 先頭の [印]
    if (mk) { cur = mk[1].trim() || null; p = p.slice(mk[0].length).trim(); }
    if (!p) continue;
    const m = p.match(/^(\d{1,2}):(\d{2})~(\d{1,2}):(\d{2})/);
    if (!m) continue;
    const a = +m[1] * 60 + +m[2]; let b = +m[3] * 60 + +m[4]; if (b <= a) b += 1440;
    raw.push({ a, b, marker: cur });
  }
  if (!raw.length) return [];
  // 印ごとにまとめて、連続・重なりを結合
  const byMk = new Map<string, { a: number; b: number }[]>();
  for (const r of raw) { const k = r.marker ?? ""; (byMk.get(k) ?? byMk.set(k, []).get(k)!).push({ a: r.a, b: r.b }); }
  const out: Seg[] = [];
  for (const [k, arr] of byMk) {
    arr.sort((x, y) => x.a - y.a);
    const merged: [number, number][] = [[arr[0].a, arr[0].b]];
    for (let i = 1; i < arr.length; i++) {
      const last = merged[merged.length - 1];
      if (arr[i].a <= last[1]) last[1] = Math.max(last[1], arr[i].b);
      else merged.push([arr[i].a, arr[i].b]);
    }
    for (const [a, b] of merged) out.push({ start: a, end: b, marker: k || null });
  }
  return out.sort((a, b) => a.start - b.start);
}

// 1セルを解釈：null=勤務なし / "off"=休みのみ / {shifts(印つき), off}。
// 「休み/休/公休」は休み扱い。カンマ区切りの複数時間（中抜け）＋印（[ ]）対応。
function rkParseCell(raw: string): null | "off" | { shifts: Seg[]; off: boolean } {
  const s = rkNormalize(raw);
  if (!s) return null;
  const hadOff = /(^|,)\s*(休み|休|公休)\s*(,|$)/.test(s);
  const shifts = parseMarkedSegments(s);
  if (!shifts.length) return hadOff ? "off" : null;
  return { shifts, off: hadOff };
}

// 印の行き先を判定する。
//  thisStore＝いま見ている店。map＝会社の「印→店」対応（markerKey→store_id、null=店ではない＝外すだけ）。
//  excludeWords＝その店の「外す言葉」（印にこの語が入っていたら外す。例 本部/MTG/研修/面接）。
export type MarkerMap = Record<string, string | null>; // markerKey -> store_id | null(=店ではない)
export type WorkWords = { meeting: string[]; recruit: string[]; conference: string[] };
export const DEFAULT_WORK_WORDS: WorkWords = { meeting: ["MTG", "ミーティング"], recruit: ["面接", "採用"], conference: ["会議"] };
export type MarkerVerdict =
  | { type: "keep" }                              // この店の店舗勤務（印なし or この店の印）
  | { type: "work"; work: WorkType; reason: string } // ミーティング/採用/会議（人件費に入る・人時売上の時間には入らない）
  | { type: "exclude"; reason: string }           // 外すだけ（本部・研修等）
  | { type: "help"; toStore: string }             // 他店へのヘルプ（行き先の店）
  | { type: "unknown"; marker: string };          // 初めての印（どこの店か聞く）
// 判定の順番：①種類の言葉（ミーティング等）②外す言葉 ③他店の印（ヘルプ）④はじめて（聞く）。印なし＝店舗勤務。
export function classifyMarker(marker: string | null | undefined, thisStore: string, map: MarkerMap, excludeWords: string[], workWords?: WorkWords): MarkerVerdict {
  if (!marker) return { type: "keep" };
  const key = markerKey(marker);
  if (!key) return { type: "keep" };
  if (workWords) {
    for (const wk of (["meeting", "recruit", "conference"] as WorkType[])) {
      for (const w of workWords[wk as keyof WorkWords] ?? []) { const k = markerKey(w); if (k && key.includes(k)) return { type: "work", work: wk, reason: w }; }
    }
  }
  for (const w of excludeWords) { const wk = markerKey(w); if (wk && key.includes(wk)) return { type: "exclude", reason: w }; }
  if (key in map) {
    const dest = map[key];
    if (dest == null) return { type: "exclude", reason: marker };
    if (dest === thisStore) return { type: "keep" };
    return { type: "help", toStore: dest };
  }
  return { type: "unknown", marker };
}

// 複数日の表（らくしふ「Excel出力」。前ポータル指示書STEP2の形式）。ポータルGAS labor_parseRakushifuPaste と同じロジック。
//  見出し＝「日(曜)」（例 1(日)）が複数並ぶ最初の行。月・年は無いので baseDate（画面の日付）の年月から決める。
//  データ行＝[グループ番号(先頭行だけ)] 名前 日ごとのセル…。名前＝数字だけでない最初の空でないセル。日セルはその直後から見出し順。
//  休み・空は勤務なし＝入れない。日が小さくなったら翌月（年またぎも）。
export function parseRakushifuTable(text: string, baseDate: string): ParsedDay[] {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  let y = Number(baseDate.slice(0, 4)) || new Date().getFullYear();
  let mo = Number(baseDate.slice(5, 7)) || 1;

  // 見出し行＝「数字(」が複数（全体の6割以上かつ2つ以上）ある最初の行
  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const cs = lines[i].split("\t");
    let ok = 0, tot = 0;
    for (let c of cs) { c = c.trim(); if (!c) continue; tot++; if (/^\d{1,2}\s*[(（]/.test(c)) ok++; }
    if (tot > 0 && ok >= Math.max(2, Math.floor(tot * 0.6))) { headerIdx = i; break; }
  }
  if (headerIdx < 0) return []; // 複数日の表として読めない

  const dates: string[] = [];
  let prevDay = 0;
  for (const c of lines[headerIdx].split("\t")) {
    const m = c.trim().match(/^(\d{1,2})\s*[(（]/); if (!m) continue;
    const d = +m[1]; if (prevDay && d < prevDay) { mo++; if (mo > 12) { mo = 1; y++; } } prevDay = d;
    dates.push(ymd(y, mo, d));
  }
  if (!dates.length) return [];

  const byDate = new Map<string, ParsedShift[]>();
  for (const d of dates) byDate.set(d, []);
  for (let r = headerIdx + 1; r < lines.length; r++) {
    const cells = lines[r].split("\t");
    // 名前列＝数字だけではない最初の空でないセル（先頭のグループ番号は飛ばす）
    let ni = -1;
    for (let k = 0; k < cells.length; k++) { const t = cells[k].trim(); if (!t) continue; if (/^\d+$/.test(t)) continue; ni = k; break; }
    if (ni < 0) continue; // 名前なし（シフト無し行）は無視
    const name = cells[ni].trim();
    const dayCells = cells.slice(ni + 1); // 見出しは名前列ぶん左にずれている＝名前の次からが日セル
    for (let di = 0; di < dates.length; di++) {
      const pr = rkParseCell(di < dayCells.length ? dayCells[di] : "");
      if (pr === null || pr === "off") continue; // 空・休みは勤務なし
      byDate.get(dates[di])!.push({ name, segments: pr.shifts, raw: (dayCells[di] ?? "").trim() });
    }
  }
  return dates.map((d) => ({ date: d, shifts: byDate.get(d) ?? [] })).filter((x) => x.shifts.length > 0);
}
