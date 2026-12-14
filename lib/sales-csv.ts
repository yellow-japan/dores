// ダイニーの「店舗別売上一覧」CSV を取り込み用の行に変換する。
//  ファイル名の YYYYMMDD-YYYYMMDD から日付を決める（開始=終了＝1日分だけが取り込み対象）。
//  率（チェックイン率・リピーター比率・目標達成率）は 0〜1 にそろえる。数字のカンマ・%・円は外す。

export type SalesRow = {
  name: string;
  net_sales: number | null; guests: number | null;
  checkin_rate: number | null; repeater_rate: number | null; avg_spend: number | null;
  sales_target: number | null; target_rate: number | null; target_diff: number | null;
  lunch_sales: number | null; lunch_guests: number | null; lunch_avg: number | null;
  dinner_sales: number | null; dinner_guests: number | null; dinner_avg: number | null;
};

export function parseFilenameDates(fileName: string): { from: string | null; to: string | null } {
  const fmt8 = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const fmtDash = (s: string) => s; // YYYY-MM-DD はそのまま
  // ① 8桁-8桁（例 20261213-20261213 / 範囲 20261201-20261231）
  const m = fileName.match(/(\d{8})\s*-\s*(\d{8})/);
  if (m) return { from: fmt8(m[1]), to: fmt8(m[2]) };
  // ② YYYY-MM-DD 〜 YYYY-MM-DD（ハイフン区切りの日付が2つ）
  const m2 = fileName.match(/(20\d{2}-\d{2}-\d{2}).*?(20\d{2}-\d{2}-\d{2})/);
  if (m2) return { from: fmtDash(m2[1]), to: fmtDash(m2[2]) };
  // ③ 1つの日付しか無いとき＝その1日分として扱う（ダイニーの1日ダウンロード名に対応）。
  //    20xx 年のみ採用（IDなどの誤検知を避ける）。
  const one = fileName.match(/(20\d{6})/);
  if (one) { const d = fmt8(one[1]); return { from: d, to: d }; }
  const oneDash = fileName.match(/(20\d{2}-\d{2}-\d{2})/);
  if (oneDash) return { from: oneDash[1], to: oneDash[1] };
  return { from: null, to: null };
}

export function isOneDay(from: string | null, to: string | null): boolean {
  return !!from && !!to && from === to;
}

// 列名（ゆらぎを吸収するため正規化して突き合わせ）
const COLS: { keys: string[]; field: keyof SalesRow; kind: "num" | "int" | "rate" }[] = [
  { keys: ["店舗名", "店舗"], field: "name", kind: "num" }, // name は特別扱い
  { keys: ["売上", "売上高"], field: "net_sales", kind: "num" },
  { keys: ["売上目標", "目標売上"], field: "sales_target", kind: "num" },
  { keys: ["目標達成率", "達成率"], field: "target_rate", kind: "rate" },
  { keys: ["売上目標差分", "目標差分", "差分"], field: "target_diff", kind: "num" },
  { keys: ["客数"], field: "guests", kind: "int" },
  { keys: ["客チェックイン率", "チェックイン率"], field: "checkin_rate", kind: "rate" },
  { keys: ["リピーター比率", "リピート率", "リピーター率"], field: "repeater_rate", kind: "rate" },
  { keys: ["客単価"], field: "avg_spend", kind: "num" },
  { keys: ["ランチ売上"], field: "lunch_sales", kind: "num" },
  { keys: ["ランチ客数"], field: "lunch_guests", kind: "int" },
  { keys: ["ランチ客単価"], field: "lunch_avg", kind: "num" },
  { keys: ["ディナー売上"], field: "dinner_sales", kind: "num" },
  { keys: ["ディナー客数"], field: "dinner_guests", kind: "int" },
  { keys: ["ディナー客単価"], field: "dinner_avg", kind: "num" },
];

const normHead = (s: string) => s.replace(/[\s　"]+/g, "").toLowerCase();

function toNumber(raw: string | undefined, kind: "num" | "int" | "rate"): number | null {
  if (raw == null) return null;
  let s = raw.replace(/[,，\s　円"]/g, "").trim();
  if (s === "" || s === "-" || s === "ー") return null;
  const pct = s.includes("%") || s.includes("％");
  s = s.replace(/[%％]/g, "");
  let v = Number(s);
  if (!isFinite(v)) return null;
  if (kind === "int") return Math.round(v);
  if (kind === "rate") {
    if (pct) v = v / 100;          // "45.2%" → 0.452
    else if (v > 1) v = v / 100;   // "45.2"  → 0.452（%表記なしの保険）
    return v;
  }
  return v;
}

// 1行を CSV のフィールド配列へ（ダブルクオート対応）
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export function parseDiniiCsv(text: string): SalesRow[] {
  const clean = text.replace(/^﻿/, "");
  const lines = clean.split(/\r\n|\n|\r/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0]).map(normHead);

  // 各フィールド → 列番号
  const colIndex: Partial<Record<keyof SalesRow, number>> = {};
  for (const c of COLS) {
    const idx = header.findIndex((h) => c.keys.some((k) => normHead(k) === h));
    if (idx >= 0) colIndex[c.field] = idx;
  }
  const nameIdx = colIndex.name;
  if (nameIdx == null) return [];

  const rows: SalesRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const f = splitCsvLine(lines[i]);
    const name = (f[nameIdx] ?? "").replace(/"/g, "").trim();
    if (!name) continue;
    if (/合計|総計|全店|total/i.test(name.replace(/\s/g, ""))) continue; // 合計行は飛ばす
    const row = { name } as SalesRow;
    for (const c of COLS) {
      if (c.field === "name") continue;
      const idx = colIndex[c.field];
      (row as Record<string, unknown>)[c.field] = idx == null ? null : toNumber(f[idx], c.kind);
    }
    rows.push(row);
  }
  return rows;
}
