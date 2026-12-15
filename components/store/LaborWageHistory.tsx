"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { setLaborWage, setLaborWageAll, deleteLaborWage } from "@/app/(main)/labor/actions";

export type WageRow = { effective_from: string; part_wage_weekday: number; part_wage_weekend: number; registrant: string | null; updated_at: string | null };
const yen = (n: number) => "¥" + Math.round(n).toLocaleString();
const ymd = (s: string) => `${Number(s.slice(0, 4))}/${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const dt = (s: string | null) => (s ? s.slice(0, 16).replace("T", " ") : "");

// 本部だけが使う「アルバイト時給の履歴」の表（開始日・平日・土日祝・登録者・日時）。足す/直す/消す＋全店まとめて。
export default function LaborWageHistory({ storeId, wages, canEdit, today }: { storeId: string; wages: WageRow[]; canEdit: boolean; today: string }) {
  const router = useRouter();
  const [eff, setEff] = useState(today);
  const [wd, setWd] = useState("");
  const [we, setWe] = useState("");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const sorted = [...wages].sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1)); // 新しい開始日が上

  function edit(w: WageRow) {
    setEff(w.effective_from); setWd(String(w.part_wage_weekday)); setWe(String(w.part_wage_weekend)); setAll(false); setMsg("");
  }
  async function add() {
    if (!canEdit) return;
    if (!eff) { setMsg("適用開始日を入れてください"); return; }
    const w = Number(wd), e = Number(we);
    if (!(w > 0) || !(e > 0)) { setMsg("平日・土日祝の時給を入れてください"); return; }
    setBusy(true); setMsg("");
    const r = all ? await setLaborWageAll({ effective: eff, weekday: w, weekend: e })
      : await setLaborWage({ storeId, effective: eff, weekday: w, weekend: e });
    setBusy(false);
    if (r.ok) { setMsg(all ? `全店に登録しました（${("count" in r ? r.count : null) ?? ""}店）` : "登録しました"); setWd(""); setWe(""); router.refresh(); }
    else setMsg(r.error ?? "登録に失敗しました");
  }
  async function remove(w: WageRow) {
    if (!canEdit) return;
    if (w.effective_from <= today) { setMsg("消せるのは未来の開始日の時給だけです"); return; }
    if (!confirm(`${ymd(w.effective_from)}からの時給（平日${yen(w.part_wage_weekday)}）を消しますか？`)) return;
    setBusy(true); setMsg("");
    const r = await deleteLaborWage({ storeId, effective: w.effective_from });
    setBusy(false);
    if (r.ok) { setMsg("消しました"); router.refresh(); } else setMsg(r.error ?? "削除に失敗しました");
  }

  return (
    <section className="mt-5">
      <h2 className="text-base font-bold text-white">アルバイトの平均時給（履歴）</h2>
      <p className="mt-1 text-xs text-white/75">開始日から有効です。計算は「その日に有効な時給」を使います（過去の日の数字は変わりません）。変えられるのは本部だけ。</p>

      <div className="mt-2 overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="bg-white/12 text-xs text-white/80">
            <tr>
              <th className="px-3 py-2 text-left">開始日</th><th className="px-2 py-2 text-right">平日</th><th className="px-2 py-2 text-right">土日祝</th>
              <th className="px-2 py-2 text-left">登録した人</th><th className="px-2 py-2 text-left">日時</th><th className="px-2 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr><td colSpan={6} className="px-3 py-4 text-center text-white/70">まだ時給の履歴がありません。下で追加してください。</td></tr>
            ) : sorted.map((w) => {
              const future = w.effective_from > today;
              return (
                <tr key={w.effective_from} className={`border-t border-white/12 ${future ? "bg-amber-400/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-white">{ymd(w.effective_from)}{future && <span className="ml-1 text-xs font-normal text-amber-200">（未来）</span>}</td>
                  <td className="px-2 py-2 text-right text-white">{yen(w.part_wage_weekday)}</td>
                  <td className="px-2 py-2 text-right text-white">{yen(w.part_wage_weekend)}</td>
                  <td className="px-2 py-2 text-white/80">{w.registrant ?? "—"}</td>
                  <td className="px-2 py-2 text-white/75">{dt(w.updated_at)}</td>
                  <td className="px-2 py-2 text-right">
                    {canEdit && <button onClick={() => edit(w)} className="rounded border border-white/25 px-2 py-0.5 text-xs text-white hover:bg-white/15">直す</button>}
                    {canEdit && future && <button onClick={() => remove(w)} className="ml-1 rounded border border-rose-300/50 px-2 py-0.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25">消す</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <div className="mt-3 rounded-2xl border border-white/15 bg-neutral-900/90 p-3 backdrop-blur-xl">
          <p className="text-sm font-bold text-white">時給を足す／直す</p>
          <p className="mt-0.5 text-xs text-white/75">同じ開始日を入れると上書きになります（直した記録は残ります）。</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-xs text-white/80">開始日<br /><input type="date" value={eff} onChange={(e) => setEff(e.target.value)} className="mt-0.5 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-sm text-white" /></label>
            <label className="text-xs text-white/80">平日(円)<br /><input inputMode="numeric" value={wd} onChange={(e) => setWd(e.target.value)} placeholder="1350" className="mt-0.5 w-24 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-right text-sm text-white" /></label>
            <label className="text-xs text-white/80">土日祝(円)<br /><input inputMode="numeric" value={we} onChange={(e) => setWe(e.target.value)} placeholder="1450" className="mt-0.5 w-24 rounded-lg border border-white/25 bg-black/45 px-2 py-1 text-right text-sm text-white" /></label>
            <label className="flex items-center gap-1 text-sm text-white/85"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />全店に適用</label>
            <button onClick={add} disabled={busy} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-black disabled:opacity-50">{busy ? "登録中…" : all ? "全店に登録" : "この店に登録"}</button>
          </div>
          {msg && <p className="mt-2 text-sm text-amber-300">{msg}</p>}
        </div>
      )}
    </section>
  );
}
