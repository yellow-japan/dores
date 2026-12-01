// 小さなCSVパーサ（ダブルクォート・カンマ・改行に対応）。依存なし。
// 返り値: { header: string[], rows: string[][] }（完全な空行は除外）
import { readFileSync } from "node:fs";

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let i = 0;
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    rows.push(row);
    row = [];
  };
  // BOM除去
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === ",") {
      pushField();
      i++;
      continue;
    }
    if (c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      pushField();
      pushRow();
      i++;
      continue;
    }
    field += c;
    i++;
  }
  // 末尾
  pushField();
  if (row.length > 1 || row[0] !== "") pushRow();

  const norm = (s) => (s ?? "").normalize("NFKC").trim();
  const all = rows.map((r) => r.map(norm));
  const header = all.length ? all[0] : [];
  const data = all.slice(1).filter((r) => r.some((c) => c !== ""));
  return { header, rows: data };
}

export function loadCsv(path) {
  return parseCsv(readFileSync(path, "utf8"));
}

// ヘッダ名から列番号を探す（部分一致・除外語つき）
export function colIndex(header, includes, exclude = []) {
  const inc = Array.isArray(includes) ? includes : [includes];
  for (let i = 0; i < header.length; i++) {
    const h = header[i];
    if (inc.every((k) => h.includes(k)) && !exclude.some((x) => h.includes(x))) return i;
  }
  return -1;
}

export const val = (row, i) => (i >= 0 && i < row.length ? (row[i] ?? "").normalize("NFKC").trim() : "");
