// 架空データ（テスト会社L/B）だけを dores-dev から消す。使い方： node scripts/loadtest/clean.mjs
//  安全：dev ref 一致時のみ（_env.mjs）。slug が test-l / test-b のテナントだけを対象にする。
import { loadEnv, fail } from "./_env.mjs";

const { sb, ref } = loadEnv();
const { data: ts, error } = await sb.from("tenants").select("id, slug").in("slug", ["test-l", "test-b"]);
if (error) fail("tenants の取得に失敗：" + error.message);
const ids = (ts ?? []).map((t) => t.id);
if (ids.length === 0) { console.log("消すテスト会社はありません（test-l / test-b なし）。"); process.exit(0); }
console.log(`dev(${ref}) から ${ids.length} 社ぶんの架空データを消します…`);

// 子→親の順（tenant_id で絞って削除）。最後に hostnames・tenants。
const BY_TENANT = [
  "timecard_punches", "timecard_days", "shift_requests", "shift_submissions", "shift_day_off", "shifts",
  "labor_help", "labor_plan", "shift_need", "shift_store_setting", "shift_periods", "shift_company_setting",
  "daily_reports", "store_daily_sales", "store_budget", "store_target", "task_targets", "tasks", "notice_targets", "notices",
  "department_leads", "assignments", "role_grants", "employment_history", "people_private", "people", "departments",
  "stores", "brands", "areas", "companies", "tenant_features",
];
for (const table of BY_TENANT) {
  const { error: e } = await sb.from(table).delete().in("tenant_id", ids);
  if (e) console.warn(`  ⚠ ${table}: ${e.message}`); else process.stdout.write(`  ${table}`);
}
await sb.from("tenant_hostnames").delete().in("tenant_id", ids);
const { error: te } = await sb.from("tenants").delete().in("id", ids);
if (te) fail("\ntenants の削除に失敗（まだ子データが残っている可能性）：" + te.message);
console.log("\n消しました。");
