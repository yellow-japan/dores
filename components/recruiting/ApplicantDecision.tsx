"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { AppStatus } from "@/lib/recruiting";
import { rc } from "./ui";

type Interviewer = { id: string; name: string };
const LAST_KEY = "dores-last-interviewer";

// 採用／不採用（採用部・本部）。面接官は必須（前回選んだ人が初期値）。決定後も面接官は直せる。
export default function ApplicantDecision({ applicationId, status, hiredPersonId, hiredName, hiredCode, storeName, interviewers, currentInterviewerId }: {
  applicationId: string; status: AppStatus; hiredPersonId: string | null; hiredName: string | null; hiredCode: string | null; storeName: string | null;
  interviewers: Interviewer[]; currentInterviewerId: string | null;
}) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [choice, setChoice] = useState("");
  const [iv, setIv] = useState<string>(currentInterviewerId ?? "");
  const [nick, setNick] = useState("");
  const [dup, setDup] = useState<{ nick: string; count: number; store: string } | null>(null);
  const nickT = nick.trim();
  const nickOk = nickT.length >= 1 && nickT.length <= 12;

  // 同じ店に同じニックネームの人がいたら注意（止めない）
  useEffect(() => {
    if (choice !== "hired" || !nickOk) return;
    const t = setTimeout(async () => {
      const { data } = await sb.rpc("recruit_nickname_conflicts", { p_app: applicationId, p_nickname: nickT });
      const d = data as { count?: number; store_name?: string } | null;
      setDup({ nick: nickT, count: d?.count ?? 0, store: d?.store_name ?? storeName ?? "" });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nickT, choice]);

  // 前回選んだ面接官を初期値に（その端末ごと）
  useEffect(() => {
    if (iv) return;
    try { const last = localStorage.getItem(LAST_KEY); if (last && interviewers.some((x) => x.id === last)) setIv(last); } catch { /* ok */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rememberIv = (id: string) => { try { localStorage.setItem(LAST_KEY, id); } catch { /* ok */ } };

  async function apply() {
    if (!iv) { setErr("面接官を選んでください。"); return; }
    if (choice === "hired" && !nickOk) { setErr("ニックネームを入れてください（12文字まで）。"); return; }
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("decide_application", { p_app: applicationId, p_outcome: choice, p_interviewer: iv, p_nickname: choice === "hired" ? nickT : null });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "できませんでした。"); return; }
    rememberIv(iv); setChoice(""); router.refresh();
  }

  async function changeIv(id: string) {
    setIv(id); setErr("");
    if (!id) return;
    const { error } = await sb.rpc("set_application_interviewer", { p_app: applicationId, p_interviewer: id });
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); return; }
    rememberIv(id); router.refresh();
  }

  const ivSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={rc.field + " w-auto"}>
      <option value="">面接官を選ぶ…</option>
      {interviewers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  );

  // 決定後：結果＋面接官を直せる
  if (status === "hired" || status === "rejected") {
    return (
      <div className="space-y-2">
        {status === "hired" ? (
          <div className="rounded-xl border border-emerald-500/50 bg-emerald-200/70 p-3 text-sm">
            <p className="font-bold text-emerald-900">採用済み。名簿に登録しました{hiredName ? `：${hiredName}${hiredCode ? `（${hiredCode}）` : ""}` : "（YA番号・所属店舗つき）"}。</p>
            {hiredPersonId && <Link href={`/people/person/${hiredPersonId}`} className="mt-1 inline-block font-bold text-black underline">人材ページで登録リンクを発行する →</Link>}
          </div>
        ) : (
          <div className="rounded-xl border border-black/15 bg-amber-100/55 p-3 text-sm text-black/70">不採用にしました。</div>
        )}
        <div className={`flex flex-wrap items-center gap-2 ${rc.card}`}>
          <span className={`text-xs ${rc.sub}`}>面接官</span>
          {ivSelect(iv, changeIv)}
          <span className="text-[11px] text-black/45">（分析はこの面接官で数えます・直すと記録に残ります）</span>
        </div>
        {err && <p className={rc.err}>{err}</p>}
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${rc.card}`}>
      <p className={`text-xs ${rc.sub}`}>合否</p>
      <div className="flex flex-wrap items-center gap-2">
        {ivSelect(iv, (v) => { setIv(v); setErr(""); })}
        <select value={choice} onChange={(e) => { setChoice(e.target.value); setErr(""); }} className={rc.field + " w-auto"}>
          <option value="">合否を選ぶ…</option>
          <option value="hired">採用する</option>
          <option value="rejected">不採用にする</option>
        </select>
        {choice && (
          <button onClick={apply} disabled={busy || !iv || (choice === "hired" && !nickOk)}
            className={choice === "hired" ? "rounded-lg bg-emerald-600 px-4 py-2 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-60" : "rounded-lg bg-black px-4 py-2 text-sm font-black text-white hover:bg-black/85 disabled:opacity-60"}>
            {busy ? "処理中…" : choice === "hired" ? "名簿に登録して採用" : "不採用にする"}
          </button>
        )}
      </div>
      {interviewers.length === 0 && <p className={rc.err}>面接官が未登録です。採用の「面接官の管理」で登録してください。</p>}
      {choice === "hired" && (
        <div className="space-y-1.5">
          <label className={rc.label}>ニックネーム（必須・12文字まで）</label>
          <input value={nick} onChange={(e) => { setNick(e.target.value); setErr(""); }} maxLength={20} placeholder="例：たろ" className={rc.field + " w-full max-w-xs"} />
          <p className={`text-xs ${rc.sub}`}>DO&apos;reS ではこの名前で出ます（シフト・日報・タイムカードなど）。本名は本人と本部だけが見られます。</p>
          {nickT.length > 12 && <p className={rc.err}>12文字までにしてください。</p>}
          {dup && dup.nick === nickT && dup.count > 0 && (
            <p className="rounded-lg border border-amber-600/40 bg-amber-100 px-3 py-2 text-sm text-black/80">
              {dup.store || "この店"}に「{nickT}」さんがもういます。区別できるように、ほかの名前にしますか？（例：{nickT}({(dup.store || "").replace(/^yellow/i, "").slice(0, 2) || "店"})）このまま採用もできます。
            </p>
          )}
          <p className={`text-xs ${rc.sub}`}>採用すると、この子がアルバイトとして名簿に入り、YA番号と所属店舗ができます。</p>
        </div>
      )}
      {err && <p className={rc.err}>{err}</p>}
    </div>
  );
}
