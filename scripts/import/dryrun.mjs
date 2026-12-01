#!/usr/bin/env node
// DO'reS 取り込み「試し実行」= 何も書き込まず、件数・問題・対応づけの可否だけを出す。
// 出力は個人情報を含めない（数字・列名・可否だけ）。
//   使い方: node scripts/import/dryrun.mjs
//   CSV置き場: 環境変数 DORES_IMPORT_DIR（既定 ~/Documents/dores-import-private）
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCsv, colIndex, val } from "./lib/csv.mjs";

const DIR = process.env.DORES_IMPORT_DIR || path.join(os.homedir(), "Documents", "dores-import-private");

function findFile(keyword) {
  let files = [];
  try { files = readdirSync(DIR).filter((f) => f.toLowerCase().endsWith(".csv")); } catch { return null; }
  const hit = files.find((f) => f.includes(keyword));
  return hit ? path.join(DIR, hit) : null;
}
const count = (arr, pred) => arr.reduce((n, x) => n + (pred(x) ? 1 : 0), 0);
const dupCount = (vals) => {
  const m = new Map();
  for (const v of vals) if (v) m.set(v, (m.get(v) || 0) + 1);
  let dup = 0; for (const [, c] of m) if (c > 1) dup += c;
  return dup;
};

console.log("=== DO'reS 取り込み 試し実行（個人情報なし）===");
console.log("CSV置き場:", DIR);

// ---------- 店舗 ----------
const sp = findFile("店舗");
let storeIds = new Set(), storeNames = new Set(), storeCount = 0;
let siId = -1, siName = -1, siLea = -1, siSv = -1, siArea = -1;
if (sp) {
  const { header, rows } = loadCsv(sp);
  siId = colIndex(header, "id"); siName = colIndex(header, "店舗名"); siArea = colIndex(header, "エリア");
  siLea = colIndex(header, "店長"); siSv = colIndex(header, ["担当", "SV"]);
  storeCount = rows.length;
  for (const r of rows) { const id = val(r, siId), nm = val(r, siName); if (id) storeIds.add(id); if (nm) storeNames.add(nm); }
  console.log("\n[店舗] 列:", header.filter(Boolean));
  console.log("[店舗] 件数:", storeCount);
  console.log("[店舗] 店長社員ID 記入あり:", count(rows, (r) => !!val(r, siLea)), " / 担当SV社員ID 記入あり:", count(rows, (r) => !!val(r, siSv)));
  const fcNames = (process.env.DORES_FC_NAMES || "栃木,所沢,羽島").split(",").map((s) => s.trim()).filter(Boolean);
  const fcHit = count(rows, (r) => fcNames.some((k) => val(r, siName).includes(k)));
  console.log(`[店舗] FC判定(店舗名に ${fcNames.join("・")} を含む): ${fcHit} 店（直営は ${storeCount - fcHit} 店）`);
} else console.log("\n[店舗] CSV未検出");

function storeResolvability(rows, idx, label) {
  let byId = 0, byName = 0, none = 0, empty = 0;
  for (const r of rows) {
    const v = val(r, idx);
    if (!v) { empty++; continue; }
    if (storeIds.has(v)) byId++;
    else if (storeNames.has(v)) byName++;
    else none++;
  }
  console.log(`[${label}] 店舗の対応: ID一致 ${byId} / 店舗名一致 ${byName} / 不明 ${none} / 空 ${empty}`);
}

// ---------- 社員 ----------
const ep = findFile("社員");
let empIds = [], empNames = [];
if (ep) {
  const { header, rows } = loadCsv(ep);
  const iId = colIndex(header, "id"), iName = colIndex(header, "氏名"), iMail = colIndex(header, "メール");
  const iZai = colIndex(header, "在籍"), iStore = colIndex(header, ["担当", "店"]), iReg = colIndex(header, "登録日"), iLeft = colIndex(header, "退社");
  console.log("\n[社員] 列:", header.filter(Boolean));
  console.log("[社員] 件数:", rows.length);
  if (iZai >= 0) {
    const m = {}; for (const r of rows) { const k = val(r, iZai) || "(空)"; m[k] = (m[k] || 0) + 1; }
    console.log("[社員] 在籍状況:", m);
  }
  console.log("[社員] メール記入あり:", count(rows, (r) => /@/.test(val(r, iMail))), "（※今回は取り込まない。登録時に本人が入力）");
  console.log("[社員] 登録日(入社日に使う案) 記入あり:", count(rows, (r) => !!val(r, iReg)));
  console.log("[社員] 旧番号(id) 重複:", dupCount(rows.map((r) => val(r, iId))));
  storeResolvability(rows, iStore, "社員");
  empIds = rows.map((r) => val(r, iId));
  empNames = rows.map((r) => val(r, iName)).filter(Boolean);
} else console.log("\n[社員] CSV未検出");

// ---------- アルバイト ----------
const pp = findFile("アルバイト");
let partNames = [];
if (pp) {
  const { header, rows } = loadCsv(pp);
  const iId = colIndex(header, "id"), iStore = colIndex(header, "店舗"), iName = colIndex(header, "氏名");
  const iStat = colIndex(header, "ステ"), iRole = colIndex(header, "役割"), iWage = colIndex(header, "時給"), iMail = colIndex(header, "メール");
  console.log("\n[アルバイト] 列:", header.filter(Boolean));
  console.log("[アルバイト] 件数:", rows.length);
  if (iStat >= 0) {
    const m = {}; for (const r of rows) { const k = val(r, iStat) || "(空)"; m[k] = (m[k] || 0) + 1; }
    console.log("[アルバイト] ステータス:", m);
  }
  console.log("[アルバイト] メール列:", iMail >= 0 ? "あり" : "なし（登録時に本人が入力）");
  console.log("[アルバイト] 旧番号(id) 重複:", dupCount(rows.map((r) => val(r, iId))));
  storeResolvability(rows, iStore, "アルバイト");
  partNames = rows.map((r) => val(r, iName)).filter(Boolean);
} else console.log("\n[アルバイト] CSV未検出");

// ---------- 役割(店長/SV)の人の対応 ----------
if (sp && empIds.length) {
  const { rows } = loadCsv(sp);
  const empIdSet = new Set(empIds.filter(Boolean));
  const leaVals = rows.map((r) => val(r, siLea)).filter(Boolean);
  const svVals = rows.map((r) => val(r, siSv)).filter(Boolean);
  const matchable = (arr) => count(arr, (v) => empIdSet.has(v));
  console.log("\n[役割] 店長社員ID→社員idに一致:", matchable(leaVals), "/", leaVals.length);
  console.log("[役割] 担当SV社員ID→社員idに一致:", matchable(svVals), "/", svVals.length);
}

// ---------- 社員×アルバイト 同一氏名（件数のみ）----------
if (empNames.length && partNames.length) {
  const es = new Set(empNames);
  const overlap = new Set(partNames.filter((n) => es.has(n)));
  console.log("\n[重複候補] 社員とアルバイトに同じ氏名:", overlap.size, "件（氏名一致のみ・要目視）");
}

console.log("\n=== 試し実行おわり（何も書き込んでいません）===");
