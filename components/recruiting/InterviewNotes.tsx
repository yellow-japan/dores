"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { rc } from "./ui";

export type Notes = {
  school: string; school_year: string; origin: string; residence: string;
  minutes: string; past_jobs: string; impression: string; stars: number;
};

const YEARS = ["高校1年", "高校2年", "高校3年", "大学1年", "大学2年", "大学3年", "大学4年", "専門1年", "専門2年", "社会人", "その他"];

// 面接メモ（採用部・本部が打ち込む）。学校・学年・出身・住まい・お店まで何分・今までのバイト・所感・星1〜5。
export default function InterviewNotes({ applicationId, initial }: { applicationId: string; initial: Notes }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [n, setN] = useState<Notes>(initial);
  const set = (k: keyof Notes, v: string | number) => { setN((p) => ({ ...p, [k]: v })); setSaved(false); };

  async function save() {
    setErr(""); setBusy(true);
    const { error } = await sb.rpc("save_interview_notes", {
      p_app: applicationId,
      p_notes: { school: n.school, school_year: n.school_year, origin: n.origin, residence: n.residence, minutes: n.minutes, past_jobs: n.past_jobs, impression: n.impression, stars: n.stars || null },
    });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "保存できませんでした。"); return; }
    setSaved(true); router.refresh();
  }

  return (
    <div className={`space-y-3 ${rc.card}`}>
      <h2 className={rc.h2}>面接メモ</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={rc.label}>学校</label><input value={n.school} onChange={(e) => set("school", e.target.value)} className={rc.field + " w-full"} placeholder="○○大学 / ○○高校" /></div>
        <div><label className={rc.label}>何年生</label>
          <select value={n.school_year} onChange={(e) => set("school_year", e.target.value)} className={rc.field + " w-full"}>
            <option value="">選択</option>{YEARS.map((y) => <option key={y}>{y}</option>)}
          </select>
        </div>
        <div><label className={rc.label}>出身</label><input value={n.origin} onChange={(e) => set("origin", e.target.value)} className={rc.field + " w-full"} placeholder="例）大阪府" /></div>
        <div><label className={rc.label}>住まい</label><input value={n.residence} onChange={(e) => set("residence", e.target.value)} className={rc.field + " w-full"} placeholder="例）吹田市" /></div>
        <div><label className={rc.label}>お店まで何分</label><input value={n.minutes} onChange={(e) => set("minutes", e.target.value)} inputMode="numeric" className={rc.field + " w-full"} placeholder="例）15" /></div>
        <div><label className={rc.label}>今までやってきたバイト</label><input value={n.past_jobs} onChange={(e) => set("past_jobs", e.target.value)} className={rc.field + " w-full"} placeholder="例）カフェ・コンビニ" /></div>
      </div>
      <div><label className={rc.label}>所感</label><textarea value={n.impression} onChange={(e) => set("impression", e.target.value)} className={rc.field + " min-h-[64px] w-full"} placeholder="面接の印象・気づき" /></div>
      <div>
        <label className={rc.label}>評価（星）</label>
        <div className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((s) => (
            <button key={s} type="button" onClick={() => set("stars", n.stars === s ? 0 : s)} className="text-2xl leading-none" aria-label={`星${s}`}>
              <span className={s <= n.stars ? "text-black" : "text-black/25"}>★</span>
            </button>
          ))}
          {n.stars > 0 && <span className="ml-1 text-sm text-black/60">{n.stars} / 5</span>}
        </div>
      </div>
      {err && <p className={rc.err}>{err}</p>}
      <div className="flex items-center gap-2">
        <button onClick={save} disabled={busy} className={rc.btn}>{busy ? "保存中…" : "面接メモを保存"}</button>
        {saved && <span className="text-sm font-bold text-black/70">保存しました</span>}
      </div>
    </div>
  );
}
