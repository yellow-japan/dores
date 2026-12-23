"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import StoreBg from "@/components/store/StoreBg";
import RetirePartButton from "@/components/store/RetirePartButton";
import TransferPartButton from "@/components/store/TransferPartButton";
import TransferCancelBadge from "@/components/store/TransferCancelBadge";
import type {
  Forecast, TodayData, WeekData, MonthSummary, PlQuick, StaffMember, PeopleSummary, MeetingRow, IncomingTransfer,
} from "@/lib/store-page";
import type { YLeagueResult } from "@/lib/y-league";

type StaffListT = { active: StaffMember[]; left: StaffMember[]; incoming?: IncomingTransfer[] };
type Show = Record<string, boolean>;
type Data = {
  forecast?: Forecast | null;
  monthForecast?: Forecast | null;
  today?: TodayData | null;
  week?: WeekData | null;
  monthSummary?: MonthSummary | null;
  monthPl?: PlQuick | null;
  yleague?: YLeagueResult | null;
  staff?: StaffListT | null;
  people?: PeopleSummary | null;
  meetings?: { rows: MeetingRow[]; prevTasks: { title: string; status: string; due: string | null }[] } | null;
  albyteDecisions?: { note_id: string; type_name: string; held_at: string; decisions: string | null }[];
  turnover?: { series: TurnoverRow[]; reasons: { reason: string; cnt: number }[] } | null;
  sph?: Sph | null;
};
type Sph = { visible?: boolean; days?: number; days_actual?: number; sph_target?: number | null; sph_recent?: number | null; sph_actual?: number | null };
type TurnoverRow = { month: string; kind: string; denom: number; leavers: number; early: number; avg_tenure: number | null; rate: number | null };

// ---- 表示ヘルパー ----
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString("ja-JP"));
const pct = (r: number | null | undefined, d = 0) => (r == null ? "—" : (r * 100).toFixed(d) + "%");
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const monthLabel = (ms: string) => `${Number(ms.slice(0, 4))}年${Number(ms.slice(5, 7))}月`;
function shiftMonth(ms: string, n: number): string {
  const [y, m] = ms.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
function SphStat({ label, value, tone }: { label: string; value?: number | null; tone?: boolean }) {
  return (
    <div className={`rounded-xl border px-2 py-1.5 text-center ${tone ? "border-emerald-300/40 bg-emerald-500/10" : "border-white/15 bg-black/25"}`}>
      <p className="text-[11px] text-white/75">{label}</p>
      <p className={`text-base font-black ${tone ? "text-emerald-100" : "text-amber-100"}`}>{value == null ? "—" : yen(value)}</p>
    </div>
  );
}

function Card({ title, icon, children, note }: { title: string; icon?: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-white">
        {icon && <span aria-hidden>{icon}</span>}{title}
      </h2>
      {children}
      {note && <p className="mt-2 text-xs text-white/45">{note}</p>}
    </section>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "good" | "warn" | "plain" }) {
  const c = tone === "good" ? "text-emerald-300" : tone === "warn" ? "text-amber-300" : "text-white";
  return (
    <div className="rounded-2xl border border-white/10 bg-white/10 p-3">
      <div className="text-xs text-white/55">{label}</div>
      <div className={`text-xl font-bold ${c}`}>{value}</div>
      {sub != null && <div className="mt-0.5 text-xs text-white/50">{sub}</div>}
    </div>
  );
}
const Empty = ({ what }: { what?: string }) => <p className="text-sm text-white/45">{what ?? "まだデータがありません"}</p>;

const RESIGN_REASON: Record<string, string> = {
  jiko: "自己都合", gakugyo: "学業・就職", tenkyo: "転居", renraku: "連絡が取れない", sonota: "その他", unknown: "不明",
};
function ymLabel(m: string) { const [y, mo] = m.slice(0, 7).split("-"); return `${Number(mo)}月`; }

// 退職率カード（社員/アルバイト切替・12か月の推移・理由内訳）。名前は出さない。
function StoreTurnoverCard({ turnover }: { turnover: { series: TurnoverRow[]; reasons: { reason: string; cnt: number }[] } }) {
  const [kind, setKind] = useState<"employee" | "part_time">("employee");
  const rows = turnover.series.filter((r) => r.kind === kind).sort((a, b) => a.month.localeCompare(b.month));
  const maxRate = Math.max(1, ...rows.map((r) => r.rate ?? 0));
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const totalLeavers = rows.reduce((s, r) => s + (r.leavers ?? 0), 0);
  const avgTenure = (() => {
    const withT = rows.filter((r) => r.avg_tenure != null && r.leavers > 0);
    const sum = withT.reduce((s, r) => s + (r.avg_tenure! * r.leavers), 0);
    const n = withT.reduce((s, r) => s + r.leavers, 0);
    return n > 0 ? Math.round(sum / n) : null;
  })();
  const earlyTotal = rows.reduce((s, r) => s + (r.early ?? 0), 0);
  return (
    <Card title="退職率" icon="📉" note="その店の退職率（名前は出しません）。社員／アルバイトで切り替え。">
      <div className="mb-3 flex gap-1.5">
        <Chip on={kind === "employee"} onClick={() => setKind("employee")}>社員</Chip>
        <Chip on={kind === "part_time"} onClick={() => setKind("part_time")}>アルバイト</Chip>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="今月" value={last?.rate != null ? `${last.rate}%` : "—"} sub={last ? `${last.leavers}/${last.denom}人` : ""} />
        <Stat label="先月" value={prev?.rate != null ? `${prev.rate}%` : "—"} sub={prev ? `${prev.leavers}/${prev.denom}人` : ""} />
        <Stat label="早期退職（3か月以内・12か月）" value={`${earlyTotal}人`} />
        <Stat label="平均在籍（辞めた人）" value={avgTenure != null ? `${avgTenure}日` : "—"} />
      </div>
      <div className="mt-3 text-xs text-white/55">12か月の推移</div>
      <div className="mt-1 flex items-end gap-1" style={{ height: 70 }}>
        {rows.map((r) => (
          <div key={r.month} className="flex flex-1 flex-col items-center justify-end" title={`${ymLabel(r.month)} ${r.rate ?? 0}% (${r.leavers}/${r.denom})`}>
            <div className="w-full rounded-t bg-amber-400" style={{ height: `${Math.round(((r.rate ?? 0) / maxRate) * 56)}px`, minHeight: r.rate ? 2 : 0 }} />
            <span className="mt-0.5 text-[9px] text-white/40">{ymLabel(r.month).replace("月", "")}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 text-xs text-white/55">辞めた理由（12か月・{totalLeavers}人）</div>
      {turnover.reasons.length === 0 ? (
        <p className="mt-1 text-sm text-white/45">まだありません。</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm text-white/85">
          {turnover.reasons.sort((a, b) => b.cnt - a.cnt).map((r) => (
            <li key={r.reason} className="flex justify-between"><span>{RESIGN_REASON[r.reason] ?? r.reason}</span><b>{r.cnt}人</b></li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// 着地予想カード（今のペース）。過去の月は確定の実績。
function ForecastCard({ fc, label }: { fc: Forecast; label: string }) {
  const isForecast = !fc.isClosed; // 過ぎた月だけ「確定」。今月は残り0日でも着地予想。
  return (
    <div className="mb-4 rounded-2xl bg-amber-400 p-4 text-black">
      <div className="text-sm font-semibold">{label}の{isForecast ? "着地予想（今のペース）" : "実績（確定）"}</div>
      <div className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
        <div className="text-4xl font-extrabold">{yen(fc.forecast)}</div>
        <div className="pb-1 text-xs leading-5">
          予算比 <b>{pct(fc.budgetRate)}</b>
          {fc.target != null && <>／目標比 <b>{pct(fc.targetRate)}</b></>}
          {fc.prevYearSales != null && <>／前年比 <b>{pct(fc.prevYearRate)}</b></>}
        </div>
      </div>
      {fc.budget != null && (
        <div className="my-2 h-2 overflow-hidden rounded-full bg-black/15">
          <div className="h-full rounded-full bg-black/60" style={{ width: `${Math.min(100, (fc.budgetRate ?? 0) * 100)}%` }} />
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>{md(fc.throughDate)}まで実績 {yen(fc.actualToDate)}</span>
        {isForecast && fc.budgetForecast != null && <span>予算どおりなら {yen(fc.budgetForecast)}</span>}
        {isForecast && <span>残り{fc.remainingDays}日</span>}
        {isForecast && fc.neededDaily != null && fc.neededDaily > 0 && <span>必要日販 {yen(fc.neededDaily)}</span>}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-black/70">
        <span>客数 {fc.forecastGuests != null ? `${fc.forecastGuests}人` : "—"}{isForecast ? "（予想）" : ""}{fc.guestBudgetRate != null && <> ・予算比 <b>{pct(fc.guestBudgetRate)}</b></>}</span>
        {fc.forecastAov != null && <span>客単価 {yen(fc.forecastAov)}{fc.aovBudgetRate != null && <> ・予算比 <b>{pct(fc.aovBudgetRate)}</b></>}</span>}
      </div>
      {isForecast && fc.method !== "recent" && (
        <div className="mt-1 text-[11px] text-black/60">※一部の日は{fc.method === "prevyear" ? "前年同月" : "今月の平均"}で予想</div>
      )}
    </div>
  );
}

export default function StorePageView(props: {
  storeName: string; stores: { id: string; name: string; area_id?: string | null; status?: string }[];
  areas: { id: string; name: string }[]; isMas: boolean; primaryStoreId: string | null; selectedId: string;
  isStaffView: boolean; showOverviewLink?: boolean; tab: string; show: Show; canBudget: boolean; canTarget: boolean; canRetire?: boolean; today?: string; selectedMonth?: string; preview?: boolean; data: Data;
  shiftNav?: { shiftsFeature: boolean; timecardFeature: boolean; useShifts: boolean; useTimecard: boolean } | null;
}) {
  const { storeName, stores, areas, isMas, primaryStoreId, selectedId, isStaffView, showOverviewLink, show, canBudget, canTarget, data } = props;
  const router = useRouter();
  const [tab, setTab] = useState(props.tab);
  const selectedStore = stores.find((s) => s.id === selectedId);
  const [areaFilter, setAreaFilter] = useState<string>(selectedStore?.area_id ?? "all");

  // 部品が1つも出ないタブは出さない
  const TABS = [
    { k: "today", label: "今日", on: show.salesDaily || show.todayTasks || show.dailyReport },
    { k: "week", label: "今週", on: show.salesWeek || show.weekKpi },
    { k: "month", label: "今月", on: show.pl || show.yleague || show.budget || show.target || show.salesCalendar },
    { k: "people", label: "人材", on: show.staffList || show.peoplePower },
    { k: "meeting", label: "ミーティング", on: show.meeting },
  ].filter((t) => t.on !== false);
  // いま選んでいるタブが無くなっていたら、先頭の出せるタブにする
  const curTab = TABS.some((t) => t.k === tab) ? tab : (TABS[0]?.k ?? "today");

  const selClass = "rounded-lg border border-white/15 bg-black/30 px-2 py-1 text-white";
  const isPrimary = selectedId === primaryStoreId;
  // 本部：エリア（店がある分だけ）＋店舗のプルダウン。個人：担当店舗の表記。
  const areaIdsWithStores = new Set(stores.map((s) => s.area_id).filter(Boolean) as string[]);
  const areaOptions = areas.filter((a) => areaIdsWithStores.has(a.id));
  const storesInArea = areaFilter === "all" ? stores : stores.filter((s) => s.area_id === areaFilter);

  const header = (
    <div className="mb-4">
      {showOverviewLink && (
        <Link href="/store" className="mb-1 inline-block text-sm text-white/70 hover:text-white">← 全店一覧</Link>
      )}
      {isMas ? (
        <>
          <div className="text-sm text-white/55">店舗一覧</div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} className={selClass}>
              <option value="all">全エリア</option>
              {areaOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <select value={storesInArea.some((s) => s.id === selectedId) ? selectedId : ""}
              onChange={(e) => e.target.value && router.push(`/store?s=${e.target.value}`)} className={selClass}>
              {!storesInArea.some((s) => s.id === selectedId) && <option value="">店舗を選ぶ</option>}
              {storesInArea.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === "preparing" ? "（オープン前）" : ""}</option>)}
            </select>
            <Link href="/store/new" className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-sm font-bold text-white hover:bg-white/20">＋店舗を追加</Link>
          </div>
          <h1 className="mt-2 text-2xl font-bold text-white">{storeName}</h1>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm text-white/55">
            <span>{isPrimary ? "担当店舗" : "店舗"}</span>
            {stores.length > 1 && (
              <select value={selectedId} onChange={(e) => router.push(`/store?s=${e.target.value}`)} className={selClass}>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === primaryStoreId ? "（担当）" : ""}{s.status === "preparing" ? "（オープン前）" : ""}</option>)}
              </select>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-bold text-white">{storeName}</h1>
        </>
      )}
    </div>
  );

  const footerNote = (
    <p className="mt-4 px-1 text-xs leading-relaxed text-white/45">
      見られる範囲：アルバイト＝自店のシフトだけ／トップドリーマー・社員＝自店の KPI・人件費率・原価率・PL（社員以上はほかの店も）／店長・スーパーバイザー・本部。
    </p>
  );

  // ---- アルバイト画面 ----
  if (!isStaffView) {
    return (
      <div className="mx-auto max-w-md px-4 pb-28 pt-4">
        <StoreBg />
        {header}
        <Card title="お店の決まったこと" icon="📋" note="売上・KPI・PLは出ません（自店のシフトはシフト機能ができてから）。">
          {(data.albyteDecisions ?? []).length === 0 ? <Empty what="共有された決まったことはまだありません" /> : (
            <ul className="space-y-2">
              {data.albyteDecisions!.map((d) => (
                <li key={d.note_id} className="rounded-xl border border-white/10 bg-white/10 p-3">
                  <div className="text-xs text-white/50">{md(d.held_at.slice(0, 10))}・{d.type_name}</div>
                  <div className="text-sm text-white/90">{d.decisions || "—"}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {footerNote}
      </div>
    );
  }

  const fc = data.forecast;
  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4">
      <StoreBg />
      {header}

      {/* タブ */}
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.k} onClick={() => setTab(t.k)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
              curTab === t.k ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/80"
            }`}
          >{t.label}</button>
        ))}
      </div>

      {/* シフト・タイムカードの入口（店長以上だけ） */}
      {props.shiftNav && (props.shiftNav.shiftsFeature || props.shiftNav.timecardFeature) && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {props.shiftNav.shiftsFeature && (props.shiftNav.useShifts
            ? <Link href={`/shift/manage?s=${selectedId}`} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">シフト</Link>
            : <Link href={`/shift/settings?s=${selectedId}`} className="rounded-lg border border-amber-300/40 bg-amber-400/10 px-3 py-1.5 text-sm text-amber-100">シフト（まだオフ）</Link>)}
          {props.shiftNav.shiftsFeature && props.shiftNav.useShifts && <Link href={`/shift/build?s=${selectedId}`} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">シフト表</Link>}
          {props.shiftNav.timecardFeature && props.shiftNav.useTimecard && <Link href={`/timecard?s=${selectedId}`} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">タイムカード</Link>}
          <Link href={`/shift/settings?s=${selectedId}`} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">店の設定</Link>
        </div>
      )}

      {props.preview && (
        <div className="mb-3 rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
          準備中のプレビューです（数字が見える人にだけ表示）。正式に使えるようにするには、運営→開発と反映で「店舗ページ」を使えるにしてください。
        </div>
      )}

      {/* 人時売上シミュレーター（今日・今月タブに入口＋サマリー） */}
      {show.laborSim && ["today", "month"].includes(curTab) && (
        <div className="mb-3 rounded-2xl border border-amber-300/40 bg-amber-400/15 px-4 py-3">
          <Link href={`/labor?s=${selectedId}`} className="flex items-center justify-between hover:opacity-90">
            <span className="font-bold text-amber-100">🕒 人時売上（{monthLabel(props.selectedMonth ?? (props.today ? props.today.slice(0, 7) + "-01" : ""))}）</span>
            <span className="text-amber-200/70">シミュレーターを開く ›</span>
          </Link>
          {data.sph && data.sph.visible !== false && (data.sph.days ?? 0) > 0 ? (
            <div className="mt-2 grid grid-cols-3 gap-2">
              <SphStat label="予測（目標）" value={data.sph.sph_target} />
              <SphStat label="予測（直近4週平均）" value={data.sph.sph_recent} />
              <SphStat label={`実績（今日まで${data.sph.days_actual ? `・${data.sph.days_actual}日` : ""}）`} value={data.sph.sph_actual} tone />
            </div>
          ) : (
            <p className="mt-2 text-xs text-amber-100/80">この月はまだシフトが入っていません。シミュレーターでシフトを入れると、予測（目標／直近4週同曜日平均）と実績の人時売上が出ます。</p>
          )}
        </div>
      )}

      {/* 最上部：今月の着地予想（今日/今週で出す。今月タブは選んだ月のバナーを中で出す） */}
      {show.forecast && fc && ["today", "week"].includes(curTab) && <ForecastCard fc={fc} label="今月" />}

      <div className="space-y-4">
        {curTab === "today" && <TodayTab show={show} data={data} />}
        {curTab === "week" && <WeekTab show={show} data={data} />}
        {curTab === "month" && <MonthTab show={show} data={data} selectedId={selectedId} month={props.selectedMonth ?? (props.today ? props.today.slice(0, 7) + "-01" : "")} />}
        {curTab === "people" && <PeopleTab show={show} data={data} storeId={selectedId} canRetire={props.canRetire === true} today={props.today ?? ""} />}
        {curTab === "meeting" && <MeetingTab data={data} storeId={selectedId} canWrite={true} />}
      </div>

      {/* 入力への入口 */}
      {curTab === "month" && (canBudget || canTarget) && (() => {
        const mq = props.selectedMonth ? `&m=${props.selectedMonth.slice(0, 7)}` : "";
        return (
          <div className="mt-4 flex flex-wrap gap-2">
            {canBudget && show.budgetAdmin && <Link href={`/store/budget?s=${selectedId}${mq}`} className="rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm text-white">予算を入力（本部）</Link>}
            {canTarget && <Link href={`/store/target?s=${selectedId}${mq}`} className="rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm text-white">目標売上を入力（店長）</Link>}
            {(canBudget || canTarget) && <Link href={`/store/closed-days?s=${selectedId}`} className="rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm text-white">定休日</Link>}
            {show.pl && <Link href={`/store/pl?s=${selectedId}${mq}`} className="rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm text-white">PLを入力/貼り付け</Link>}
          </div>
        );
      })()}

      {footerNote}
    </div>
  );
}

// ================= 今日 =================
function TodayTab({ show, data }: { show: Show; data: Data }) {
  const t = data.today;
  return (
    <>
      {show.salesDaily && (
        <Card title="昨日の売上" icon="📊" note="ダイニーは翌日に反映されます。">
          {!t?.yData ? <Empty /> : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="売上（税抜）" value={yen(t.yData.net_sales)} sub={`${t.yesterday.slice(5).replace("-", "/")}`} />
              <Stat label="予算比" value={pct(t.yBudgetRate)} tone={(t.yBudgetRate ?? 0) >= 1 ? "good" : "warn"} />
              <Stat label="目標比" value={pct(t.yTargetRate)} tone="plain" />
              <Stat label="今日の予算" value={yen(t.todayBudget)} />
            </div>
          )}
        </Card>
      )}
      {show.dailyReport && (
        <Card title="昨日の日報" icon="📝">
          {!t?.report ? <Empty what="昨日の日報はまだありません" /> : (
            <div className="space-y-1 text-sm text-white/85">
              <div className="flex justify-between"><span>営業クオリティ</span><b>{t.report.quality ?? "—"}</b></div>
              <div className="flex justify-between"><span>提出</span><b>{t.report.submitted} 件</b></div>
            </div>
          )}
        </Card>
      )}
      {show.todayTasks && (
        <Card title="今日のタスク・予定" icon="✓">
          {!t?.tasks ? <Empty /> : (
            <div className="space-y-1 text-sm text-white/85">
              <div className="flex justify-between"><span>期限切れ</span><b className={t.tasks.overdue > 0 ? "text-amber-300" : ""}>{t.tasks.overdue} 件</b></div>
              <div className="flex justify-between"><span>今日まで</span><b>{t.tasks.dueToday} 件</b></div>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

// ================= 今週 =================
function WeekTab({ show, data }: { show: Show; data: Data }) {
  const w = data.week;
  const maxSales = w ? Math.max(1, ...w.days.map((d) => d.sales ?? 0)) : 1;
  const todayYmd = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  return (
    <>
      {show.salesWeek && (
        <Card title="曜日ごとの売上（今週）" icon="📊">
          {!w ? <Empty /> : (
            <>
              <div className="flex items-end gap-1.5" style={{ height: 120 }}>
                {w.days.map((d) => (
                  <div key={d.date} className="flex flex-1 flex-col items-center justify-end gap-1">
                    <div
                      className={`w-full rounded-md ${d.date === todayYmd ? "bg-amber-400" : "bg-white/25"}`}
                      style={{ height: `${Math.max(4, ((d.sales ?? 0) / maxSales) * 100)}%` }}
                    />
                    <span className="text-xs text-white/60">{DOW[d.dow]}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-sm">
                予算比 <b className="text-emerald-300">{pct(w.budgetRate)}</b>　前年比 <b className="text-emerald-300">{pct(w.lastYearRate)}</b>
              </div>
            </>
          )}
        </Card>
      )}
      {show.weekKpi && (
        <Card title="今週の数字" icon="◎">
          {!w ? <Empty /> : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="客数" value={w.guests == null ? "—" : `${w.guests.toLocaleString()}名`} />
              <Stat label="客単価" value={yen(w.avgSpend)} />
              <Stat label="ランチ / ディナー" value={<span className="text-base">{yen(w.lunchSales)} / {yen(w.dinnerSales)}</span>} />
              <Stat label="タスク完了率" value={pct(w.taskDoneRate)} sub={w.overdue != null ? `期限切れ ${w.overdue}件` : undefined} />
            </div>
          )}
        </Card>
      )}
    </>
  );
}

// ================= 今月 =================
function MonthTab({ show, data, selectedId, month }: { show: Show; data: Data; selectedId: string; month: string }) {
  const router = useRouter();
  const m = data.monthSummary, pl = data.monthPl, yl = data.yleague, pp = data.people;
  const fc = data.monthForecast;
  const curMonth = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7) + "-01";
  const isCurrent = month === curMonth;
  const go = (n: number) => router.push(`/store?s=${selectedId}&tab=month&m=${shiftMonth(month, n).slice(0, 7)}`);
  const btn = "rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-white";
  return (
    <>
      {/* 月ナビ（過去・これからの月を見る） */}
      <div className="flex items-center gap-2">
        <button onClick={() => go(-1)} className={btn} aria-label="前の月">◀</button>
        <span className="min-w-[88px] text-center font-bold text-white">{month ? monthLabel(month) : ""}</span>
        <button onClick={() => go(1)} className={btn} aria-label="次の月">▶</button>
        {!isCurrent && <button onClick={() => router.push(`/store?s=${selectedId}&tab=month`)} className="rounded-lg border border-white/15 bg-black/25 px-3 py-1.5 text-sm text-white/85">今月</button>}
      </div>

      {/* 選んだ月の着地予想（過去の月は確定の実績） */}
      {show.forecast && fc && <ForecastCard fc={fc} label={monthLabel(month)} />}

      {show.budget && (
        <Card title="予算と日割り" icon="📊">
          {!m ? <Empty /> : (
            <div className="space-y-2 text-sm text-white/85">
              <div className="flex justify-between"><span>予算達成（{fc ? md(fc.throughDate) : ""}まで）</span><b>{pct(m.achievement)}</b></div>
              <div className="flex justify-between"><span>{isCurrent ? "着地見込み" : "実績"}</span><b>{pct(m.forecastRate)}</b></div>
              <div className="flex justify-between"><span>前年比</span><b>{pct(m.lastYearRate)}</b></div>
            </div>
          )}
        </Card>
      )}
      {show.yleague && yl && <YLeagueCard yl={yl} />}
      {show.pl && (
        <Card title={`PL${pl?.status === "draft" ? "（速報）" : ""}`} icon="¥">
          {!pl?.hasData ? <Empty what="今月のPLはまだありません" /> : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="原価率" value={pct(pl.costRate, 1)} sub={pl.budgetCostRate != null ? `目標 ${pct(pl.budgetCostRate)}` : undefined} tone={pl.budgetCostRate != null && (pl.costRate ?? 0) <= pl.budgetCostRate ? "good" : "warn"} />
              <Stat label="人件費率" value={pct(pl.laborRate, 1)} tone="warn" />
              <Stat label="FL比率" value={pct(pl.flRate, 1)} />
              <Stat label="営業利益" value={yen(pl.operatingProfit)} sub={pl.status === "draft" ? "速報" : "確定"} tone={(pl.operatingProfit ?? 0) >= 0 ? "plain" : "warn"} />
            </div>
          )}
          <div className="mt-2">
            <Link href={`/store/pl/view?s=${selectedId}&m=${month.slice(0, 7)}`} className="inline-block rounded-full bg-amber-400 px-4 py-1.5 text-sm font-bold text-black">PLを見る</Link>
          </div>
        </Card>
      )}
      {show.peoplePower && pp && (
        <Card title="人材" icon="👥">
          <div className="flex items-center justify-between text-sm text-white/85">
            <span>アルバイト</span><b className="text-xl">{pp.partCount}人</b>
          </div>
          <RankBar comp={pp.rankComposition} />
          <div className="mt-2 space-y-1 text-sm text-white/85">
            <div className="flex justify-between"><span>今月の採用</span><b>{pp.hiredThisMonth}人</b></div>
            <div className="flex justify-between"><span>人材力（平均）</span><span className="text-white/50">準備中</span></div>
          </div>
        </Card>
      )}
    </>
  );
}

function RankBar({ comp }: { comp: { rank: string; count: number }[] }) {
  const total = comp.reduce((s, c) => s + c.count, 0) || 1;
  const colors = ["bg-white/30", "bg-amber-400", "bg-amber-200", "bg-emerald-300", "bg-sky-300"];
  return (
    <>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full">
        {comp.map((c, i) => <div key={c.rank} className={colors[i % colors.length]} style={{ width: `${(c.count / total) * 100}%` }} />)}
      </div>
      <div className="mt-1 text-xs text-white/55">{comp.map((c) => `${c.rank}${c.count}`).join("・") || "—"}</div>
    </>
  );
}

function YLeagueCard({ yl }: { yl: YLeagueResult }) {
  return (
    <Card title="Yリーグ（200点）" icon="◎" note="完成形は200点。項目は段階的に解放（🔒＝まだ）。">
      <div className="flex items-end justify-between">
        <span className="text-sm text-white/70">解放ずみの項目で</span>
        <span className="text-2xl font-extrabold text-white">{yl.total_earned} <span className="text-sm text-white/55">/ {yl.unlocked_max}点</span></span>
      </div>
      <div className="my-2 h-2 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-amber-400" style={{ width: `${yl.unlocked_max ? (yl.total_earned / yl.unlocked_max) * 100 : 0}%` }} />
      </div>
      <ul className="divide-y divide-white/10">
        {yl.categories.map((c) => {
          const locked = c.unlocked_max === 0;
          const scoredItems = c.items.filter((i) => i.scored);
          return (
            <li key={c.code} className="py-2">
              <div className="flex items-center justify-between">
                <span className={`font-medium ${locked ? "text-white/45" : "text-white"}`}>{locked && "🔒 "}{c.name}</span>
                <b className={locked ? "text-white/45" : "text-white"}>{locked ? `${c.max_points}点` : `${c.earned} / ${c.unlocked_max}`}</b>
              </div>
              {locked ? (
                <div className="text-xs text-white/40">まだ解放されていない</div>
              ) : (
                <div className="text-xs text-white/55">{scoredItems.map((i) => `${i.name.replace(/^.*?\s/, "")}${i.points}/${i.max_points}`).join("・")}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ================= 人材 =================
function PeopleTab({ show, data, storeId, canRetire, today }: { show: Show; data: Data; storeId: string; canRetire?: boolean; today?: string }) {
  const staff = data.staff, pp = data.people;
  const [filter, setFilter] = useState<string>("all");
  const ranks = staff ? [...new Set(staff.active.map((m) => m.rank).filter(Boolean) as string[])] : [];
  const list = staff ? staff.active.filter((m) => filter === "all" || m.rank === filter) : [];
  return (
    <>
      {show.staffList && (
        <Card title="アルバイト所属一覧" icon="👥" note="採用で「採用」を押すと自動で追加されます。個人情報は出しません。">
          {!staff ? <Empty /> : (
            <>
              <div className="mb-3 flex flex-wrap gap-1.5">
                <Chip on={filter === "all"} onClick={() => setFilter("all")}>全員 {staff.active.length}</Chip>
                {ranks.map((r) => <Chip key={r} on={filter === r} onClick={() => setFilter(r)}>{r}</Chip>)}
              </div>
              <ul className="divide-y divide-white/10">
                {list.map((m) => (
                  <li key={m.person_id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-white">{m.name}</span>
                        {m.isNew && <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-black">NEW 採用</span>}
                        {m.pending && <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">退職予定 {m.pending.replaceAll("-", "/")}</span>}
                        {m.transfer && <TransferCancelBadge reservationId={m.transfer.id} label={`${m.transfer.on.slice(5).replaceAll("-", "/")}〜 ${m.transfer.toName}へ`} canCancel={!!canRetire} />}
                      </div>
                      <div className="text-xs text-white/55">{m.position ? m.position + "・" : ""}入店 {m.joined_on ?? "—"}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {m.rank && <span className="rounded-full border border-white/15 bg-black/25 px-2.5 py-1 text-xs text-white/80">{m.rank}</span>}
                      {canRetire && !m.pending && !m.transfer && <TransferPartButton personId={m.person_id} name={m.name} storeId={storeId} today={today ?? ""} />}
                      {canRetire && !m.pending && <RetirePartButton personId={m.person_id} name={m.name} storeId={storeId} today={today ?? ""} />}
                    </div>
                  </li>
                ))}
                {list.length === 0 && <Empty what="該当する人がいません" />}
              </ul>
              {filter === "all" && (staff.incoming ?? []).length > 0 && (
                <div className="mt-3 border-t border-white/10 pt-2">
                  <div className="text-xs text-white/55">これから移ってくる予定（まだ人数には数えません）</div>
                  <ul className="mt-1 space-y-1">
                    {(staff.incoming ?? []).map((t) => (
                      <li key={t.reservationId} className="flex items-center justify-between gap-2 text-sm text-white/55">
                        <span><span className="text-white/80">{t.name}</span>　<span className="text-[11px]">{t.effectiveOn.slice(5).replaceAll("-", "/")}〜 {t.fromStoreName ?? "別の店"}から</span></span>
                        {canRetire && <TransferCancelBadge reservationId={t.reservationId} label="取り消す" canCancel plain />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {staff.left.length > 0 && <div className="mt-2 text-xs text-white/45">退職者・異動：{staff.left.length}人</div>}
            </>
          )}
        </Card>
      )}
      {show.peoplePower && (
        <Card title="店舗の人材力" icon="◎" note="能力の点数は準備中（人材の2回目で入ります）。点数の配分は本人には見せません。">
          {!pp ? <Empty /> : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="人材力（平均）" value={<span className="text-white/50">準備中</span>} />
                <Stat label="社員" value={`${pp.employeeCount}人`} />
                <Stat label="アルバイト" value={`${pp.partCount}人`} />
                <Stat label="ランクアップ" value={pp.rankUpThisSeason == null ? "準備中" : `${pp.rankUpThisSeason}人`} sub="この期" tone="good" />
              </div>
              <div className="mt-3 text-sm text-white/70">ランク構成</div>
              <RankBar comp={pp.rankComposition} />
            </>
          )}
        </Card>
      )}
      {show.turnover && data.turnover && <StoreTurnoverCard turnover={data.turnover} />}
    </>
  );
}
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={`rounded-full px-3 py-1 text-sm ${on ? "bg-amber-400 text-black" : "border border-white/15 bg-black/25 text-white/75"}`}>{children}</button>;
}

// ================= ミーティング =================
function MeetingTab({ data, storeId }: { data: Data; storeId: string; canWrite: boolean }) {
  const mt = data.meetings;
  return (
    <>
      <Card title="店舗ミーティングシート" icon="🗒">
        <Link href={`/store/meeting/new?s=${storeId}`} className="mb-3 block rounded-xl bg-amber-400 py-3 text-center font-semibold text-black">＋ ミーティングを記入する</Link>
        {!mt || mt.rows.length === 0 ? <Empty what="ミーティングの記録はまだありません" /> : (
          <ul className="divide-y divide-white/10">
            {mt.rows.map((r) => (
              <li key={r.id} className="py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white">{md(r.held_at.slice(0, 10))}・{r.typeName}</span>
                </div>
                {r.decisions && <div className="text-sm text-white/80">決まったこと：{r.decisions}</div>}
                {r.taskTotal > 0 && <div className="text-xs text-amber-300">タスク {r.taskTotal}件（完了{r.taskDone}）</div>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {mt && mt.prevTasks.length > 0 && (
        <Card title="前回のタスクの進み具合" icon="✓">
          <ul className="space-y-1 text-sm text-white/85">
            {mt.prevTasks.map((t, i) => (
              <li key={i} className="flex justify-between">
                <span>{t.title}</span>
                <b className={t.status === "done" ? "text-emerald-300" : t.due && t.due < new Date().toISOString().slice(0, 10) ? "text-amber-300" : "text-white/70"}>
                  {t.status === "done" ? "完了" : t.due ? `〜${md(t.due)}` : "未完了"}
                </b>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
