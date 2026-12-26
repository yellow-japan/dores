"use client";
import { useEffect, useRef, useState } from "react";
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
import { SalesToday, ShiftToday, TodoToday, MonthCard, QuickTiles, type QuickLink, type TodaySummary } from "@/components/store/StoreToday";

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
  todaySummary?: TodaySummary | null;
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

function Card({ title, icon, children, note }: { title: string; icon?: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="rounded-[18px] bg-[#FFF8F0] p-4 text-[#1A1A1A] shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-[#1A1A1A]">
        {icon && <span aria-hidden>{icon}</span>}{title}
      </h2>
      {children}
      {note && <p className="mt-2 text-xs text-[#5E5E5E]">{note}</p>}
    </section>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "good" | "warn" | "plain" }) {
  const c = tone === "good" ? "text-[#4E6B2E]" : tone === "warn" ? "text-[#A6470A]" : "text-[#1A1A1A]";
  return (
    <div className="rounded-xl bg-[#FFEEDB] p-3">
      <div className="text-xs text-[#5E5E5E]">{label}</div>
      <div className={`text-xl font-bold ${c}`}>{value}</div>
      {sub != null && <div className="mt-0.5 text-xs text-[#5E5E5E]">{sub}</div>}
    </div>
  );
}
const Empty = ({ what }: { what?: string }) => <p className="text-sm text-[#5E5E5E]">{what ?? "まだデータがありません"}</p>;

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
      <div className="mt-3 text-xs text-[#5E5E5E]">12か月の推移</div>
      <div className="mt-1 flex items-end gap-1" style={{ height: 70 }}>
        {rows.map((r) => (
          <div key={r.month} className="flex flex-1 flex-col items-center justify-end" title={`${ymLabel(r.month)} ${r.rate ?? 0}% (${r.leavers}/${r.denom})`}>
            <div className="w-full rounded-t bg-amber-400" style={{ height: `${Math.round(((r.rate ?? 0) / maxRate) * 56)}px`, minHeight: r.rate ? 2 : 0 }} />
            <span className="mt-0.5 text-[9px] text-[#5E5E5E]">{ymLabel(r.month).replace("月", "")}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 text-xs text-[#5E5E5E]">辞めた理由（12か月・{totalLeavers}人）</div>
      {turnover.reasons.length === 0 ? (
        <p className="mt-1 text-sm text-[#5E5E5E]">まだありません。</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm text-[#333333]">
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
  const [sheet, setSheet] = useState(false);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  // タブが画面の上に隠れたら、同じ幅のタブを「ヘッダーのすぐ下（ヘッダーが隠れていれば画面の上）」に固定して出す。
  //  外側の箱が overflow-x-hidden なので CSS の sticky が効かないため、位置を測って出す。
  const [fixedAt, setFixedAt] = useState<{ top: number; left: number; width: number } | null>(null);
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const hdr = document.querySelector("header");
      const hb = hdr ? hdr.getBoundingClientRect().bottom : 0;
      const top = Math.max(8, Math.round(hb) + 6);
      setFixedAt(r.top < top ? { top, left: Math.round(r.left), width: Math.round(r.width) } : null);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(update); };
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    on();
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); if (raf) cancelAnimationFrame(raf); };
  }, [isStaffView]);

  // 部品が1つも出ないタブは出さない
  const TABS = [
    { k: "store", label: "店", on: true },
    { k: "people", label: "人材", on: show.staffList || show.peoplePower },
    { k: "meeting", label: "ミーティング", on: show.meeting },
  ].filter((t) => t.on !== false);
  // いま選んでいるタブが無くなっていたら、先頭の出せるタブにする
  //  今月の「くわしく見る」（month-detail）は「店」タブの中の画面
  const curTab = tab === "month-detail" ? "month-detail" : TABS.some((t) => t.k === tab) ? tab : (TABS[0]?.k ?? "store");
  const tabOn = curTab === "month-detail" ? "store" : curTab;

  const isPrimary = selectedId === primaryStoreId;

  // 店の名前の行（クリーム色のカード）＋「店を変える」（エリアごとの一覧を下から出す）
  const areaName = areas.find((a) => a.id === selectedStore?.area_id)?.name ?? null;
  const dateText = (() => { const t = props.today ?? ""; if (!t) return ""; const d = new Date(t + "T00:00:00Z"); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${DOW[d.getUTCDay()]}）`; })();
  const canSwitch = stores.length > 1 || isMas;
  const header = (
    <div className="mb-3 flex flex-col gap-2.5 rounded-[18px] bg-[#FFF8F0] px-3.5 py-3 text-[#1A1A1A] shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs text-[#5E5E5E]">{dateText}{areaName ? `・${areaName}` : ""}{isPrimary && !isMas ? "・担当店舗" : ""}</span>
          <h1 className="m-0 truncate text-[26px] font-semibold tracking-wide" style={{ fontFamily: "'EB Garamond', 'Shippori Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', serif" }}>{storeName}</h1>
        </div>
        {canSwitch && (
          <button onClick={() => setSheet(true)} className="min-h-11 flex-none rounded-xl border border-[rgba(91,41,8,0.2)] bg-[#FFEEDB] px-3 text-[13px] font-bold">店を変える ▾</button>
        )}
      </div>
      {showOverviewLink && <Link href="/store" className="-mt-1 self-start text-xs font-bold text-[#A6470A]">‹ 全店一覧</Link>}
    </div>
  );
  // 店を変える（ボトムシート）：エリアごとの店
  const sheetView = sheet && (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50" onClick={() => setSheet(false)}>
      <div className="max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#FFF8F0] px-4 pb-8 pt-3 text-[#1A1A1A]" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#E8CDB0]" aria-hidden="true" />
        <div className="mb-2 flex items-center justify-between">
          <span className="text-lg font-bold">店を変える</span>
          <button onClick={() => setSheet(false)} className="min-h-11 rounded-xl px-3 text-sm text-[#5E5E5E]">とじる</button>
        </div>
        {[...areas.filter((a) => stores.some((s) => s.area_id === a.id)), ...(stores.some((s) => !s.area_id || !areas.some((a) => a.id === s.area_id)) ? [{ id: "", name: "エリアなし" }] : [])].map((a) => {
          const list = stores.filter((s) => (a.id ? s.area_id === a.id : !s.area_id || !areas.some((x) => x.id === s.area_id)));
          return (
            <div key={a.id || "none"} className="mb-3">
              <div className="mb-1 text-xs font-bold text-[#5E5E5E]">{a.name}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {list.map((st) => (
                  <button key={st.id} onClick={() => { setSheet(false); router.push(`/store?s=${st.id}`); }}
                    className={`min-h-11 rounded-xl px-2.5 text-left text-sm font-bold ${st.id === selectedId ? "bg-[#DB6010] text-white" : "bg-[#FFEEDB]"}`}>
                    {st.name}{st.id === primaryStoreId ? "（担当）" : ""}{st.status === "preparing" ? "（オープン前）" : ""}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {isMas && <Link href="/store/new" className="mt-1 flex min-h-11 items-center justify-center rounded-xl border border-[#DB6010] text-sm font-bold text-[#A6470A]">＋ 店舗を追加</Link>}
      </div>
    </div>
  );

  const footerNote = (
    <p className="mt-4 rounded-xl bg-[#FFF8F0]/90 px-3 py-2.5 text-[11px] leading-relaxed text-[#333333]">
      見られる範囲：アルバイト＝自店のシフトだけ／トップドリーマー・社員＝自店の KPI・人件費率・原価率・PL（社員以上はほかの店も）／店長・スーパーバイザー・本部。
    </p>
  );

  // ---- アルバイト画面 ----
  if (!isStaffView) {
    return (
      <div className="mx-auto max-w-md px-4 pb-28 pt-4">
        <StoreBg />
        {header}
        {sheetView}
        {data.todaySummary?.shift && <div className="mb-4"><ShiftToday sh={data.todaySummary.shift} href={`/shift?s=${selectedId}`} /></div>}
        <Card title="お店の決まったこと" icon="📋" note="売上・KPI・PLは出ません。">
          {(data.albyteDecisions ?? []).length === 0 ? <Empty what="共有された決まったことはまだありません" /> : (
            <ul className="space-y-2">
              {data.albyteDecisions!.map((d) => (
                <li key={d.note_id} className="rounded-xl border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] p-3">
                  <div className="text-xs text-[#5E5E5E]">{md(d.held_at.slice(0, 10))}・{d.type_name}</div>
                  <div className="text-sm text-[#333333]">{d.decisions || "—"}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {footerNote}
      </div>
    );
  }

  // よく使うボタン（見られる人の決まりどおり、使えないものは出さない）
  const nav = props.shiftNav;
  const selMonth = props.selectedMonth ?? (props.today ? props.today.slice(0, 7) + "-01" : "");
  const mq = props.selectedMonth ? `&m=${props.selectedMonth.slice(0, 7)}` : "";
  const quick: QuickLink[] = [
    ...(canBudget && show.budgetAdmin ? [{ label: "予算を入力（本部）", href: `/store/budget?s=${selectedId}${mq}` }] : []),
    ...(canTarget ? [{ label: "目標売上を入力（店長）", href: `/store/target?s=${selectedId}${mq}` }] : []),
    ...(canBudget || canTarget ? [{ label: "定休日", href: `/store/closed-days?s=${selectedId}` }] : []),
    ...(show.pl && (canBudget || canTarget) ? [{ label: "PLを入力", href: `/store/pl?s=${selectedId}${mq}` }] : []),
    ...(nav?.shiftsFeature && nav.useShifts ? [{ label: "シフト表", href: `/shift?s=${selectedId}` }, { label: "シフトを作る", href: `/shift/build?s=${selectedId}` }] : []),
    ...(nav?.shiftsFeature && !nav.useShifts ? [{ label: "シフト（まだオフ）", href: `/shift/settings?s=${selectedId}` }] : []),
    ...(nav?.timecardFeature && nav.useTimecard ? [{ label: "タイムカード", href: `/timecard?s=${selectedId}` }] : []),
    ...(nav ? [{ label: "店の設定", href: `/shift/settings?s=${selectedId}` }] : []),
  ];
  const curMs = props.today ? props.today.slice(0, 7) + "-01" : selMonth;
  const goMonth = (ms: string) => router.push(`/store?s=${selectedId}${ms === curMs ? "" : `&m=${ms.slice(0, 7)}`}`, { scroll: false });
  const ts = data.todaySummary;
  // タブを切りかえたとき：上にくっついているなら、タブの元の場所までもどす（下のカードの見出しがタブにかぶらないように）
  const pickTab = (k: string) => {
    setTab(k);
    const el = tabsRef.current;
    if (el && fixedAt) {
      const y = el.getBoundingClientRect().top + window.scrollY - fixedAt.top;
      window.scrollTo({ top: Math.max(0, y), behavior: "auto" });
    }
  };
  const tabBar = (
    <div className="rounded-[14px] bg-[#FFF8F0] p-1 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
      <div className="flex gap-1 rounded-xl bg-[#F7E3CC] p-1" role="tablist" aria-label="店舗ページのタブ">
        {TABS.map((t) => (
          <button key={t.k} onClick={() => pickTab(t.k)} role="tab" aria-selected={tabOn === t.k}
            className={`min-h-11 min-w-0 flex-1 whitespace-nowrap rounded-[9px] px-1 text-[13px] font-bold text-[#1A1A1A] ${tabOn === t.k ? "bg-[#FFF8F0] shadow-sm" : ""}`}>{t.label}</button>
        ))}
      </div>
    </div>
  );
  const shiftHref = nav ? `/shift/build?s=${selectedId}` : `/shift?s=${selectedId}`;
  const monthCard = (show.forecast || show.budget || show.laborSim || show.pl) ? (
    <MonthCard monthLabel={selMonth ? monthLabel(selMonth) : ""} isCurrent={selMonth === curMs}
      onPrev={() => goMonth(shiftMonth(selMonth, -1))} onNext={() => goMonth(shiftMonth(selMonth, 1))} onThis={() => goMonth(curMs)}
      detailHref={`/store?s=${selectedId}&tab=month-detail${mq}`}
      fc={data.monthForecast} summary={data.monthSummary} sph={data.sph} pl={data.monthPl}
      show={{ forecast: show.forecast, budget: show.budget, sph: show.laborSim, pl: show.pl }}
      sphHref={`/labor?s=${selectedId}`} plHref={`/store/pl/view?s=${selectedId}&m=${selMonth.slice(0, 7)}`} />
  ) : null;
  return (
    <div className="mx-auto max-w-md px-4 pb-28 pt-4 md:max-w-3xl">
      <StoreBg />
      {header}
      {sheetView}

      {/* タブ（スクロールしても上に残る）。外側の箱が overflow-x-hidden なので CSS の sticky が効かない →
          タブが画面の上に隠れたら、同じ幅のタブをヘッダーのすぐ下に固定して出す（元の場所は空けておく＝ずれない） */}
      <div ref={tabsRef} className="mb-3" style={{ visibility: fixedAt ? "hidden" : "visible" }}>{tabBar}</div>
      {fixedAt && <div className="fixed z-40" style={{ top: fixedAt.top, left: fixedAt.left, width: fixedAt.width }}>{tabBar}</div>}

      {props.preview && (
        <div className="mb-3 rounded-xl bg-[#FBDDC0] px-3 py-2 text-xs text-[#7E3507]">
          準備中のプレビューです（数字が見える人にだけ表示）。正式に使えるようにするには、運営→開発と反映で「店舗ページ」を使えるにしてください。
        </div>
      )}

      {/* 店（今日＋今月） */}
      {curTab === "store" && (
        <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-4">
          <div className="flex flex-col gap-3 md:gap-4">
            {show.salesDaily && ts?.sales && <SalesToday s={ts.sales} closed={ts.closed} />}
            <div className="hidden md:block">{monthCard}</div>
          </div>
          <div className="flex flex-col gap-3 md:gap-4">
            {ts?.shift && <ShiftToday sh={ts.shift} href={shiftHref} />}
            {(show.todayTasks || ts?.can_manage) && ts && <TodoToday todo={ts.todo} />}
          </div>
          <div className="md:hidden">{monthCard}</div>
          <div className="md:col-span-2"><QuickTiles links={quick} /></div>
        </div>
      )}

      {/* 今月をくわしく（前の「今月」タブの中身） */}
      {curTab === "month-detail" && (
        <button onClick={() => setTab("store")} className="mb-3 flex min-h-11 items-center rounded-xl bg-[#FFF8F0] px-3 text-sm font-bold text-[#A6470A] shadow-[0_8px_24px_rgba(0,0,0,0.18)]">‹ 店にもどる</button>
      )}

      <div className="space-y-4">
        {curTab === "week" && <WeekTab show={show} data={data} />}
        {curTab === "month-detail" && <MonthTab show={show} data={data} selectedId={selectedId} month={selMonth} />}
        {curTab === "people" && <PeopleTab show={show} data={data} storeId={selectedId} canRetire={props.canRetire === true} today={props.today ?? ""} />}
        {curTab === "meeting" && <MeetingTab data={data} storeId={selectedId} canWrite={true} />}
      </div>

      {/* 入力への入口 */}
      {curTab === "month-detail" && (canBudget || canTarget) && (() => {
        const mq = props.selectedMonth ? `&m=${props.selectedMonth.slice(0, 7)}` : "";
        return (
          <div className="mt-4 flex flex-wrap gap-2 rounded-[18px] bg-[#FFF8F0] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
            {canBudget && show.budgetAdmin && <Link href={`/store/budget?s=${selectedId}${mq}`} className="rounded-full border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-4 py-2 text-sm text-[#1A1A1A]">予算を入力（本部）</Link>}
            {canTarget && <Link href={`/store/target?s=${selectedId}${mq}`} className="rounded-full border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-4 py-2 text-sm text-[#1A1A1A]">目標売上を入力（店長）</Link>}
            {(canBudget || canTarget) && <Link href={`/store/closed-days?s=${selectedId}`} className="rounded-full border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-4 py-2 text-sm text-[#1A1A1A]">定休日</Link>}
            {show.pl && <Link href={`/store/pl?s=${selectedId}${mq}`} className="rounded-full border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-4 py-2 text-sm text-[#1A1A1A]">PLを入力/貼り付け</Link>}
          </div>
        );
      })()}

      {footerNote}
    </div>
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
                      className={`w-full rounded-md ${d.date === todayYmd ? "bg-amber-400" : "bg-[#E8CDB0]"}`}
                      style={{ height: `${Math.max(4, ((d.sales ?? 0) / maxSales) * 100)}%` }}
                    />
                    <span className="text-xs text-[#5E5E5E]">{DOW[d.dow]}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-sm">
                予算比 <b className="text-[#4E6B2E]">{pct(w.budgetRate)}</b>　前年比 <b className="text-[#4E6B2E]">{pct(w.lastYearRate)}</b>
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
  const go = (n: number) => router.push(`/store?s=${selectedId}&tab=month-detail&m=${shiftMonth(month, n).slice(0, 7)}`);
  const btn = "min-h-11 min-w-11 rounded-lg border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-3 text-[#1A1A1A]";
  return (
    <>
      {/* 月ナビ（過去・これからの月を見る） */}
      <div className="flex items-center gap-2 rounded-[18px] bg-[#FFF8F0] px-3 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
        <button onClick={() => go(-1)} className={btn} aria-label="前の月">◀</button>
        <span className="min-w-[88px] text-center font-bold text-[#1A1A1A]">{month ? monthLabel(month) : ""}</span>
        <button onClick={() => go(1)} className={btn} aria-label="次の月">▶</button>
        {!isCurrent && <button onClick={() => router.push(`/store?s=${selectedId}&tab=month-detail`)} className="rounded-lg border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-3 py-1.5 text-sm text-[#333333]">今月</button>}
      </div>

      {/* 選んだ月の着地予想（過去の月は確定の実績） */}
      {show.forecast && fc && <ForecastCard fc={fc} label={monthLabel(month)} />}

      {show.budget && (
        <Card title="予算と日割り" icon="📊">
          {!m ? <Empty /> : (
            <div className="space-y-2 text-sm text-[#333333]">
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
          <div className="flex items-center justify-between text-sm text-[#333333]">
            <span>アルバイト</span><b className="text-xl">{pp.partCount}人</b>
          </div>
          <RankBar comp={pp.rankComposition} />
          <div className="mt-2 space-y-1 text-sm text-[#333333]">
            <div className="flex justify-between"><span>今月の採用</span><b>{pp.hiredThisMonth}人</b></div>
            <div className="flex justify-between"><span>人材力（平均）</span><span className="text-[#5E5E5E]">準備中</span></div>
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
      <div className="mt-1 text-xs text-[#5E5E5E]">{comp.map((c) => `${c.rank}${c.count}`).join("・") || "—"}</div>
    </>
  );
}

function YLeagueCard({ yl }: { yl: YLeagueResult }) {
  return (
    <Card title="Yリーグ（200点）" icon="◎" note="完成形は200点。項目は段階的に解放（🔒＝まだ）。">
      <div className="flex items-end justify-between">
        <span className="text-sm text-[#333333]">解放ずみの項目で</span>
        <span className="text-2xl font-extrabold text-[#1A1A1A]">{yl.total_earned} <span className="text-sm text-[#5E5E5E]">/ {yl.unlocked_max}点</span></span>
      </div>
      <div className="my-2 h-2 overflow-hidden rounded-full bg-[#FFEEDB]">
        <div className="h-full rounded-full bg-amber-400" style={{ width: `${yl.unlocked_max ? (yl.total_earned / yl.unlocked_max) * 100 : 0}%` }} />
      </div>
      <ul className="divide-y divide-white/10">
        {yl.categories.map((c) => {
          const locked = c.unlocked_max === 0;
          const scoredItems = c.items.filter((i) => i.scored);
          return (
            <li key={c.code} className="py-2">
              <div className="flex items-center justify-between">
                <span className={`font-medium ${locked ? "text-[#5E5E5E]" : "text-[#1A1A1A]"}`}>{locked && "🔒 "}{c.name}</span>
                <b className={locked ? "text-[#5E5E5E]" : "text-[#1A1A1A]"}>{locked ? `${c.max_points}点` : `${c.earned} / ${c.unlocked_max}`}</b>
              </div>
              {locked ? (
                <div className="text-xs text-[#5E5E5E]">まだ解放されていない</div>
              ) : (
                <div className="text-xs text-[#5E5E5E]">{scoredItems.map((i) => `${i.name.replace(/^.*?\s/, "")}${i.points}/${i.max_points}`).join("・")}</div>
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
                        <span className="font-medium text-[#1A1A1A]">{m.name}</span>
                        {m.isNew && <span className="rounded bg-[#DB6010] px-1.5 py-0.5 text-xs font-bold text-white">新しく入った人</span>}
                        {m.pending && <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-[#A6470A]">退職予定 {m.pending.replaceAll("-", "/")}</span>}
                        {m.transfer && <TransferCancelBadge reservationId={m.transfer.id} label={`${m.transfer.on.slice(5).replaceAll("-", "/")}〜 ${m.transfer.toName}へ`} canCancel={!!canRetire} />}
                      </div>
                      <div className="text-xs text-[#5E5E5E]">{m.position ? m.position + "・" : ""}入店 {m.joined_on ?? "—"}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {m.rank && <span className="rounded-full border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] px-2.5 py-1 text-xs text-[#333333]">{m.rank}</span>}
                      {canRetire && !m.pending && !m.transfer && <TransferPartButton personId={m.person_id} name={m.name} storeId={storeId} today={today ?? ""} />}
                      {canRetire && !m.pending && <RetirePartButton personId={m.person_id} name={m.name} storeId={storeId} today={today ?? ""} />}
                    </div>
                  </li>
                ))}
                {list.length === 0 && <Empty what="該当する人がいません" />}
              </ul>
              {filter === "all" && (staff.incoming ?? []).length > 0 && (
                <div className="mt-3 border-t border-[rgba(91,41,8,0.14)] pt-2">
                  <div className="text-xs text-[#5E5E5E]">これから移ってくる予定（まだ人数には数えません）</div>
                  <ul className="mt-1 space-y-1">
                    {(staff.incoming ?? []).map((t) => (
                      <li key={t.reservationId} className="flex items-center justify-between gap-2 text-sm text-[#5E5E5E]">
                        <span><span className="text-[#333333]">{t.name}</span>　<span className="text-[11px]">{t.effectiveOn.slice(5).replaceAll("-", "/")}〜 {t.fromStoreName ?? "別の店"}から</span></span>
                        {canRetire && <TransferCancelBadge reservationId={t.reservationId} label="取り消す" canCancel plain />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {staff.left.length > 0 && <div className="mt-2 text-xs text-[#5E5E5E]">退職者・異動：{staff.left.length}人</div>}
            </>
          )}
        </Card>
      )}
      {show.peoplePower && (
        <Card title="店舗の人材力" icon="◎" note="能力の点数は準備中（人材の2回目で入ります）。点数の配分は本人には見せません。">
          {!pp ? <Empty /> : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="人材力（平均）" value={<span className="text-[#5E5E5E]">準備中</span>} />
                <Stat label="社員" value={`${pp.employeeCount}人`} />
                <Stat label="アルバイト" value={`${pp.partCount}人`} />
                <Stat label="ランクアップ" value={pp.rankUpThisSeason == null ? "準備中" : `${pp.rankUpThisSeason}人`} sub="この期" tone="good" />
              </div>
              <div className="mt-3 text-sm text-[#333333]">ランク構成</div>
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
  return <button onClick={onClick} className={`rounded-full px-3 py-1 text-sm ${on ? "bg-amber-400 text-black" : "border border-[rgba(91,41,8,0.14)] bg-[#FFEEDB] text-[#333333]"}`}>{children}</button>;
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
                  <span className="font-medium text-[#1A1A1A]">{md(r.held_at.slice(0, 10))}・{r.typeName}</span>
                </div>
                {r.decisions && <div className="text-sm text-[#333333]">決まったこと：{r.decisions}</div>}
                {r.taskTotal > 0 && <div className="text-xs text-[#A6470A]">タスク {r.taskTotal}件（完了{r.taskDone}）</div>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {mt && mt.prevTasks.length > 0 && (
        <Card title="前回のタスクの進み具合" icon="✓">
          <ul className="space-y-1 text-sm text-[#333333]">
            {mt.prevTasks.map((t, i) => (
              <li key={i} className="flex justify-between">
                <span>{t.title}</span>
                <b className={t.status === "done" ? "text-[#4E6B2E]" : t.due && t.due < new Date().toISOString().slice(0, 10) ? "text-[#A6470A]" : "text-[#333333]"}>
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
