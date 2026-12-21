// 架空データを dores-dev に入れる。使い方： node scripts/loadtest/seed.mjs --months 3
//  安全：.env.loadtest.local の dev ref と URL が一致するときだけ動く（_env.mjs）。本番には入れない。
import { loadEnv, fail } from "./_env.mjs";
import { buildTenant, PRESETS } from "./gen.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const months = Math.max(1, parseInt(arg("--months", "3"), 10));

const today = new Date();
const to = today.toISOString().slice(0, 10);
const f = new Date(today); f.setMonth(f.getMonth() - months); f.setDate(f.getDate() + 1);
const from = f.toISOString().slice(0, 10);

const { sb, ref } = loadEnv();
console.log(`dev(${ref}) に ${months}か月ぶん（${from}〜${to}）を入れます…`);

// 日ごとに増える表（1年ぶんの見込み計算用）
const DAILY = new Set(["store_daily_sales", "labor_plan", "daily_reports", "shift_requests", "shifts", "shift_submissions", "timecard_punches", "timecard_days", "shift_periods", "store_budget", "store_target"]);

async function run(preset, extra) {
  const t = buildTenant({ ...preset, from, to, ...extra });
  console.log(`\n■ ${t.slug}（${t.host}）tenant=${t.tenantId}`);
  const counts = {}; let fixed = 0, daily = 0;
  for (const { table, rows, onConflict } of t.batches) {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { error } = onConflict ? await sb.from(table).upsert(chunk, { onConflict }) : await sb.from(table).insert(chunk);
      if (error) fail(`${table} の投入に失敗（${i}行目付近）：${error.message}`);
    }
    counts[table] = rows.length; (DAILY.has(table) ? (daily += rows.length) : (fixed += rows.length));
    process.stdout.write(`  ${table}=${rows.length}`);
  }
  console.log(`\n  小計：固定 ${fixed} 行 / 日ごと ${daily} 行`);
  return { slug: t.slug, counts, fixed, daily, tenantId: t.tenantId, host: t.host };
}

const days = Math.round((new Date(to) - new Date(from)) / 86400000) + 1;
const L = await run(PRESETS.L);
const B = await run(PRESETS.B);
const totFixed = L.fixed + B.fixed, totDaily = L.daily + B.daily;
const proj1y = totFixed + Math.round(totDaily * (365 / days));
console.log(`\n=== まとめ ===`);
console.log(`期間 ${days} 日。行数：固定 ${totFixed} / 日ごと ${totDaily} / 合計 ${totFixed + totDaily}`);
console.log(`1年ぶんの行数の見込み：約 ${proj1y} 行（固定 + 日ごと×${(365 / days).toFixed(1)}）`);
console.log(`\nDBの大きさは、入れる前と後に dev の SQL エディタで scripts/loadtest/db_size.sql を実行して比べてください。`);
console.log(`tenant_id：L=${L.tenantId} / B=${B.tenantId}（clean.mjs がこの2社だけ消します）`);
