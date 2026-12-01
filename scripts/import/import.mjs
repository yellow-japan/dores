#!/usr/bin/env node
// DO'reS 取り込み「本当に実行」= CSVを読み、取り込み用関数(service_role)で名簿を入れる。
//   名簿だけ（店舗・社員・アルバイト・所属・役割・旧番号）。アカウントは作らない。メール/入社日は取り込まない。
//   冪等（旧番号＋由来・dinii外部IDで二重に入らない）。
//
//   使い方:
//     node scripts/import/import.mjs           … 下見（何も書き込まない。件数だけ）
//     node scripts/import/import.mjs --apply    … 本当に書き込む
//   必要な環境変数（.env.local か環境変数で）:
//     NEXT_PUBLIC_SUPABASE_URL      … 取り込み先（dev か prod）
//     SUPABASE_SERVICE_ROLE_KEY     … 取り込み用の鍵（代表が入れる。画面コードには入れない）
//   任意:
//     DORES_IMPORT_DIR  … CSV置き場（既定 ~/Documents/dores-import-private）
//     DORES_FC_DINII    … FC店の dinii外部ID をカンマ区切り（例 ST-xxx,ST-yyy,ST-zzz）
import { readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { loadCsv, colIndex, val } from "./lib/csv.mjs";

const YELLOW = "0000ffff-0000-0000-0000-000000000001";
const APPLY = process.argv.includes("--apply");
const DIR = process.env.DORES_IMPORT_DIR || path.join(os.homedir(), "Documents", "dores-import-private");
// FC店の判定：店舗名にこれらの語が含まれたら FC（既定: 栃木・所沢・羽島）。dinii IDでの指定も可。
const FC_NAMES = (process.env.DORES_FC_NAMES || "栃木,所沢,羽島").split(",").map((s) => s.trim()).filter(Boolean);
const FC_IDS = new Set((process.env.DORES_FC_DINII || "").split(",").map((s) => s.trim()).filter(Boolean));
const isFc = (dinii, name) => FC_IDS.has(dinii) || FC_NAMES.some((k) => (name || "").includes(k));

// 設定ファイルを軽く読む（NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY）
//   .env.local（ふだんの設定）→ .env.import.local（取り込み専用・本番の鍵はここ）の順で上書き。
//   どちらも Git 除外（.env*）。本番取り込みは .env.import.local に prodのURL＋service_role を入れる。
function loadEnvFile(name) {
  const out = {};
  try {
    const t = readFileSync(path.join(process.cwd(), name), "utf8");
    for (const line of t.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
  return out;
}
const env = { ...loadEnvFile(".env.local"), ...loadEnvFile(".env.import.local"), ...process.env };
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

function findFile(keyword) {
  const files = readdirSync(DIR).filter((f) => f.toLowerCase().endsWith(".csv"));
  const hit = files.find((f) => f.includes(keyword));
  if (!hit) throw new Error(`CSVが見つかりません（${keyword}）: ${DIR}`);
  return path.join(DIR, hit);
}
const empStatus = (s) => (s.includes("退社") ? "resigned" : s.includes("休") ? "leave" : "active");
const byIdAsc = (i) => (a, b) => {
  const x = val(a, i), y = val(b, i);
  const nx = Number(x), ny = Number(y);
  if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
  return x.localeCompare(y);
};

async function main() {
  console.log(`=== DO'reS 取り込み ${APPLY ? "本当に実行" : "下見（書き込みなし）"} ===`);
  console.log("先:", URL, " CSV:", DIR, " FC判定(店舗名):", FC_NAMES.join("・"));

  // --- CSV 読み込み＆マッピング ---
  const store = loadCsv(findFile("店舗"));
  const sI = {
    id: colIndex(store.header, "id"), name: colIndex(store.header, "店舗名"), area: colIndex(store.header, "エリア"),
    lea: colIndex(store.header, "店長"), sv: colIndex(store.header, ["担当", "SV"]),
  };
  const emp = loadCsv(findFile("社員"));
  const eI = {
    id: colIndex(emp.header, "id"), name: colIndex(emp.header, "氏名"), zai: colIndex(emp.header, "在籍"),
    store: colIndex(emp.header, ["担当", "店"]), left: colIndex(emp.header, "退社"),
  };
  const part = loadCsv(findFile("アルバイト"));
  const pI = {
    id: colIndex(part.header, "id"), name: colIndex(part.header, "氏名"), store: colIndex(part.header, "店舗"),
    stat: colIndex(part.header, "ステ"),
  };

  const empRows = emp.rows.slice().sort(byIdAsc(eI.id));
  const partRows = part.rows.slice().sort(byIdAsc(pI.id));
  console.log(`店舗 ${store.rows.length} / 社員 ${empRows.length} / アルバイト ${partRows.length}`);

  if (!APPLY) {
    console.log("\n（下見のため書き込みません。--apply で本当に実行します）");
    return;
  }
  if (!URL || !KEY) throw new Error("NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要です（.env.local）");
  const sb = createClient(URL, KEY, { auth: { persistSession: false } });
  const rpc = async (fn, args) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };

  // --- 店舗 ---
  for (const r of store.rows) {
    const dinii = val(r, sI.id);
    if (!dinii) continue;
    const name = val(r, sI.name);
    const fc = isFc(dinii, name);
    await rpc("import_store", {
      p_tenant: YELLOW, p_dinii: dinii, p_name: name, p_area: val(r, sI.area) || null,
      p_operation: fc ? "fc" : "direct",
      p_company_name: fc ? "FCパートナー" : "自社",
      p_company_type: fc ? "fc_partner" : "own",
    });
  }
  console.log("店舗 取り込み完了");

  // --- 社員（旧番号順）---
  for (const r of empRows) {
    const id = val(r, eI.id);
    if (!id) continue;
    const status = empStatus(val(r, eI.zai));
    await rpc("import_person", {
      p_tenant: YELLOW, p_legacy: id, p_kind: "employee", p_name: val(r, eI.name),
      p_status: status, p_left_on: status === "resigned" ? val(r, eI.left) || null : null,
      p_store_dinii: val(r, eI.store) || null,
    });
  }
  console.log("社員 取り込み完了");

  // --- アルバイト（旧番号順）---
  for (const r of partRows) {
    const id = val(r, pI.id);
    if (!id) continue;
    const status = empStatus(val(r, pI.stat));
    await rpc("import_person", {
      p_tenant: YELLOW, p_legacy: id, p_kind: "part_time", p_name: val(r, pI.name),
      p_status: status, p_left_on: null, p_store_dinii: val(r, pI.store) || null,
    });
  }
  console.log("アルバイト 取り込み完了");

  // --- 役割（店長=LEA / SV=AREA）---
  for (const r of store.rows) {
    const dinii = val(r, sI.id);
    const lea = val(r, sI.lea), sv = val(r, sI.sv);
    if (lea) await rpc("import_role", { p_tenant: YELLOW, p_person_legacy: lea, p_role: "LEA", p_store_dinii: dinii });
    if (sv) await rpc("import_role", { p_tenant: YELLOW, p_person_legacy: sv, p_role: "AREA", p_store_dinii: dinii });
  }
  console.log("役割 取り込み完了");

  // --- 結果の件数 ---
  const cnt = async (t) => (await sb.from(t).select("*", { count: "exact", head: true })).count;
  console.log("\n--- 取り込み後の件数 ---");
  console.log("店舗:", await cnt("stores"), " 人:", await cnt("people"), " 所属:", await cnt("assignments"), " 役割:", await cnt("role_grants"));
}

main().catch((e) => {
  console.error("エラー:", e.message);
  process.exit(1);
});
