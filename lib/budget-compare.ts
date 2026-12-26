// 予算管理（本部）：画面の入力が「保存してある値と同じか」を、サーバー（save_budget_admin）と同じ計算で決める純ロジック。
//  サーバーは 原価・人件費を「金額＝round(売上×率)」で保存し、客数・客単価は guests_mode で片方を計算し直す。
//  なので画面も、率どうしではなく「保存される金額」どうしで比べる（売上が0や空だと人件費率は元にもどせないため）。
//  数字は型がちがっても（"1000" と 1000）同じ数なら同じ。

export type SavedBudget = {
  sales: number | null; profit: number | null; guests: number | null; avgSpend: number | null;
  costRate: number | null;   // ％（保存してある率×100）
  costAmt: number | null;    // 保存してある原価の金額
  laborAmt: number | null;   // 保存してある人件費の金額
};
export type BudgetFields = { sales: number | null; profit: number | null; costPct: number | null; laborPct: number | null; guests: number | null; avgSpend: number | null; guestsMode: "by_aov" | "by_guests" };

const n = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));
const eq = (a: unknown, b: unknown) => { const x = n(a), y = n(b); return x === y || (x != null && y != null && Math.abs(x - y) < 1e-9); };
// round(売上 × 率％ ÷ 100) を、浮動小数のずれなしで（率は入力の小数けたのまま整数にして掛ける）
export function amountOf(sales: number | null, pct: number | null): number | null {
  if (sales == null || pct == null) return null;
  const s = String(pct); const d = s.includes(".") ? s.length - s.indexOf(".") - 1 : 0;
  const scaled = Math.round(pct * 10 ** d);
  const v = (sales * scaled) / 10 ** (d + 2);
  return v >= 0 ? Math.round(v) : -Math.round(-v); // round half away from zero（Postgres の round と同じ）
}
const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
const rnd = (v: number) => (v >= 0 ? Math.round(v) : -Math.round(-v));

// サーバーが実際に保存する客数・客単価
export function savedGuests(f: BudgetFields): { guests: number | null; avgSpend: number | null } {
  if (f.guestsMode === "by_guests") {
    return { guests: f.guests, avgSpend: f.sales != null && (f.guests ?? 0) > 0 ? rnd(f.sales / f.guests!) : f.avgSpend };
  }
  return { guests: f.sales != null && (f.avgSpend ?? 0) > 0 ? rnd(f.sales / f.avgSpend!) : f.guests, avgSpend: f.avgSpend };
}

// 保存してある値とちがう欄の名前（同じなら空）
export function budgetDiff(saved: SavedBudget, f: BudgetFields): string[] {
  const out: string[] = [];
  if (!eq(f.sales, saved.sales)) out.push("sales");
  if (!eq(f.profit, saved.profit)) out.push("profit");
  if (!eq(amountOf(f.sales, f.costPct), saved.costAmt) || !eq(r1(f.costPct), r1(saved.costRate))) out.push("cost");
  // 売上が0のとき人件費はどの率でも0円（率は保存されないので元にもどせない）＝空欄でも同じとみなす
  const laborNew = amountOf(f.sales, f.laborPct);
  const zeroSales = n(f.sales) === 0 && n(saved.sales) === 0 && (laborNew ?? 0) === 0 && (n(saved.laborAmt) ?? 0) === 0;
  if (!zeroSales && !eq(laborNew, saved.laborAmt)) out.push("labor");
  const g = savedGuests(f);
  if (!eq(g.guests, saved.guests)) out.push("guests");
  if (!eq(g.avgSpend, saved.avgSpend)) out.push("avgSpend");
  return out;
}
