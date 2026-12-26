// dores-dev（開発用）に、タイムカードの画面を全部見るための架空データを入れる／消す。本番には入れない。
//  使い方は scripts/dev/timecard-devdata.sh（up / down / status / password / pin / kiosk）。
//  安全：.env.loadtest.local の dev ref と URL・接続文字列が一致するときだけ動く（scripts/loadtest/_env.mjs）。
//  データはすべて架空（会社「テスト会社TC」・店「テスト店A/B」・人「テスト太郎」など）。パスワード・暗証番号・端末の鍵はログに出さない。
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { loadEnv, fail } from "../loadtest/_env.mjs";

const SLUG = "test-tc";
const HOSTS = ["testtc.localhost:3000", "testtc.localhost"];
// ログインできる4人（メールは架空）
const ACCOUNTS = {
  hq: { email: "dores-dev-tc-hq@example.com", label: "本部" },
  lea: { email: "dores-dev-tc-lea@example.com", label: "テスト店Aの店長" },
  parta: { email: "dores-dev-tc-parta@example.com", label: "テスト店Aのアルバイト（テスト太郎）" },
  partb: { email: "dores-dev-tc-partb@example.com", label: "テスト店Bのアルバイト（テストたろう・テスト店Aにヘルプ）" },
};

const { sb, ref } = loadEnv();
const env = {};
for (const l of readFileSync(".env.loadtest.local", "utf8").split("\n")) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
if (!env.LOADTEST_DB_URL) fail(".env.loadtest.local に LOADTEST_DB_URL（dev の接続文字列）が必要です。");
if (!env.LOADTEST_DB_URL.includes(ref)) fail(`安全のため中止：接続文字列に dev の ref(${ref}) が含まれていません。本番には流しません。`);
const mm = env.LOADTEST_DB_URL.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^/@]+)\/([^?]+)/);
if (!mm) fail("LOADTEST_DB_URL の形が読めません（postgresql://user:pass@host:port/db）。");
const [, dbUser, urlPw, hostport, database] = mm; const [dbHost, dbPort] = hostport.split(":");
const db = new pg.Client({ host: dbHost, port: +dbPort || 5432, user: dbUser, password: env.LOADTEST_DB_PASSWORD || decodeURIComponent(urlPw), database, ssl: { rejectUnauthorized: false } });
await db.connect();
const q = (s, p = []) => db.query(s, p);
const one = async (s, p = []) => (await q(s, p)).rows[0];
const as = async (authUid) => q(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: authUid, role: "authenticated", aal: "aal1" })]);

// ---------- 日付（営業日は朝5時くぎり・JST） ----------
const jstNow = new Date(Date.now() + 9 * 3600e3);
const nowMinJ = jstNow.getUTCHours() * 60 + jstNow.getUTCMinutes();
const todayBD = (() => { const d = new Date(jstNow); if (d.getUTCHours() < 5) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
const nowMin = jstNow.getUTCHours() < 5 ? nowMinJ + 1440 : nowMinJ; // 営業日0時からの分
const D = (n) => { const d = new Date(todayBD + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const at = (date, min) => new Date(Date.parse(`${date}T00:00:00+09:00`) + min * 60000).toISOString();
const halfStart = (ymd) => ymd.slice(0, 8) + (Number(ymd.slice(8)) <= 15 ? "01" : "16");
const halfEnd = (hs) => hs.endsWith("01") ? hs.slice(0, 8) + "15" : new Date(Date.UTC(+hs.slice(0, 4), +hs.slice(5, 7), 0)).toISOString().slice(0, 10);
const H = (h, m = 0) => h * 60 + m;

async function tenantRow() { return one(`select id from tenants where slug=$1`, [SLUG]); }
async function findAuthUser(email) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`ログインの一覧を読めません：${error.message}`);
    const u = data.users.find((x) => x.email === email); if (u) return u;
    if (data.users.length < 200) return null;
  }
  return null;
}

// ================= up =================
async function up() {
  if (await tenantRow()) fail(`もう入っています（${SLUG}）。入れ直すときは先に down してください。`);
  console.log(`dev(${ref}) にタイムカードの見本データを入れます（営業日 ${todayBD} まで2週間）…`);

  // 1) ログイン（パスワードは乱数。代表があとで password で自分のものに変える）
  const auth = {};
  for (const [k, a] of Object.entries(ACCOUNTS)) {
    let u = await findAuthUser(a.email);
    if (!u) {
      const { data, error } = await sb.auth.admin.createUser({ email: a.email, password: randomBytes(24).toString("base64url"), email_confirm: true });
      if (error) fail(`ログインを作れません（${a.label}）：${error.message}`);
      u = data.user;
    }
    auth[k] = u.id;
  }

  await q("begin");
  try {
    // 2) 会社・URL・機能（この会社だけ「使える」。features.stage は変えない）
    const ten = randomUUID();
    await q(`insert into tenants(id,slug,display_name,status) values ($1,$2,'テスト会社TC','active')`, [ten, SLUG]);
    for (const h of HOSTS) await q(`insert into tenant_hostnames(hostname,kind,tenant_id) values ($1,'tenant',$2) on conflict (hostname) do nothing`, [h, ten]);
    await q(`insert into tenant_features(tenant_id,feature_key,state) select $1, key, 'available' from features
             on conflict (tenant_id,feature_key) do update set state='available'`, [ten]);
    const comp = (await one(`insert into companies(tenant_id,name,company_type) values ($1,'テスト会社TC（本体）','own') returning id`, [ten])).id;
    const brand = (await one(`insert into brands(tenant_id,name) values ($1,'テストブランド') returning id`, [ten])).id;
    const area = (await one(`insert into areas(tenant_id,name) values ($1,'テストエリア') returning id`, [ten])).id;
    const mkStore = async (code, name) => (await one(`insert into stores(tenant_id,store_code,name,brand_id,company_id,area_id,operation_type,status,opened_on) values ($1,$2,$3,$4,$5,$6,'direct','open',$7) returning id`, [ten, code, name, brand, comp, area, D(-90)])).id;
    const stA = await mkStore("TESTTC01", "テスト店A");
    const stB = await mkStore("TESTTC02", "テスト店B");
    await q(`insert into shift_store_setting(store_id,tenant_id,use_shifts,use_timecard) values ($1,$3,true,true),($2,$3,true,true)
             on conflict (store_id) do update set use_shifts=true, use_timecard=true`, [stA, stB, ten]);

    // 3) 人
    const person = async (code, name, kind, roleName, scope, scopeId, store, authUid) => {
      const p = (await one(`insert into people(tenant_id,employee_code,display_name,employment_status,joined_on,auth_user_id) values ($1,$2,$3,'active',$4,$5) returning id`, [ten, code, name, D(-90), authUid ?? null])).id;
      await q(`insert into employment_history(tenant_id,person_id,kind,start_on) values ($1,$2,$3,$4)`, [ten, p, kind, D(-90)]);
      await q(`insert into role_grants(tenant_id,person_id,role,scope,scope_id,start_on) values ($1,$2,$3,$4,$5,$6)`, [ten, p, roleName, scope, scopeId, D(-90)]);
      if (store) await q(`insert into assignments(tenant_id,person_id,store_id,assignment_type,start_on) values ($1,$2,$3,'primary',$4)`, [ten, p, store, D(-90)]);
      return p;
    };
    const HQ = await person("TCE001", "テスト本部", "employee", "MAS", "all", null, null, auth.hq);
    const LEA = await person("TCE002", "テスト店長", "employee", "LEA", "store", stA, stA, auth.lea);
    const TARO = await person("YATC001", "テスト太郎", "part_time", "PART", "store", stA, stA, auth.parta);
    const HANA = await person("YATC002", "テスト花子", "part_time", "PART", "store", stA, stA);
    const SHIRO = await person("YATC003", "テスト四郎", "part_time", "PART", "store", stA, stA);
    const GORO = await person("YATC004", "テスト五郎", "part_time", "PART", "store", stA, stA);
    const HELP = await person("YATC101", "テストたろう", "part_time", "PART", "store", stB, stB, auth.partb);
    void HQ; void LEA;

    // 4) 半月の期間（公開ずみ）：先月の終わり〜2週間先
    const period = new Map();
    for (const s of [stA, stB]) {
      const seen = new Set();
      for (let n = -45; n <= 14; n++) {
        const hs = halfStart(D(n)); if (seen.has(hs)) continue; seen.add(hs);
        const id = (await one(`insert into shift_periods(tenant_id,store_id,start_on,end_on,submit_deadline,status) values ($1,$2,$3,$4,$3,'published')
                               on conflict (store_id,start_on) do update set status='published' returning id`, [ten, s, hs, halfEnd(hs)])).id;
        period.set(`${s}|${hs}`, id);
      }
    }
    const names = { [TARO]: "テスト太郎", [HANA]: "テスト花子", [SHIRO]: "テスト四郎", [GORO]: "テスト五郎", [HELP]: "テストたろう" };
    const shift = (store, date, p, segs) => q(`insert into shifts(tenant_id,store_id,business_date,person_id,name,segments,work,kind,period_id) values ($1,$2,$3,$4,$5,$6::jsonb,'store','part',$7)`,
      [ten, store, date, p, names[p], JSON.stringify(segs.map(([s, e]) => ({ start: s, end: e }))), period.get(`${store}|${halfStart(date)}`)]);

    // 5) 打刻：データ用の端末（あとで取り消す＝この鍵では打刻できない）
    const dev = (await one(`insert into timecard_devices(tenant_id,store_id,label,token_hash) values ($1,$2,'データ用（使えません）',$3) returning id`,
      [ten, stA, createHash("sha256").update(randomBytes(32)).digest("hex")])).id;
    const homeOf = (p, store) => (p === HELP && store === stA ? stB : null);
    const punch = (store, p, kind, date, min, offline = false) =>
      q(`select tc_insert_punch($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9::timestamptz,$10)`,
        [ten, store, p, kind, at(date, min), dev, offline, offline ? randomUUID() : null, offline ? at(date, min) : null, homeOf(p, store)]);
    // ふつうの1日（出勤は少し早め・6時間以上は休憩30分・退勤は少しあと）
    const normal = async (store, p, date, s, e, o = {}) => {
      await punch(store, p, "in", date, s - (o.early ?? 3), o.offline);
      if (e - s >= 360) { const mid = s + Math.floor((e - s) / 2 / 30) * 30; await punch(store, p, "break_in", date, mid, o.offline); await punch(store, p, "break_out", date, mid + (o.breakMin ?? 30), o.offline); }
      if (!o.noOut) await punch(store, p, "out", date, e + (o.late ?? 2), o.offline);
    };

    // 5-1) 2週間（今日をのぞく）
    for (let n = -13; n <= -1; n++) {
      const d = D(n);
      // 太郎：毎日 18:00〜23:00（休み 2日）
      if (n !== -12 && n !== -5) {
        await shift(stA, d, TARO, [[H(18), H(23)]]);
        if (n === -2) await normal(stA, TARO, d, H(18), H(23), { noOut: true });        // 直してください（確認待ち）
        else if (n === -8) await normal(stA, TARO, d, H(18), H(23), { noOut: true });   // 直してください（OK ずみ）
        else await normal(stA, TARO, d, H(18), H(23));
      }
      // 花子：偶数日 17:00〜22:00
      if (n % 2 === 0) {
        await shift(stA, d, HANA, [[H(17), H(22)]]);
        if (n === -2) await normal(stA, HANA, d, H(17), H(22), { offline: true });      // オフラインの打刻
        else if (n === -10) await normal(stA, HANA, d, H(17), H(22), { noOut: true });  // 店長がワンタッチ退勤
        else await normal(stA, HANA, d, H(17), H(22));
      }
      if (n === -1) { await shift(stA, d, HANA, [[H(17), H(22)]]); await normal(stA, HANA, d, H(17), H(22), { noOut: true }); } // 昨日：退勤の押し忘れ
      // 四郎：3日ごと 16:00〜24:00
      if (n % 3 === 0) {
        if (n === -3) { await shift(stA, d, SHIRO, [[H(17, 30), H(23)]]); await punch(stA, SHIRO, "in", d, H(18, 25)); await punch(stA, SHIRO, "out", d, H(23, 5)); } // シフトずれ（55分おそい）
        else if (n === -9) { await shift(stA, d, SHIRO, [[H(16), H(24)]]); await punch(stA, SHIRO, "in", d, H(16)); } // 店長が直す（打ち忘れ）
        else { await shift(stA, d, SHIRO, [[H(16), H(24)]]); await normal(stA, SHIRO, d, H(16), H(24)); }
      }
      // 五郎：奇数日 11:00〜15:00
      if (n % 2 !== 0) {
        await shift(stA, d, GORO, [[H(11), H(15)]]);
        if (n === -5) { await punch(stA, GORO, "in", d, H(11)); await punch(stA, GORO, "break_in", d, H(12)); await punch(stA, GORO, "break_out", d, H(14, 10)); await punch(stA, GORO, "out", d, H(16)); } // 休憩が長い
        else await normal(stA, GORO, d, H(11), H(15));
      }
      if (n === -4) { await normal(stA, GORO, d, H(12), H(16)); } // シフトのない日の打刻
      // たろう（店Bの人）：店Bで偶数日 11:00〜17:00、店Aへヘルプ
      if (n % 2 === 0) { await shift(stB, d, HELP, [[H(11), H(17)]]); await normal(stB, HELP, d, H(11), H(17)); }
      if (n === -6 || n === -1) { await shift(stA, d, HELP, [[H(18), H(22)]]); await normal(stA, HELP, d, H(18), H(22), n === -6 ? { breakMin: 0 } : {}); }
      if (n === -7) { await normal(stA, HELP, d, H(18), H(21)); } // ヘルプ・シフトなし
    }
    // -6 のたろう：休憩をまちがえた（あとで見送り）→ 4時間なので休憩なし。ここで15分の休憩を足しておく
    await punch(stA, HELP, "break_in", D(-6), H(20)); await punch(stA, HELP, "break_out", D(-6), H(20, 45));

    // 5-2) 今日（今の時刻に合わせる。まだ来ていない時刻・朝5時より前の打刻は入れない）
    const m = Math.floor(nowMin / 30) * 30;
    const t0 = D(0);
    const past = (min) => min >= H(5) && min < nowMin;
    const segOk = (s, e) => [Math.max(s, H(5)), Math.max(e, H(5) + 60)];
    const pp = async (p, kind, min) => { if (past(min)) await punch(stA, p, kind, t0, min); };
    await shift(stA, t0, TARO, [segOk(m - 120, m + 180)]); await pp(TARO, "in", m - 123);                                   // 勤務中
    await shift(stA, t0, SHIRO, [segOk(m - 180, m + 120)]); await pp(SHIRO, "in", m - 182); await pp(SHIRO, "break_in", m - 10); // 休憩中
    if (m - 360 >= H(5)) { await shift(stA, t0, GORO, [[m - 360, m - 60]]); await pp(GORO, "in", m - 362); }               // 今日：退勤の押し忘れ
    await shift(stA, t0, HELP, [segOk(m + 60, m + 300)]);                                                                 // ヘルプ（まだ）
    await shift(stA, t0, HANA, [segOk(m + 30, m + 330)]);                                                                 // まだ
    // 先月の終わり3日（締めた月）
    for (let k = 1; k <= 3; k++) {
      const d = new Date(todayBD.slice(0, 8) + "01T00:00:00Z"); d.setUTCDate(d.getUTCDate() - k); const ds = d.toISOString().slice(0, 10);
      const hs = halfStart(ds);
      if (!period.has(`${stA}|${hs}`)) period.set(`${stA}|${hs}`, (await one(`insert into shift_periods(tenant_id,store_id,start_on,end_on,submit_deadline,status) values ($1,$2,$3,$4,$3,'published') on conflict (store_id,start_on) do update set status='published' returning id`, [ten, stA, hs, halfEnd(hs)])).id);
      await shift(stA, ds, TARO, [[H(18), H(23)]]); await normal(stA, TARO, ds, H(18), H(23), k === 2 ? { noOut: true } : {});
    }
    await q(`update timecard_devices set revoked_at=now() where id=$1`, [dev]);

    // 6) オフラインの確認待ち（順番がおかしい）
    await q(`insert into timecard_offline_pending(tenant_id,store_id,person_id,kind,device_at,device_id,client_id,reason) values ($1,$2,$3,'in',$4,$5,$6,'打刻の順番がおかしい（退勤のあとに出勤 など）')`,
      [ten, stA, HANA, at(D(-2), H(22, 10)), dev, randomUUID()]);

    // 7) 直してください（本人として）→ 店長が決める
    await as(auth.parta);
    await one(`select timecard_request_fix($1,$2::date,'out_missed',null,$3::timestamptz,null,'片付けのあと、そのまま帰ってしまいました')`, [stA, D(-2), at(D(-2), H(23, 5))]);
    const okReq = (await one(`select timecard_request_fix($1,$2::date,'out_missed',null,$3::timestamptz,null,'押し忘れました') id`, [stA, D(-8), at(D(-8), H(23, 10))])).id;
    await as(auth.partb);
    const ngReq = (await one(`select timecard_request_fix($1,$2::date,'break_wrong',null,null,15,'休憩は15分でした') id`, [stA, D(-6)])).id;
    await as(auth.lea);
    await one(`select timecard_decide_fix($1,'ok',null,null,null,null)`, [okReq]);
    await one(`select timecard_decide_fix($1,'reject',null,null,null,'45分の休憩で合っています')`, [ngReq]);
    // 8) 店長が直した記録
    await one(`select timecard_fix_day($1,$2::date,$3,$4::timestamptz,$5::timestamptz,30,'打ち忘れ')`, [SHIRO, D(-9), stA, at(D(-9), H(16)), at(D(-9), H(24))]);
    await one(`select timecard_fix_out($1,$2,$3::date,$4::timestamptz)`, [stA, HANA, D(-10), at(D(-10), H(22))]);
    // 9) 先月を締める
    const lastMonth = new Date(todayBD.slice(0, 8) + "01T00:00:00Z"); lastMonth.setUTCDate(0);
    await one(`select timecard_close_month($1,$2::date,true)`, [stA, lastMonth.toISOString().slice(0, 10)]);
    await q(`select set_config('request.jwt.claims', '', false)`);
    // 10) 押し忘れのお知らせ（今が閉店45分後のあとなら作られる）
    await q(`select timecard_missed_out_scan(now())`);
    await q("commit");
  } catch (e) {
    await q("rollback");
    fail(`入れられませんでした（何も入っていません）：${e.message}`);
  }
  await status();
  console.log(`\n次に、代表がパスワード（4人）と暗証番号（アルバイト2人）を決めてください：scripts/dev/timecard-devdata.sh password hq など`);
}

// ================= down =================
async function down() {
  const t = await tenantRow();
  if (t) {
    const ppl = (await q(`select id from people where tenant_id=$1`, [t.id])).rows.map((r) => r.id);
    const sts = (await q(`select id from stores where tenant_id=$1`, [t.id])).rows.map((r) => r.id);
    const cols = (await q(`select table_name, column_name from information_schema.columns c
      where table_schema='public' and column_name in ('tenant_id','person_id','store_id')
        and exists (select 1 from information_schema.tables x where x.table_schema='public' and x.table_name=c.table_name and x.table_type='BASE TABLE')`)).rows;
    const byTable = new Map(); for (const r of cols) (byTable.get(r.table_name) ?? byTable.set(r.table_name, new Set()).get(r.table_name)).add(r.column_name);
    // FK の順を気にしないよう、消えるまで何回か回す
    let total = 0;
    for (let pass = 0; pass < 8; pass++) {
      let errs = 0;
      for (const [tbl, cs] of byTable) {
        if (tbl === "tenants") continue;
        const conds = [], params = [];
        if (cs.has("tenant_id")) { params.push(t.id); conds.push(`tenant_id = $${params.length}::uuid`); }
        if (cs.has("person_id") && ppl.length) { params.push(ppl); conds.push(`person_id = any($${params.length}::uuid[])`); }
        if (cs.has("store_id") && sts.length) { params.push(sts); conds.push(`store_id = any($${params.length}::uuid[])`); }
        if (!conds.length) continue;
        try { const r = await q(`delete from ${tbl} where ${conds.join(" or ")}`, params); total += r.rowCount; } catch { errs++; }
      }
      try { await q(`delete from tenants where id=$1`, [t.id]); break; } catch { if (errs === 0 && pass > 5) break; }
    }
    if (await tenantRow()) fail("消しきれませんでした。もう一度 down を流してください。");
    console.log(`dev(${ref}) から ${SLUG} のデータを消しました（${total}行）。`);
  } else console.log(`${SLUG} のデータはありません。`);
  for (const h of HOSTS) await q(`delete from tenant_hostnames where hostname=$1 and tenant_id is null`, [h]).catch(() => {});
  for (const a of Object.values(ACCOUNTS)) {
    const u = await findAuthUser(a.email);
    if (u) { const { error } = await sb.auth.admin.deleteUser(u.id); console.log(error ? `⚠ ログインを消せません（${a.label}）：${error.message}` : `ログインを消しました：${a.label}`); }
  }
}

// ================= status =================
async function status() {
  const t = await tenantRow();
  if (!t) { console.log(`${SLUG} のデータはありません（up で入れられます）。`); return; }
  const c = await one(`select
    (select count(*) from stores where tenant_id=$1) stores, (select count(*) from people where tenant_id=$1) people,
    (select count(*) from shifts where tenant_id=$1) shifts, (select count(*) from timecard_punches where tenant_id=$1) punches,
    (select count(*) from timecard_fix_requests where tenant_id=$1) requests, (select count(*) from timecard_fix_log where tenant_id=$1) fixes,
    (select count(*) from timecard_pins where tenant_id=$1) pins, (select count(*) from timecard_devices where tenant_id=$1 and revoked_at is null) devices`, [t.id]);
  console.log(`■ ${SLUG}：店 ${c.stores}・人 ${c.people}・シフト ${c.shifts}・打刻 ${c.punches}・直してください ${c.requests}・直した記録 ${c.fixes}・暗証番号 ${c.pins}人・使える端末 ${c.devices}台`);
  console.log(`  画面：npm run dev のあと http://testtc.localhost:3000`);
}

// ================= password / pin / kiosk（代表がターミナルで） =================
async function password(who) {
  const a = ACCOUNTS[who]; if (!a) fail(`だれのパスワードですか：${Object.keys(ACCOUNTS).join(" / ")}`);
  const pw = process.env.TC_SECRET ?? ""; if (pw.length < 8) fail("パスワードは8文字以上にしてください。");
  const u = await findAuthUser(a.email); if (!u) fail("ログインがありません。先に up してください。");
  const { error } = await sb.auth.admin.updateUserById(u.id, { password: pw });
  if (error) fail(`変えられません：${error.message}`);
  console.log(`✅ ${a.label} のパスワードを決めました。メール：${a.email}`);
}
async function pin(who) {
  const a = ACCOUNTS[who]; if (!a || !who.startsWith("part")) fail("暗証番号は parta / partb のどちらかです。");
  const p = process.env.TC_SECRET ?? ""; if (!/^[0-9]{4}$/.test(p)) fail("暗証番号は数字4けたです。");
  const u = await findAuthUser(a.email); if (!u) fail("ログインがありません。先に up してください。");
  const pr = await one(`select id, tenant_id from people where auth_user_id=$1`, [u.id]); if (!pr) fail("人がいません。先に up してください。");
  await q(`insert into timecard_pins(person_id,tenant_id,pin_hash,must_change,fail_count,locked_until,updated_at) values ($1,$2,$3,true,0,null,now())
           on conflict (person_id) do update set pin_hash=excluded.pin_hash, must_change=true, fail_count=0, locked_until=null, updated_at=now()`,
    [pr.id, pr.tenant_id, createHash("sha256").update(`${p}:${pr.id}`).digest("hex")]);
  console.log(`✅ ${a.label} に仮の暗証番号を出しました（本人はマイページで変えられます）。`);
}
async function kiosk() {
  const t = await tenantRow(); if (!t) fail("先に up してください。");
  const st = await one(`select id from stores where tenant_id=$1 and name='テスト店A'`, [t.id]);
  const token = randomBytes(32).toString("hex");
  await q(`insert into timecard_devices(tenant_id,store_id,label,token_hash) values ($1,$2,'テスト用iPad',$3)`, [t.id, st.id, createHash("sha256").update(token).digest("hex")]);
  console.log("テスト店A の端末の鍵（この画面にだけ出ます。打刻画面の「端末の鍵」に貼り付けてください）：");
  console.log(token);
}

const cmd = process.argv[2];
try {
  if (cmd === "up") await up();
  else if (cmd === "down") await down();
  else if (cmd === "status") await status();
  else if (cmd === "password") await password(process.argv[3]);
  else if (cmd === "pin") await pin(process.argv[3]);
  else if (cmd === "kiosk") await kiosk();
  else console.log("使い方：scripts/dev/timecard-devdata.sh up | down | status | password <hq|lea|parta|partb> | pin <parta|partb> | kiosk");
} finally { await db.end(); }
