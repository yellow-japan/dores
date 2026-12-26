"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { shiftRequestUpsert, shiftRequestDelete, shiftDayOffSet, shiftAskReply, shiftCopyPrev, shiftBulkFill, shiftSubmit, shiftSubmitNone, shiftWantApply } from "@/app/(main)/shift/actions";
import { hhmm, halfLabelFull } from "@/lib/shifts";

export type DayRow = { date: string; dow: number; lunchOver: boolean; dinnerOver: boolean; dayOff: boolean;
  req: { start: number; end: number; memo: string; helpOk: boolean; helpStores: string[] } | null;
  store?: { id: string; name: string }; // 予約で途中から別の店に出す日だけ入る（提出先の札）
};
export type AskRow = { id: string; date: string; start: number | null; end: number | null; message: string };
export type WantRow = { id: string; date: string; start: number; end: number; count: number; message: string };
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}（${DOW[new Date(s + "T00:00:00Z").getUTCDay()]}）`;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const toT = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// 次の出勤（確定）：1日ぶんのコマを時間の順に（MTG 9:30-10:00 ／ 営業 10:00-23:00（表参道） ／ ヘルプ 16:00-23:00（渋谷））
export type ConfirmedDay = { date: string; parts: { start: number; end: number; label: string; storeName: string; help: boolean }[]; byRequest: boolean };

export default function ShiftSubmit(props: {
  storeId: string; storeName?: string; personId: string; isEmployee: boolean; periodStart: string; periodEnd: string; deadline: string; today: string;
  days: DayRow[]; asks: AskRow[]; confirmed: ConfirmedDay[];
  otherStores: { id: string; name: string }[];
  partRule: { starts: number[]; end: number } | null; // アルバイトの提出の時間ルール（オンのとき）
  submitStatus: string; // draft/submitted/none/todo
  wants: WantRow[]; // この時間だけでも募集
  storeDays: { date: string; rows: { name: string; segs: { start: number; end: number }[]; work: string; byRequest: boolean }[] }[]; // お店のシフト（公開済み）
  submitStores?: { id: string; name: string }[]; // この半月に提出が関わる店（予約で2店になることがある）
  split?: boolean; // 半月の途中で店が変わる
  transferBand?: { toName: string; on: string; splitDate: string | null } | null; // 予約の案内バンド
}) {
  const router = useRouter();
  // その日の提出先の店（予約で途中から別の店になる日は days[].store が入る）
  const storeFor = (date: string) => props.days.find((d) => d.date === date)?.store?.id ?? props.storeId;
  const submitStores = props.submitStores && props.submitStores.length > 0 ? props.submitStores : [{ id: props.storeId, name: props.storeName ?? "お店" }];
  const [tab, setTab] = useState<"mine" | "store">("mine");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [start, setStart] = useState("17:00");
  const [end, setEnd] = useState("22:00");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bStart, setBStart] = useState("17:00");
  const [bEnd, setBEnd] = useState("22:00");

  const maxStart = props.partRule && props.partRule.starts.length > 0 ? Math.max(...props.partRule.starts) : 0;
  const ruleOk = (s: number, e: number) => !props.partRule || (s <= maxStart && e >= props.partRule.end);
  const past = props.today > props.deadline;
  const remain = Math.max(0, Math.ceil((new Date(props.deadline + "T00:00:00Z").getTime() - new Date(props.today + "T00:00:00Z").getTime()) / 86400000));

  async function saveReq(date: string, helpOk = false, helpStores: string[] = []) {
    setBusy(date); setMsg("");
    const r = await shiftRequestUpsert({ store: storeFor(date), date, person: props.personId, start: toMin(start), end: toMin(end), memo: "", helpOk, helpStores });
    setBusy(""); if (r.ok) { setEditing(null); router.refresh(); } else setMsg(r.error ?? "入れられませんでした");
  }
  async function delReq(date: string) { setBusy(date); const r = await shiftRequestDelete({ store: storeFor(date), date, person: props.personId }); setBusy(""); if (r.ok) router.refresh(); else setMsg(r.error ?? ""); }
  async function toggleHelp(date: string, on: boolean, stores: string[]) { const r = props.days.find((d) => d.date === date)?.req; if (!r) return; setBusy(date); await shiftRequestUpsert({ store: storeFor(date), date, person: props.personId, start: r.start, end: r.end, memo: r.memo, helpOk: on, helpStores: stores }); setBusy(""); router.refresh(); }
  async function dayOff(date: string) { setBusy(date); const r = await shiftDayOffSet({ store: storeFor(date), date }); setBusy(""); if (r.ok) router.refresh(); else setMsg(r.error ?? ""); }
  async function reply(id: string, yes: boolean) { setBusy(id); const r = await shiftAskReply({ id, yes }); setBusy(""); if (r.ok) router.refresh(); else setMsg(r.error ?? ""); }
  // 提出：関わる店ごとに1回ずつ（その店に出す最初の日で呼ぶ）
  function firstDateFor(storeId: string) { return props.days.find((d) => storeFor(d.date) === storeId)?.date ?? props.periodStart; }
  async function submit() {
    setBusy("submit"); setMsg("");
    for (const s of submitStores) { const r = await shiftSubmit({ store: s.id, date: firstDateFor(s.id) }); if (!r.ok) { setBusy(""); setMsg(r.error ?? ""); return; } }
    setBusy(""); router.refresh(); setMsg("提出しました");
  }
  async function submitNone() {
    if (!window.confirm("今回は入れる日なしで提出します（入れた希望は消えます）。よろしいですか？")) return;
    setBusy("none"); setMsg("");
    for (const s of submitStores) { const r = await shiftSubmitNone({ store: s.id, date: firstDateFor(s.id) }); if (!r.ok) { setBusy(""); setMsg(r.error ?? ""); return; } }
    setBusy(""); router.refresh();
  }
  async function applyWant(id: string) { setBusy(id); setMsg(""); const r = await shiftWantApply({ want: id }); setBusy(""); if (r.ok) { router.refresh(); setMsg("募集に「入れます」を出しました"); } else setMsg(r.error ?? ""); }
  // B: アルバイトの時間ルール（オン）のとき、決まった時間を入れる
  async function saveRuleReq(date: string, s: number) {
    setBusy(date); setMsg("");
    const r = await shiftRequestUpsert({ store: storeFor(date), date, person: props.personId, start: s, end: props.partRule!.end, memo: "", helpOk: false, helpStores: [] });
    setBusy(""); if (r.ok) { setEditing(null); router.refresh(); } else setMsg(r.error ?? "入れられませんでした");
  }
  const SUBMIT_LABEL: Record<string, { text: string; cls: string }> = {
    submitted: { text: "提出済み", cls: "bg-emerald-400/20 text-emerald-200" },
    none: { text: "入れる日なしで提出済み", cls: "bg-emerald-400/20 text-emerald-200" },
    draft: { text: "途中（まだ提出していません）", cls: "bg-amber-400/20 text-amber-100" },
    todo: { text: "まだ提出していません", cls: "bg-white/10 text-white/70" },
  };
  async function copyPrev() {
    setBusy("copy"); setMsg("");
    const r = await shiftCopyPrev({ store: props.storeId, personId: props.personId, periodStart: props.periodStart, periodEnd: props.periodEnd });
    setBusy("");
    const fail = (r.failed ?? []).length > 0 ? `（${(r.failed ?? []).map(md).join("・")}は入れられませんでした）` : "";
    if (r.n > 0) { router.refresh(); setMsg(`前回から${r.n}日ぶんコピーしました${fail}`); } else setMsg(`コピーできる前回の希望がありませんでした${fail}`);
  }
  async function bulkFill() {
    const empty = props.days.filter((d) => !d.req).map((d) => d.date);
    if (empty.length === 0) { setMsg("入れていない日がありません"); return; }
    setBusy("bulk"); setMsg("");
    const r = await shiftBulkFill({ store: props.storeId, personId: props.personId, dates: empty, start: toMin(bStart), end: toMin(bEnd) });
    setBusy(""); setBulkOpen(false);
    const fail = (r.failed ?? []).length > 0 ? `（${(r.failed ?? []).map(md).join("・")}は入れられませんでした）` : "";
    if (r.n > 0) { router.refresh(); setMsg(`${r.n}日に ${bStart}〜${bEnd} を入れました${fail}`); } else setMsg(`入れられませんでした${fail}`);
  }

  const panel = "rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl";
  const seg = (on: boolean) => `rounded-full px-3 py-1 text-sm ${on ? "bg-amber-400 text-black font-bold" : "border border-white/15 bg-black/25 text-white/80"}`;
  return (
    <div className="mt-3 space-y-4">
      <div className="flex gap-1.5">
        <button onClick={() => setTab("mine")} className={seg(tab === "mine")}>自分のシフト</button>
        <button onClick={() => setTab("store")} className={seg(tab === "store")}>お店のシフト</button>
      </div>

      {tab === "store" ? (
        <section className={panel}>
          <p className="text-sm font-bold text-white">お店のシフト（公開ぶん）</p>
          {props.storeDays.length === 0 ? <p className="mt-1 text-xs text-white/55">公開されたシフトはまだありません。</p> : (
            <div className="mt-2 space-y-2">
              {props.storeDays.map((d) => (
                <div key={d.date} className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
                  <p className="text-sm font-bold text-white">{md(d.date)}</p>
                  <ul className="mt-0.5 space-y-0.5 text-sm text-white/85">
                    {d.rows.map((r, i) => <li key={i}>{r.name}　{r.segs.map((s) => `${hhmm(s.start)}〜${hhmm(s.end)}`).join(" / ")}{r.work !== "store" && <span className="ml-1 text-xs text-violet-200">{({ meeting: "MTG", recruit: "採用", conference: "会議" } as Record<string, string>)[r.work] ?? ""}</span>}{r.byRequest && <span className="ml-1 text-xs text-amber-200">お願い</span>}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (<>

      {/* 店長からの出勤のお願い */}
      {props.asks.map((a) => (
        <div key={a.id} className="rounded-2xl border border-amber-300/50 bg-amber-400/15 p-3">
          <p className="text-sm font-bold text-amber-100">店長から出勤のお願い</p>
          <p className="mt-0.5 text-sm text-white">{md(a.date)} {a.start != null && a.end != null ? `${hhmm(a.start)}〜${hhmm(a.end)}` : ""}</p>
          {a.message && <p className="mt-0.5 text-xs text-white/75">{a.message}</p>}
          <div className="mt-2 flex gap-2">
            <button onClick={() => reply(a.id, true)} disabled={busy === a.id} className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-black">出られる</button>
            <button onClick={() => reply(a.id, false)} disabled={busy === a.id} className="rounded-lg border border-white/25 px-3 py-1.5 text-sm text-white">今回はむずかしい</button>
          </div>
        </div>
      ))}

      {/* この時間だけでも募集 */}
      {props.wants.length > 0 && !props.isEmployee && (
        <section className="rounded-2xl border border-sky-300/40 bg-sky-400/10 p-3">
          <p className="text-sm font-bold text-sky-100">募集中（お店からのお願い）</p>
          <div className="mt-1 space-y-1.5">
            {props.wants.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 text-sm text-white">
                <span>{md(w.date)} {hhmm(w.start)}〜{hhmm(w.end)}（{w.count}人）{w.message && <span className="text-xs text-white/70">／{w.message}</span>}</span>
                <button onClick={() => applyWant(w.id)} disabled={busy === w.id} className="shrink-0 rounded-lg bg-sky-400 px-3 py-1 text-sm font-bold text-black">入れます</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 次の出勤（確定）＋ヘルプで行く日 */}
      {props.confirmed.length > 0 && (
        <section className={panel}>
          <p className="text-sm font-bold text-white">次の出勤（確定）</p>
          <ul className="mt-1 space-y-0.5 text-sm text-white/85">
            {props.confirmed.slice(0, 8).map((c) => (
              <li key={c.date}>{md(c.date)}　{c.parts.map((p, i) => (
                <span key={i} className={p.help ? "text-teal-200" : ""}>{i > 0 && " ／ "}{p.help ? `→${p.storeName} ${hhmm(p.start)}〜${hhmm(p.end)}（ヘルプ）` : `${p.label} ${hhmm(p.start)}〜${hhmm(p.end)}`}{!p.help && c.parts.slice(i + 1).find((q) => !q.help)?.storeName !== p.storeName && `（${p.storeName}）`}</span>
              ))}{c.byRequest && <span className="ml-1 text-xs text-amber-200">お店のお願いで短い時間です</span>}</li>
            ))}
          </ul>
        </section>
      )}

      {/* 提出 */}
      <section className={panel}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-white">{props.isEmployee ? "休み希望を出す" : "シフトの提出"}<span className="ml-1 font-normal text-white/70">{halfLabelFull(props.periodStart, props.periodEnd)}</span></p>
          <p className="text-xs text-white/70">締切 {md(props.deadline)}{past ? "（終了）" : `・あと${remain}日`}</p>
        </div>
        <div className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ${(SUBMIT_LABEL[props.submitStatus] ?? SUBMIT_LABEL.todo).cls}`}>{(SUBMIT_LABEL[props.submitStatus] ?? SUBMIT_LABEL.todo).text}</div>
        {!props.isEmployee && (
          <p className="mt-1 text-sm font-bold text-white">提出先：<span className="text-amber-200">{submitStores.map((s) => s.name).join(" ／ ")}</span></p>
        )}
        {props.transferBand && (
          <div className="mt-2 rounded-lg border border-amber-300/50 bg-amber-400/15 px-3 py-2 text-xs text-amber-100">
            {props.transferBand.splitDate
              ? <> {md(props.transferBand.splitDate)} から <b>{props.transferBand.toName}</b> に移ります。この半月は、それより前は今の店、{md(props.transferBand.splitDate)} からは {props.transferBand.toName} に提出します。</>
              : <> {md(props.transferBand.on)} から <b>{props.transferBand.toName}</b> に移ります。この半月は {props.transferBand.toName} に提出します。</>}
          </div>
        )}
        {props.isEmployee ? (
          <>
            <p className="mt-1 text-xs text-white/70">休みたい日を1日えらんでください（この半月で1日）。もう一度押すと取り消し。</p>
            <div className="mt-2 grid grid-cols-7 gap-1">
              {props.days.map((d) => (
                <button key={d.date} onClick={() => !past && dayOff(d.date)} disabled={past || busy === d.date}
                  className={`rounded-lg border px-1 py-2 text-center text-xs ${d.dayOff ? "border-amber-300 bg-amber-400/25 text-amber-100 font-bold" : "border-white/15 bg-black/25 text-white/80"} ${d.dow === 0 ? "text-rose-300" : d.dow === 6 ? "text-sky-300" : ""}`}>
                  {Number(d.date.slice(8, 10))}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-xs text-white/70">入れる日だけ、入れる時間を入れてください。正解はありません。「人数オーバー」は先に出た希望でお店の必要人数をこえた時間帯です（そのまま出せます）。</p>
            {props.partRule && <p className="mt-1 text-xs text-amber-200/90">このお店では、{props.partRule.starts.map((s) => hhmm(s)).join(" か ")} から {hhmm(props.partRule.end)} まで を含む時間で出してください。</p>}
            {!past && !props.partRule && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button onClick={copyPrev} disabled={busy === "copy"} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85">前回の希望をコピー</button>
                <button onClick={() => setBulkOpen((v) => !v)} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85">同じ時間をまとめて入れる</button>
              </div>
            )}
            {!past && props.partRule && (
              <div className="mt-2"><button onClick={copyPrev} disabled={busy === "copy"} className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white/85">前回の希望をコピー</button></div>
            )}
            {bulkOpen && !past && (
              <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-3 py-2">
                <span className="text-xs text-white/70">入れていない日ぜんぶに</span>
                <input type="time" value={bStart} onChange={(e) => setBStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                <span className="text-white/60">〜</span>
                <input type="time" value={bEnd} onChange={(e) => setBEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                <button onClick={bulkFill} disabled={busy === "bulk"} className="rounded bg-amber-400 px-2 py-0.5 text-sm font-bold text-black">入れる</button>
              </div>
            )}
            <div className="mt-2 space-y-1.5">
              {props.days.map((d) => (
                <div key={d.date} className="rounded-lg border border-white/12 bg-black/25 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm ${d.dow === 0 ? "text-rose-300" : d.dow === 6 ? "text-sky-300" : "text-white"}`}>{md(d.date)}{d.store && <span className="ml-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">{d.store.name}</span>}</span>
                    <span className="flex gap-1">
                      {d.lunchOver && <span className="rounded bg-orange-500/25 px-1.5 py-0.5 text-[11px] text-orange-200">ランチ人数オーバー</span>}
                      {d.dinnerOver && <span className="rounded bg-orange-500/25 px-1.5 py-0.5 text-[11px] text-orange-200">ディナー人数オーバー</span>}
                    </span>
                  </div>
                  {d.req ? (
                    <div className="mt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-emerald-200">{hhmm(d.req.start)}〜{hhmm(d.req.end)}</span>
                        {!past && <button onClick={() => delReq(d.date)} disabled={busy === d.date} className="text-xs text-rose-300">消す</button>}
                      </div>
                      {(d.lunchOver || d.dinnerOver) && (
                        <label className="mt-1 flex items-center gap-1 text-xs text-white/80">
                          <input type="checkbox" checked={d.req.helpOk} disabled={past} onChange={(e) => toggleHelp(d.date, e.target.checked, d.req!.helpStores)} />
                          ヘルプ可能（ほかの店でも入れる）
                        </label>
                      )}
                      {d.req.helpOk && (d.lunchOver || d.dinnerOver) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {props.otherStores.map((st) => {
                            const on = d.req!.helpStores.includes(st.id);
                            return <button key={st.id} disabled={past} onClick={() => toggleHelp(d.date, true, on ? d.req!.helpStores.filter((x) => x !== st.id) : [...d.req!.helpStores, st.id])}
                              className={`rounded border px-2 py-0.5 text-xs ${on ? "border-emerald-300 bg-emerald-400/20 text-emerald-100" : "border-white/20 text-white/70"}`}>{st.name}</button>;
                          })}
                        </div>
                      )}
                    </div>
                  ) : past ? <p className="mt-1 text-xs text-white/55">締切終了</p> : props.partRule ? (
                    editing === d.date ? (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <input type="time" value={start} max={toT(maxStart)} onChange={(e) => setStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                        <span className="text-white/60">〜</span>
                        <input type="time" value={end} min={toT(props.partRule.end)} onChange={(e) => setEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                        <button onClick={() => saveReq(d.date)} disabled={busy === d.date || !ruleOk(toMin(start), toMin(end))} className="rounded bg-amber-400 px-2 py-0.5 text-sm font-bold text-black disabled:opacity-40">入れる</button>
                        <button onClick={() => setEditing(null)} className="text-xs text-white/60">やめる</button>
                        {!ruleOk(toMin(start), toMin(end)) && <span className="text-[11px] text-rose-300">{hhmm(maxStart)}までに始まり・{hhmm(props.partRule.end)}以降まで</span>}
                      </div>
                    ) : (
                      <div className="mt-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {props.partRule.starts.map((s) => (
                            <button key={s} onClick={() => saveRuleReq(d.date, s)} disabled={busy === d.date}
                              className="rounded-lg border border-amber-300/50 bg-amber-400/10 px-2.5 py-1 text-sm text-amber-100">{hhmm(s)}〜{hhmm(props.partRule!.end)}</button>
                          ))}
                        </div>
                        <button onClick={() => { setEditing(d.date); setStart("09:00"); setEnd(toT(Math.max(props.partRule!.end, 1410))); }} className="mt-1 text-xs text-white/60">ほかの時間で出す（9:00〜23:30 など）</button>
                      </div>
                    )
                  ) : editing === d.date ? (
                    <div className="mt-1 flex items-center gap-1">
                      <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                      <span className="text-white/60">〜</span>
                      <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded border border-white/25 bg-black/45 px-1 py-0.5 text-sm text-white" />
                      <button onClick={() => saveReq(d.date, d.req?.helpOk ?? false, d.req?.helpStores ?? [])} disabled={busy === d.date} className="rounded bg-amber-400 px-2 py-0.5 text-sm font-bold text-black">入れる</button>
                      <button onClick={() => setEditing(null)} className="text-xs text-white/60">やめる</button>
                    </div>
                  ) : (
                    <button onClick={() => { setEditing(d.date); setStart(toT(props.days.find((x) => x.req)?.req?.start ?? 1020)); setEnd(toT(props.days.find((x) => x.req)?.req?.end ?? 1320)); }} className="mt-1 text-sm text-amber-300">＋ 入れる時間を入れる</button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {!past && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
            <button onClick={submit} disabled={busy === "submit"} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-black disabled:opacity-50">
              {props.submitStatus === "submitted" || props.submitStatus === "none" ? "もう一度提出する" : "提出する"}
            </button>
            {!props.isEmployee && props.submitStatus !== "none" && (
              <button onClick={submitNone} disabled={busy === "none"} className="rounded-xl border border-white/25 px-3 py-2 text-sm text-white/85">今回は入れる日なし</button>
            )}
            <span className="text-[11px] text-white/60">直したら、もう一度「提出する」を押してください。</span>
          </div>
        )}
        {msg && <p className="mt-2 text-sm text-amber-300">{msg}</p>}
      </section>
      </>)}
    </div>
  );
}
