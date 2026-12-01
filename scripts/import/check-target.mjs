#!/usr/bin/env node
// 取り込み先の準備確認（読み取りだけ・書き込みなし・個人情報は出さない）。
// .env.local → .env.import.local の順で接続先と鍵を読む。
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvFile(name) {
  const out = {};
  try {
    for (const line of readFileSync(path.join(process.cwd(), name), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
  return out;
}
const env = { ...loadEnvFile(".env.local"), ...loadEnvFile(".env.import.local"), ...process.env };
const URL = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !KEY) { console.error("URL と SERVICE_ROLE_KEY が必要です（.env.import.local）"); process.exit(1); }
const sb = createClient(URL, KEY, { auth: { persistSession: false } });

const cnt = async (t) => {
  const { count, error } = await sb.from(t).select("*", { count: "exact", head: true });
  return error ? `表なし/エラー(${error.code || error.message})` : count;
};

console.log("=== 取り込み先の準備確認（書き込みなし）===");
console.log("先:", URL);
const isProd = URL.includes("qemickgrcoxfqquzwcxx");
console.log("判定:", isProd ? "★ 本番(prod)" : URL.includes("pqvpdagjxbwkyrqblwgt") ? "dev(テスト)" : "不明");
console.log("");
console.log("会社(tenants):", await cnt("tenants"));
console.log("番号設定(code_sequences):", await cnt("code_sequences"), "（yellowに Y/YA の2件あるはず）");
console.log("登録リンク表(registration_invites):", await cnt("registration_invites"), "（表があれば0でOK）");
console.log("店舗(stores):", await cnt("stores"), "（本番取り込み前は0のはず）");
console.log("人(people):", await cnt("people"), "（本番は代表のみ＝1のはず）");
console.log("所属(assignments):", await cnt("assignments"));
console.log("役割(role_grants):", await cnt("role_grants"));
console.log("\n（読み取りのみ。何も書き込んでいません）");
