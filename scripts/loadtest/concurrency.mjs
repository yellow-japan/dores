// 同時アクセスの測定（dev）：画面が実際に叩く REST(PostgREST)経由のクエリを N 件同時に投げ、遅さ・エラーを測る。
//  これが本番(Vercel→Supabase)と同じ道。本番にはつながない。dev は小さい(Nano)ので本番より悪く出る前提。
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const e = {}; for (const l of readFileSync(".env.loadtest.local", "utf8").split("\n")) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) e[m[1]] = m[2]; }
if (!e.LOADTEST_SUPABASE_URL?.includes(e.LOADTEST_DEV_PROJECT_REF)) { console.error("🛑 dev ref 不一致"); process.exit(1); }
const sb = createClient(e.LOADTEST_SUPABASE_URL, e.LOADTEST_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const LEVELS = (process.argv[2] || "50,100,300").split(",").map(Number);

const L = (await sb.from("tenants").select("id").eq("slug", "test-l").single()).data.id;
const stores = ((await sb.from("stores").select("id").eq("tenant_id", L).limit(15)).data ?? []).map(r => r.id);
const per = (await sb.from("shift_periods").select("start_on,end_on").eq("store_id", stores[0]).order("start_on", { ascending: false }).range(1, 1)).data?.[0];
const pstart = per.start_on, pend = per.end_on;
console.log(`dev(${e.LOADTEST_DEV_PROJECT_REF})：③が読む「店×半月の希望」REST を同時に。店 ${stores.length}・半月 ${pstart}〜${pend}`);

const pctl = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };
// ③の読み込みを模す：希望(store+日付)の select。索引(store_id,business_date)を通る実クエリ。
async function oneRequest(store) {
  const t0 = Date.now();
  const { error } = await sb.from("shift_requests").select("id,person_id,start_min,end_min,business_date").eq("store_id", store).gte("business_date", pstart).lte("business_date", pend);
  return { ms: Date.now() - t0, ok: !error, err: error?.message };
}

for (const n of LEVELS) {
  await oneRequest(stores[0]).catch(() => {}); // ウォーム
  const t0 = Date.now();
  const res = await Promise.all(Array.from({ length: n }, (_, i) => oneRequest(stores[i % stores.length])));
  const wall = Date.now() - t0;
  const oks = res.filter(r => r.ok).map(r => r.ms);
  const errs = res.filter(r => !r.ok);
  const kinds = [...new Set(errs.map(r => (r.err || "").slice(0, 50)))];
  console.log(`\n■ 同時 ${n}件`);
  console.log(`  成功 ${oks.length} / 失敗 ${errs.length}`);
  if (oks.length) console.log(`  応答(ms)  p50 ${pctl(oks, 0.5)} / p95 ${pctl(oks, 0.95)} / 最大 ${Math.max(...oks)}  ・ 全体 ${wall}ms ・ 秒あたり約${Math.round(n / (wall / 1000))}件`);
  if (errs.length) console.log(`  失敗の種類: ${kinds.join(" / ")}`);
}
console.log("\n（dev は Nano。本番 Pro はもっと大きいので、同じ件数ならこれより速い前提。RLSは行ごとに権限判定が入るぶん実アプリはもう少し重い）");
