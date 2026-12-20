// シフト（半月ごと）の純ロジック。サーバー・画面・テストで共用。時刻は分（0=0:00、26:00=1560）。
//  期間：1〜15日／16日〜末日。締切の既定：1〜15日分＝前月20日／16〜末日分＝当月5日（店ごとに変更可）。
//  時間帯の既定：ランチ 11:00–14:00（660–840）／ディナー 18:00–23:00（1080–1380）。人数オーバーは「表示だけ」。

export type Half = "first" | "second";
export type SlotTimes = { lunchStart: number; lunchEnd: number; dinnerStart: number; dinnerEnd: number };
export const DEFAULT_SLOTS: SlotTimes = { lunchStart: 660, lunchEnd: 840, dinnerStart: 1080, dinnerEnd: 1380 };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// その日が属する半月の期間と、既定の締切。deadlineADay＝1〜15日分の締切の日(前月)、deadlineBDay＝16〜末日分の締切の日(当月)。
export function shiftPeriodFor(dateStr: string, deadlineADay = 20, deadlineBDay = 5): { start: string; end: string; deadline: string; half: Half } {
  const y = Number(dateStr.slice(0, 4)), m = Number(dateStr.slice(5, 7)), d = Number(dateStr.slice(8, 10));
  if (d <= 15) {
    // 1〜15日：締切は前月の deadlineADay
    const pm = m === 1 ? 12 : m - 1; const py = m === 1 ? y - 1 : y;
    return { start: ymd(y, m, 1), end: ymd(y, m, 15), deadline: ymd(py, pm, Math.min(deadlineADay, lastDay(py, pm))), half: "first" };
  }
  // 16〜末日：締切は当月の deadlineBDay
  return { start: ymd(y, m, 16), end: ymd(y, m, lastDay(y, m)), deadline: ymd(y, m, Math.min(deadlineBDay, lastDay(y, m))), half: "second" };
}

// 2つの時間帯が重なるか（[s,e)）
const overlaps = (s1: number, e1: number, s2: number, e2: number) => s1 < e2 && e1 > s2;

export type DayReq = { start: number; end: number };
// 時間帯 [winStart, winEnd) を stepMin ごとに区切り、「同時にいる人数の最少」を返す（人手不足を見逃さない）。
export function minConcurrent(reqs: DayReq[], winStart: number, winEnd: number, stepMin = 15): number {
  if (winEnd <= winStart) return 0;
  let min = Infinity;
  for (let g = winStart; g < winEnd; g += stepMin) {
    let c = 0;
    for (const r of reqs) if (r.start <= g && r.end > g) c++;
    if (c < min) min = c;
  }
  return min === Infinity ? 0 : min;
}
// その日の希望群から、ランチ/ディナーに「同時にいる最少人数」を数える（少しでも重なる人を全部数えない）。
export function slotCounts(reqs: DayReq[], slots: SlotTimes = DEFAULT_SLOTS): { lunch: number; dinner: number } {
  return {
    lunch: minConcurrent(reqs, slots.lunchStart, slots.lunchEnd),
    dinner: minConcurrent(reqs, slots.dinnerStart, slots.dinnerEnd),
  };
}

export type NeedCounts = { lunch: number; dinner: number };
// オーバー/たりない/ちょうど（差＝希望−必要）。表示用。
export function slotDiff(have: { lunch: number; dinner: number }, need: NeedCounts): { lunch: number; dinner: number } {
  return { lunch: have.lunch - need.lunch, dinner: have.dinner - need.dinner };
}

// ある人の希望[s,e)が、すでに必要人数をこえている時間帯に入るか（＝オーバーの日か）。先に出た人数 priorCounts。
export function isOverForRequest(req: DayReq, priorCounts: { lunch: number; dinner: number }, need: NeedCounts, slots: SlotTimes = DEFAULT_SLOTS): { lunch: boolean; dinner: boolean } {
  return {
    lunch: overlaps(req.start, req.end, slots.lunchStart, slots.lunchEnd) && priorCounts.lunch >= need.lunch && need.lunch > 0,
    dinner: overlaps(req.start, req.end, slots.dinnerStart, slots.dinnerEnd) && priorCounts.dinner >= need.dinner && need.dinner > 0,
  };
}

// 半月の表記：「1月前半（1/1〜1/15）」。start は期間の開始日（YYYY-MM-DD）。
export function halfLabel(start: string): string {
  return `${Number(start.slice(5, 7))}月${Number(start.slice(8, 10)) <= 15 ? "前半" : "後半"}`;
}
export function halfLabelFull(start: string, end: string): string {
  const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  return `${halfLabel(start)}（${md(start)}〜${md(end)}）`;
}

export const SLOT_LABEL = { lunch: "ランチ", dinner: "ディナー" } as const;
export const hhmm = (min: number) => `${pad(Math.floor((min % 1440) / 60))}:${pad(min % 60)}`;

// 土日祝か（dow_kind 判定用）
export function dowKind(dateStr: string, holidays: Set<string>): "weekday" | "holiday" {
  const dt = new Date(dateStr + "T00:00:00+09:00");
  return dt.getDay() === 0 || dt.getDay() === 6 || holidays.has(dateStr) ? "holiday" : "weekday";
}
