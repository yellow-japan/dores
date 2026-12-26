"use client";
// 店舗ページ「今日」タブの中身（デザイン「DO'reS 店舗ページ（スマホ）」）。文字は全部クリーム色のカードの上に置く。
//  データは store_today_summary（見られる人の決まりは DB の中で守る）と、今の着地予想・人時売上。
import Link from "next/link";
import type { Forecast, MonthSummary, PlQuick } from "@/lib/store-page";

export type TodaySummary = {
  date: string; closed: boolean; can_sales: boolean; can_manage: boolean;
  sales?: { today_budget: number | null; today_target: number | null; today_budget_closed: boolean; y_date: string; y_sales: number | null; y_budget: number | null; y_target: number | null };
  shift?: {
    use_shifts: boolean; use_timecard: boolean; published: boolean;
    hours: { h: number; have: number; need: number | null }[];
    people: { name: string; start: number; end: number; help: boolean; home: string | null; status: "yet" | "work" | "break" | "done" }[];
  };
  todo: { kind: "overdue" | "today" | "check" | "report" | "library"; title: string; sub: string; href: string; count?: number }[];
};
type Sph = { visible?: boolean; days?: number; days_actual?: number; sph_target?: number | null; sph_recent?: number | null; sph_actual?: number | null };
export type QuickLink = { label: string; href: string };

export const SC = {
  card: "#FFF8F0", box: "#FFEEDB", soft: "#F7E3CC", accent: "#DB6010", text: "#1A1A1A", sub: "#5E5E5E", body: "#333333", strong: "#A6470A", red: "#A32018", green: "#4E6B2E",
  serif: "'EB Garamond', 'Shippori Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', serif",
};
export const cardCls = "rounded-[18px] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.18)]";
const yen = (n: number | null | undefined) => (n == null ? "—" : "¥" + Math.round(n).toLocaleString("ja-JP"));
const pct = (r: number | null | undefined) => (r == null ? "—" : Math.round(r * 100) + "%");
const ratio = (a: number | null | undefined, b: number | null | undefined) => (a == null || !b ? null : a / b);
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

export function TCard({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${cardCls} flex flex-col gap-3`} style={{ background: SC.card, color: SC.text }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h2 className="m-0 whitespace-nowrap text-lg font-bold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}
function Box({ label, value, sub, subColor }: { label: string; value: React.ReactNode; sub?: React.ReactNode; subColor?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
      <span className="text-xs" style={{ color: SC.sub }}>{label}</span>
      <span className="truncate text-[22px] font-bold">{value}</span>
      {sub != null && <span className="text-xs font-bold" style={{ color: subColor ?? SC.sub }}>{sub}</span>}
    </div>
  );
}
const rateColor = (r: number | null) => (r == null ? SC.sub : r >= 1 ? SC.green : SC.red);

// ---- 今日の売上（＋今月の着地予想） ----
export function SalesToday({ s, closed }: { s: NonNullable<TodaySummary["sales"]>; closed: boolean }) {
  const yb = ratio(s.y_sales, s.y_budget), yt = ratio(s.y_sales, s.y_target);
  const isClosed = closed || s.today_budget_closed;
  return (
    <TCard title="今日の売上" right={<span className="text-xs" style={{ color: SC.sub }}>売上は次の日に入ります</span>}>
      <div className="grid grid-cols-2 gap-2">
        <Box label="今日の予算" value={isClosed ? "定休日" : yen(s.today_budget)} sub={isClosed ? undefined : `目標 ${yen(s.today_target)}`} />
        <Box label={`昨日（${md(s.y_date)}）の実績`} value={yen(s.y_sales)}
          sub={s.y_sales == null ? "まだ入っていません" : <>予算比 {pct(yb)}{yt != null && <span style={{ color: rateColor(yt) }}>・目標比 {pct(yt)}</span>}</>}
          subColor={rateColor(yb)} />
      </div>
    </TCard>
  );
}

// ---- 今月（1枚のカード。上の ‹ 先月 ／ 来月 › でこのカードだけ月が変わる） ----
export function MonthCard(props: {
  monthLabel: string; isCurrent: boolean; onPrev: () => void; onNext: () => void; onThis?: () => void; detailHref: string;
  fc: Forecast | null | undefined; summary: MonthSummary | null | undefined; sph: Sph | null | undefined; pl: PlQuick | null | undefined;
  show: { forecast: boolean; budget: boolean; sph: boolean; pl: boolean }; sphHref: string; plHref: string;
}) {
  const { fc, summary: m, sph, pl } = props;
  const short = fc && props.isCurrent && fc.budget != null && fc.forecast != null && fc.remainingDays > 0 && fc.forecast < fc.budget ? (fc.budget - fc.forecast) / fc.remainingDays : null;
  const hasSph = sph && sph.visible !== false && (sph.days ?? 0) > 0;
  const navBtn = "min-h-11 whitespace-nowrap rounded-xl px-3 text-sm font-bold";
  return (
    <section className={`${cardCls} flex flex-col gap-3`} style={{ background: SC.card, color: SC.text }}>
      <div className="flex items-center justify-between gap-1">
        <button onClick={props.onPrev} className={navBtn} style={{ background: SC.box }}>‹ 先月</button>
        <span className="text-center text-[15px] font-bold">{props.monthLabel}</span>
        <button onClick={props.onNext} className={navBtn} style={{ background: SC.box }}>来月 ›</button>
      </div>
      {!props.isCurrent && props.onThis && <button onClick={props.onThis} className="-mt-1 self-center text-xs font-bold" style={{ color: SC.strong }}>今月にもどる</button>}

      {props.show.forecast && fc && (
        <div className="flex flex-col gap-1 rounded-[14px] px-3.5 py-3 text-white" style={{ background: SC.accent }}>
          <div className="flex items-baseline justify-between">
            <span className="text-[13px] font-bold">{fc.isClosed ? "実績（確定）" : "着地予想"}</span>
            {!fc.isClosed && <span className="text-xs">残り{fc.remainingDays}日</span>}
          </div>
          <span className="text-[30px] font-semibold tracking-wide" style={{ fontFamily: SC.serif }}>{yen(fc.forecast)}</span>
          <span className="text-xs">
            予算比 {pct(fc.budgetRate)}
            {fc.target != null && <>・目標比 {pct(fc.targetRate)}</>}
            {short != null && <>　・　あと1日 {yen(short)} ずつ上がれば予算どおり</>}
            {short == null && props.isCurrent && fc.budget != null && fc.forecast != null && !fc.isClosed && fc.forecast >= fc.budget && <>　・　このままなら予算どおり</>}
          </span>
        </div>
      )}

      {props.show.budget && (
        <div className="flex flex-col gap-1.5 rounded-xl px-3 py-2.5 text-sm" style={{ background: SC.box }}>
          <span className="text-xs font-bold" style={{ color: SC.sub }}>予算と日割り</span>
          {!m ? <span style={{ color: SC.sub }}>まだデータがありません</span> : (
            <>
              <div className="flex justify-between"><span>予算達成{fc ? `（${md(fc.throughDate)}まで）` : ""}</span><b>{pct(m.achievement)}</b></div>
              <div className="flex justify-between"><span>{props.isCurrent ? "着地見込み" : "実績"}</span><b>{pct(m.forecastRate)}</b></div>
              <div className="flex justify-between"><span>前年比</span><b>{pct(m.lastYearRate)}</b></div>
            </>
          )}
        </div>
      )}

      {props.show.sph && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold" style={{ color: SC.sub }}>人時売上</span>
            <Link href={props.sphHref} className="flex min-h-11 items-center text-[13px] font-bold" style={{ color: SC.strong }}>シミュレーター ›</Link>
          </div>
          {hasSph ? (
            <div className="grid grid-cols-3 gap-2">
              {[["実績", sph!.sph_actual], ["目標", sph!.sph_target], ["直近4週", sph!.sph_recent]].map(([l, v]) => (
                <div key={l as string} className="flex min-w-0 flex-col gap-0.5 rounded-xl p-2.5" style={{ background: SC.box }}>
                  <span className="text-[11px]" style={{ color: SC.sub }}>{l}</span>
                  <span className="truncate text-lg font-bold">{yen(v as number | null)}</span>
                </div>
              ))}
            </div>
          ) : <p className="m-0 text-sm" style={{ color: SC.sub }}>この月はまだシフトが入っていません。</p>}
        </div>
      )}

      {props.show.pl && (
        <div className="flex flex-col gap-1.5 rounded-xl px-3 py-2.5" style={{ background: SC.box }}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold" style={{ color: SC.sub }}>PL{pl?.status === "draft" ? "（速報）" : ""}</span>
            <Link href={props.plHref} className="flex min-h-11 items-center rounded-xl px-3 text-[13px] font-bold text-white" style={{ background: SC.accent }}>PLを見る</Link>
          </div>
          {pl?.hasData ? (
            <div className="grid grid-cols-3 gap-2 text-center text-sm">
              <div><div className="text-[11px]" style={{ color: SC.sub }}>原価率</div><b>{pl.costRate == null ? "—" : (pl.costRate * 100).toFixed(1) + "%"}</b></div>
              <div><div className="text-[11px]" style={{ color: SC.sub }}>人件費率</div><b>{pl.laborRate == null ? "—" : (pl.laborRate * 100).toFixed(1) + "%"}</b></div>
              <div><div className="text-[11px]" style={{ color: SC.sub }}>営業利益</div><b>{yen(pl.operatingProfit)}</b></div>
            </div>
          ) : <span className="text-sm" style={{ color: SC.sub }}>この月のPLはまだありません</span>}
        </div>
      )}

      <Link href={props.detailHref} className="flex min-h-11 items-center justify-center rounded-xl text-sm font-bold" style={{ border: `1px solid ${SC.accent}`, color: SC.strong }}>くわしく見る ›</Link>
    </section>
  );
}

// ---- 今日のシフト ----
const STATUS: Record<string, { label: string; fg: string; bg: string; dot: string }> = {
  work: { label: "勤務中", fg: "#FFFFFF", bg: SC.accent, dot: SC.accent },
  break: { label: "休憩中", fg: SC.text, bg: "#F3D2B0", dot: SC.accent },
  yet: { label: "これから", fg: SC.body, bg: SC.soft, dot: "#B08A6E" },
  done: { label: "退勤", fg: SC.body, bg: "#EFE0D0", dot: "#B08A6E" },
  help: { label: "ヘルプ", fg: "#FFFFFF", bg: "#5B2908", dot: "#5B2908" },
};
export function ShiftToday({ sh, href }: { sh: NonNullable<TodaySummary["shift"]>; href: string }) {
  // 時間ごとの人数だけを出す（「足りない時間」の表示はしない・代表 2026-12-26）
  const max = Math.max(1, ...sh.hours.map((x) => x.have));
  return (
    <TCard title="今日のシフト" right={sh.people.length > 0 && <span className="text-[13px] font-bold" style={{ color: SC.sub }}>{sh.people.length}人</span>}>
      {sh.people.length === 0 ? (
        <p className="m-0 text-sm" style={{ color: SC.sub }}>{sh.use_shifts ? "今日のシフトはまだありません。" : "この店はシフトをまだ使っていません。"}</p>
      ) : (
        <>
          <div className="flex h-[78px] items-end gap-1" aria-label="時間ごとの人数">
            {sh.hours.map((x) => (
              <div key={x.h} className="flex min-w-0 flex-1 flex-col items-center gap-[3px]" title={`${x.h}時台 ${x.have}人`}>
                <span className="text-[10px] font-bold" style={{ color: SC.body }}>{x.have || ""}</span>
                <div className="w-full rounded" style={{ height: `${Math.max(4, Math.round((x.have / max) * 50))}px`, background: x.have ? SC.accent : SC.soft }} />
                <span className="text-[10px]" style={{ color: SC.sub }}>{x.h}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-col">
            {sh.people.map((p, i) => {
              const st = STATUS[p.help && p.status === "yet" ? "help" : p.status] ?? STATUS.yet;
              return (
                <div key={i} className="flex items-center gap-2.5 py-2" style={{ borderTop: "1px solid rgba(91,41,8,0.1)" }}>
                  <span className="h-2 w-2 flex-none rounded-full" style={{ background: st.dot }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{p.name}{p.help && p.home && <span className="ml-1 text-xs font-normal" style={{ color: SC.sub }}>（{p.home}）</span>}</span>
                  <span className="whitespace-nowrap text-[13px]" style={{ color: SC.body }}>{hm(p.start)}〜{hm(p.end)}</span>
                  <span className="min-w-11 whitespace-nowrap rounded-full px-2 py-0.5 text-center text-[11px] font-bold" style={{ color: st.fg, background: st.bg }}>{p.help && p.status !== "yet" ? `ヘルプ・${st.label}` : st.label}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Link href={href} className="flex min-h-11 items-center justify-center rounded-xl text-sm font-bold" style={{ border: `1px solid ${SC.accent}`, color: SC.strong }}>シフト表を開く ›</Link>
    </TCard>
  );
}

// ---- やること ----
const TODO_TAG: Record<string, { tag: string; fg: string; bg: string }> = {
  overdue: { tag: "期限切れ", fg: "#FFFFFF", bg: SC.red },
  today: { tag: "今日まで", fg: "#FFFFFF", bg: SC.accent },
  check: { tag: "確かめる", fg: SC.text, bg: "#F3D2B0" },
  report: { tag: "日報", fg: SC.text, bg: SC.soft },
  library: { tag: "読む", fg: SC.text, bg: "#FBDDC0" },
};
export function TodoToday({ todo }: { todo: TodaySummary["todo"] }) {
  return (
    <TCard title="やること" right={todo.length > 0 && <span className="text-[13px] font-bold" style={{ color: SC.strong }}>{todo.length}件</span>}>
      {todo.length === 0 ? <p className="m-0 text-sm" style={{ color: SC.sub }}>今日のやることはありません。</p> : (
        <div className="-mt-1 flex flex-col">
          {todo.map((d, i) => {
            const t = TODO_TAG[d.kind] ?? TODO_TAG.report;
            return (
              <Link key={i} href={d.href} className="flex min-h-[52px] items-center gap-2.5 py-1.5" style={{ borderTop: "1px solid rgba(91,41,8,0.1)", color: SC.text }}>
                <span className="w-[62px] flex-none rounded-lg px-1.5 py-0.5 text-center text-[11px] font-bold" style={{ color: t.fg, background: t.bg }}>{t.tag}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-bold">{d.title}</span>
                  <span className="text-xs" style={{ color: SC.sub }}>{d.sub}</span>
                </span>
                <span className="text-base" style={{ color: SC.strong }} aria-hidden="true">›</span>
              </Link>
            );
          })}
        </div>
      )}
    </TCard>
  );
}

// ---- よく使うボタン ----
export function QuickTiles({ links }: { links: QuickLink[] }) {
  if (links.length === 0) return null;
  return (
    <section className={`${cardCls} grid grid-cols-3 gap-2 p-3.5`} style={{ background: SC.card }}>
      {links.map((l) => (
        <Link key={l.label} href={l.href} className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl text-center text-xs font-bold" style={{ background: SC.box, color: SC.text }}>
          <span className="h-[22px] w-[22px] rounded-[7px]" style={{ background: SC.accent }} aria-hidden="true" />{l.label}
        </Link>
      ))}
    </section>
  );
}
