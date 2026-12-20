// .env.loadtest.local だけを読み、dores-dev のプロジェクトIDと一致するときだけ使えるようにする。
//  本番用の .env.local は読まない（混ざらないように）。値はログに出さない。
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const FILE = ".env.loadtest.local";

export function loadEnv() {
  let text;
  try { text = readFileSync(FILE, "utf8"); }
  catch { fail(`${FILE} が見つかりません。dev のURLとキーを入れてください（README参照）。`); }
  const env = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  const url = env.LOADTEST_SUPABASE_URL, key = env.LOADTEST_SERVICE_ROLE_KEY, ref = env.LOADTEST_DEV_PROJECT_REF;
  if (!url || !key || !ref) fail(`${FILE} に LOADTEST_SUPABASE_URL / LOADTEST_SERVICE_ROLE_KEY / LOADTEST_DEV_PROJECT_REF の3つが必要です。`);

  // 安全装置：URL のプロジェクトID（<ref>.supabase.co）が、指定した dev の ref と一致するときだけ動く。
  const host = (() => { try { return new URL(url).host; } catch { return ""; } })();
  const urlRef = host.endsWith(".supabase.co") ? host.split(".")[0] : "";
  if (!urlRef) fail(`LOADTEST_SUPABASE_URL が supabase の形（https://<ref>.supabase.co）ではありません。`);
  if (urlRef !== ref) fail(`安全のため中止：URL のプロジェクトID(${urlRef}) と LOADTEST_DEV_PROJECT_REF(${ref}) が一致しません。dev 以外には流しません。`);

  const sb = createClient(url, key, { auth: { persistSession: false } });
  return { sb, ref: urlRef };
}

export function fail(msg) { console.error("🛑 " + msg); process.exit(1); }
