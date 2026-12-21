// 架空データ生成（純関数・I/Oなし）。seed.mjs と selfcheck（pglite検証）で共用。
//  明らかに架空：会社「テスト会社L/B」・店「テストL店001」・人「テストL太郎0001」。本物の名前・金額は使わない。
import { randomUUID } from "node:crypto";

const pad = (n, w = 2) => String(n).padStart(w, "0");
const ymd = (d) => d.toISOString().slice(0, 10);
// 半月の開始日（1〜15 / 16〜末）
function halfStart(dateStr) {
  const y = +dateStr.slice(0, 4), m = +dateStr.slice(5, 7), d = +dateStr.slice(8, 10);
  return d <= 15 ? `${y}-${pad(m)}-01` : `${y}-${pad(m)}-16`;
}
function halfEnd(startStr) {
  const y = +startStr.slice(0, 4), m = +startStr.slice(5, 7), d = +startStr.slice(8, 10);
  if (d === 1) return `${y}-${pad(m)}-15`;
  return ymd(new Date(Date.UTC(y, m, 0))); // 月末
}
// 連番の疑似乱数（再現できるように）
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0xffffffff; }; }
function datesBetween(from, to) { const out = []; const a = new Date(from + "T00:00:00Z"), b = new Date(to + "T00:00:00Z"); for (const d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) out.push(ymd(d)); return out; }
function monthsBetween(from, to) { const out = []; let y = +from.slice(0, 4), m = +from.slice(5, 7); const ey = +to.slice(0, 4), em = +to.slice(5, 7); while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${pad(m)}-01`); m++; if (m > 12) { m = 1; y++; } } return out; }

const FEATURES = ["daily_report", "tasks", "calendar", "recruiting", "shifts", "timecard", "people", "store_page", "sales_overview", "pl", "labor_sim", "people_analytics", "budget_admin"];

// 1社ぶんの全行を {table, rows}[] で返す（依存順）。
export function buildTenant({ tag, slug, name, host, stores: nStores, employees: nEmp, parts: nPart, from, to, hiddenFeatures = [] }) {
  const r = rng(tag.split("").reduce((a, c) => a + c.charCodeAt(0), 7));
  const tenantId = randomUUID();
  const out = [];
  const push = (table, rows, onConflict) => { if (rows.length) out.push({ table, rows, onConflict }); };

  push("tenants", [{ id: tenantId, slug, display_name: name, status: "active" }]);
  push("tenant_hostnames", [{ hostname: host, kind: "tenant", tenant_id: tenantId }]);
  // tenant_features は会社を作ると自動で用意される（トリガ）。状態だけ上書き（upsert）。
  push("tenant_features", FEATURES.map((k, i) => ({ tenant_id: tenantId, feature_key: k, state: hiddenFeatures.includes(k) ? "hidden" : "available", sort_order: i })), "tenant_id,feature_key");

  const companyId = randomUUID();
  push("companies", [{ id: companyId, tenant_id: tenantId, name: `${name}（本体）`, company_type: "own" }]);
  const brandId = randomUUID();
  push("brands", [{ id: brandId, tenant_id: tenantId, name: `${tag}ブランド` }]);

  const nAreas = Math.max(1, Math.round(nStores / 10));
  const areas = Array.from({ length: nAreas }, (_, i) => ({ id: randomUUID(), tenant_id: tenantId, name: `${tag}エリア${pad(i + 1)}` }));
  push("areas", areas);

  const stores = Array.from({ length: nStores }, (_, i) => ({
    id: randomUUID(), tenant_id: tenantId, store_code: `TEST${tag}${pad(i + 1, 3)}`, name: `テスト${tag}店${pad(i + 1, 3)}`,
    brand_id: brandId, area_id: areas[i % nAreas].id, company_id: companyId, operation_type: "direct", status: "open", opened_on: from,
  }));
  push("stores", stores);
  push("shift_store_setting", stores.map((s) => ({ store_id: s.id, tenant_id: tenantId, use_shifts: true, use_timecard: true })));
  push("shift_need", stores.flatMap((s) => (["weekday", "holiday"].flatMap((dk) => (["lunch", "dinner"].map((sl) => ({ store_id: s.id, tenant_id: tenantId, dow_kind: dk, slot: sl, need_count: 2 })))))));
  push("shift_company_setting", [{ tenant_id: tenantId, part_rule_on: false }]);

  // 人：社員（E）＋アルバイト（P）。社員の一部を店長(LEA)・エリア(AREA)・本部(MAS)に。
  const people = [], eh = [], roles = [], asg = [];
  const mkPerson = (code, name2) => ({ id: randomUUID(), tenant_id: tenantId, employee_code: code, display_name: name2, employment_status: "active", joined_on: from });
  const empList = []; const empStore = new Map();
  for (let i = 0; i < nEmp; i++) {
    const p = mkPerson(`${tag}E${pad(i + 1, 4)}`, `テスト${tag}社員${pad(i + 1, 4)}`); people.push(p); empList.push(p);
    const store = stores[i % nStores]; empStore.set(p.id, store.id);
    eh.push({ tenant_id: tenantId, person_id: p.id, kind: "employee", start_on: from });
    asg.push({ tenant_id: tenantId, person_id: p.id, store_id: store.id, assignment_type: "primary", start_on: from });
    // 役職：各店に店長1人、各エリアにSV1人、本部3人
    if (i < nStores) roles.push({ tenant_id: tenantId, person_id: p.id, role: "LEA", scope: "store", scope_id: store.id, start_on: from });
    else if (i < nStores + nAreas) roles.push({ tenant_id: tenantId, person_id: p.id, role: "AREA", scope: "area", scope_id: areas[i - nStores].id, start_on: from });
    else if (i < nStores + nAreas + 3) roles.push({ tenant_id: tenantId, person_id: p.id, role: "MAS", scope: "all", scope_id: null, start_on: from });
    else roles.push({ tenant_id: tenantId, person_id: p.id, role: "MEM", scope: "store", scope_id: store.id, start_on: from });
  }
  const partList = []; const partStore = new Map();
  for (let i = 0; i < nPart; i++) {
    const p = mkPerson(`${tag}P${pad(i + 1, 4)}`, `テスト${tag}太郎${pad(i + 1, 4)}`); people.push(p); partList.push(p);
    const store = stores[i % nStores];
    eh.push({ tenant_id: tenantId, person_id: p.id, kind: "part_time", start_on: from });
    asg.push({ tenant_id: tenantId, person_id: p.id, store_id: store.id, assignment_type: "primary", start_on: from });
    roles.push({ tenant_id: tenantId, person_id: p.id, role: "PART", scope: "store", scope_id: store.id, start_on: from });
    partStore.set(p.id, store.id);
  }
  push("people", people); push("employment_history", eh); push("role_grants", roles); push("assignments", asg);

  // 店ごと・半月の期間（公開済み）
  const days = datesBetween(from, to);
  const months = monthsBetween(from, to);
  const halfStarts = [...new Set(days.map(halfStart))];
  const periods = []; const periodId = new Map(); // `${store}|${start}` -> id
  for (const s of stores) for (const hs of halfStarts) { const id = randomUUID(); periodId.set(`${s.id}|${hs}`, id); periods.push({ id, tenant_id: tenantId, store_id: s.id, start_on: hs, end_on: halfEnd(hs), submit_deadline: hs, status: "published", published_at: hs + "T00:00:00Z" }); }
  push("shift_periods", periods);

  // 売上・予算・目標・labor_plan
  const sales = [], plan = [], budget = [], target = [];
  for (const s of stores) {
    for (const d of days) { const net = 200000 + Math.round(r() * 300000); sales.push({ tenant_id: tenantId, company_id: companyId, store_id: s.id, business_date: d, net_sales: net, guests: 80 + Math.round(r() * 120), avg_spend: 2500 }); plan.push({ tenant_id: tenantId, store_id: s.id, business_date: d, input_method: "manual", lines: [], total_hours: 40, labor_cost: 50000 }); }
    for (const m of months) { budget.push({ tenant_id: tenantId, store_id: s.id, month: m, sales_budget: 8000000, operating_profit_budget: 1200000 }); target.push({ tenant_id: tenantId, store_id: s.id, month: m, target_sales: 8500000 }); }
  }
  push("store_daily_sales", sales); push("labor_plan", plan); push("store_budget", budget); push("store_target", target);

  // 日報（社員×営業日）
  const reports = [];
  for (const p of empList) for (const d of days) reports.push({ tenant_id: tenantId, person_id: p.id, store_id: empStore.get(p.id), report_date: d, status: "submitted", quality: 3 + Math.round(r() * 2), on_time: true, first_submitted_at: d + "T13:00:00Z" });
  push("daily_reports", reports);

  // シフト（希望・確定・提出・打刻）：アルバイトは平均で4割の日に出勤
  const reqs = [], shifts = [], subs = [], punches = [], tdays = [];
  const subSeen = new Set();
  for (const p of partList) {
    const ps = partStore.get(p.id);
    for (const d of days) {
      if (r() > 0.4) continue;
      const pid = periodId.get(`${ps}|${halfStart(d)}`);
      const start = 600 + (r() < 0.5 ? 0 : 180), end = start + 360 + Math.round(r() * 120);
      reqs.push({ tenant_id: tenantId, period_id: pid, store_id: ps, person_id: p.id, business_date: d, start_min: start, end_min: end });
      shifts.push({ tenant_id: tenantId, store_id: ps, business_date: d, person_id: p.id, name: p.display_name, segments: [{ start, end }], work: "store", kind: "part", period_id: pid });
      punches.push({ tenant_id: tenantId, store_id: ps, person_id: p.id, business_date: d, kind: "in", punched_at: `${d}T${pad(Math.floor(start / 60))}:00:00+09`, source: "device" });
      punches.push({ tenant_id: tenantId, store_id: ps, person_id: p.id, business_date: d, kind: "out", punched_at: `${d}T${pad(Math.floor(end / 60) % 24)}:00:00+09`, source: "device" });
      tdays.push({ tenant_id: tenantId, store_id: ps, person_id: p.id, business_date: d, work_min: end - start });
      const sk = `${pid}|${p.id}`; if (!subSeen.has(sk)) { subSeen.add(sk); subs.push({ period_id: pid, person_id: p.id, store_id: ps, tenant_id: tenantId, status: "submitted", submitted_at: d + "T00:00:00Z" }); }
    }
  }
  push("shift_requests", reqs); push("shifts", shifts); push("shift_submissions", subs); push("timecard_punches", punches); push("timecard_days", tdays);

  // タスク・お知らせ（少量）
  const tasks = []; for (const s of stores) for (let k = 0; k < 3; k++) tasks.push({ tenant_id: tenantId, kind: "store", title: `テストタスク${pad(k + 1)}`, status: k === 0 ? "done" : "todo", store_id: s.id, due_on: to, completed_at: k === 0 ? to + "T00:00:00Z" : null, completed_on_time: k === 0 ? true : null });
  push("tasks", tasks);
  push("notices", Array.from({ length: 3 }, (_, k) => ({ tenant_id: tenantId, title: `テストお知らせ${pad(k + 1)}`, body: "本文（架空）", status: "published", published_at: from + "T00:00:00Z" })));

  return { tenantId, host, slug, batches: out };
}

export const PRESETS = {
  L: { tag: "L", slug: "test-l", name: "テスト会社L", host: "testl.localhost", stores: 60, employees: 200, parts: 2200 },
  B: { tag: "B", slug: "test-b", name: "テスト会社B", host: "testb.localhost", stores: 3, employees: 5, parts: 20, hiddenFeatures: ["shifts"] },
};
