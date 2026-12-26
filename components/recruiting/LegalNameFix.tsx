"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { rc } from "./ui";

export type LegalNameRow = { person_id: string; application_id: string; display_name: string; employee_code: string; store_name: string | null; hired_on: string | null };

// 本名のままの人を、1人ずつニックネームに直す（まとめて直すボタンは作らない）
export default function LegalNameFix({ rows }: { rows: LegalNameRow[] }) {
  return (
    <section className={`space-y-3 ${rc.cardLg}`}>
      <h1 className={rc.h1}>本名のままの人（{rows.length}人）</h1>
      <p className={`text-sm ${rc.sub}`}>採用から入って、名簿の名前がまだ応募のときの氏名のままの人です。1人ずつニックネームを入れて直します。直すと、氏名は本名として「本人と本部だけが見られるところ」に移ります。</p>
      {rows.length === 0 && <p className={rc.item + " text-sm text-black/70"}>いまはいません。</p>}
      <ul className="space-y-2">{rows.map((r) => <Row key={r.person_id} r={r} />)}</ul>
    </section>
  );
}

function Row({ r }: { r: LegalNameRow }) {
  const router = useRouter();
  const sb = createClient();
  const [nick, setNick] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const t = nick.trim();
  async function save() {
    if (!t || t.length > 12) { setErr("ニックネームを入れてください（12文字まで）。"); return; }
    if (!window.confirm(`「${r.display_name}」さんの名前を「${t}」に直しますか？`)) return;
    setBusy(true); setErr("");
    const { error } = await sb.rpc("recruit_set_hired_nickname", { p_person: r.person_id, p_nickname: t });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "直せませんでした。"); return; }
    router.refresh();
  }
  return (
    <li className={rc.item + " space-y-2"}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className={rc.title}>{r.display_name}</span>
        <span className="text-xs text-black/60">{r.employee_code}{r.store_name ? `・${r.store_name}` : ""}{r.hired_on ? `・${r.hired_on} 採用` : ""}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input value={nick} onChange={(e) => { setNick(e.target.value); setErr(""); }} maxLength={20} placeholder="ニックネーム（12文字まで）" className={rc.field + " min-w-0 flex-1"} />
        <button onClick={save} disabled={busy || !t} className={rc.btn}>{busy ? "直しています…" : "この名前に直す"}</button>
      </div>
      {err && <p className={rc.err}>{err}</p>}
    </li>
  );
}
