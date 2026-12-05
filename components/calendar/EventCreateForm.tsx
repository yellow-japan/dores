"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { TargetOptions } from "@/lib/calendar";
import { WEEKDAYS } from "@/lib/calendar";

type Target = { kind: string; ref_id?: string | null; role_code?: string | null; at_least?: boolean };
const ROLES = [
  { code: "MAS", label: "本部" }, { code: "AREA", label: "エリア長" }, { code: "LEA", label: "店長" },
  { code: "MEM", label: "社員" }, { code: "PART", label: "アルバイト" }, { code: "FC", label: "FC" },
];

export type EventInitial = {
  eventId: string;
  typeId: string; title: string; starts: string; ends: string; allDay: boolean;
  locText: string; locUrl: string; meetUrl: string; body: string; takeAtt: boolean;
  targets: Target[];
};

// 本部が予定を作る／直す。対象・繰り返し・出欠をとるか・付けるもの。すべて関数経由。
export default function EventCreateForm({ options, edit }: { options: TargetOptions; edit?: EventInitial }) {
  const router = useRouter();
  const sb = createClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [typeId, setTypeId] = useState<string>(edit?.typeId ?? options.types[0]?.id ?? "");
  const [title, setTitle] = useState(edit?.title ?? "");
  const [starts, setStarts] = useState(edit?.starts ?? "");
  const [ends, setEnds] = useState(edit?.ends ?? "");
  const [allDay, setAllDay] = useState(edit?.allDay ?? false);
  const [locText, setLocText] = useState(edit?.locText ?? "");
  const [locUrl, setLocUrl] = useState(edit?.locUrl ?? "");
  const [meetUrl, setMeetUrl] = useState(edit?.meetUrl ?? "");
  const [body, setBody] = useState(edit?.body ?? "");
  const [takeAtt, setTakeAtt] = useState(edit?.takeAtt ?? false);

  const [freq, setFreq] = useState<"none" | "weekly" | "monthly">("none");
  const [monthlyNth, setMonthlyNth] = useState(false);   // 毎月：第◯曜日にする
  const [until, setUntil] = useState("");

  const [targets, setTargets] = useState<Target[]>(edit?.targets ?? []);
  const [addKind, setAddKind] = useState("all");
  const [addRef, setAddRef] = useState("");
  const [addRole, setAddRole] = useState("LEA");
  const [addLeast, setAddLeast] = useState(true);

  function labelFor(t: Target): string {
    if (t.kind === "all") return "全員";
    if (t.kind === "role") return `${ROLES.find((r) => r.code === t.role_code)?.label ?? "役職"}${t.at_least ? "以上" : ""}`;
    if (t.kind === "role") return "役職";
    const find = (arr: { id: string; name: string }[]) => arr.find((x) => x.id === t.ref_id)?.name ?? "";
    if (t.kind === "store") return `店: ${find(options.stores)}`;
    if (t.kind === "area") return `エリア: ${find(options.areas)}`;
    if (t.kind === "department") return `部署: ${find(options.departments)}`;
    if (t.kind === "rank") return `ランク: ${find(options.ranks)}${t.at_least ? "以上" : ""}`;
    if (t.kind === "person") return `個人: ${find(options.people)}`;
    return t.kind;
  }

  function addTarget() {
    if (addKind === "all") { setTargets([{ kind: "all" }]); return; }
    if (addKind === "role") { setTargets((p) => [...p.filter((x) => x.kind !== "all"), { kind: "role", role_code: addRole, at_least: addLeast }]); return; }
    if (!addRef) { setErr("対象を選んでください。"); return; }
    const t: Target = { kind: addKind, ref_id: addRef };
    if (addKind === "rank") t.at_least = addLeast;
    setTargets((p) => [...p.filter((x) => x.kind !== "all"), t]);
    setErr("");
  }

  const refList = addKind === "store" ? options.stores : addKind === "area" ? options.areas
    : addKind === "department" ? options.departments : addKind === "rank" ? options.ranks
    : addKind === "person" ? options.people : [];

  async function submit() {
    setErr("");
    if (!title.trim()) { setErr("タイトルを入れてください。"); return; }
    if (!starts) { setErr("開始日時を入れてください。"); return; }
    if (targets.length === 0) { setErr("対象を1つ以上選んでください。"); return; }
    const toIso = (v: string) => (v ? `${v}:00+09:00` : null);

    let recur: Record<string, unknown> | null = null;
    if (freq !== "none") {
      recur = { freq, interval: 1 };
      if (freq === "monthly" && monthlyNth && starts) {
        const d = new Date(`${starts}:00+09:00`);
        const day = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", day: "2-digit" }).format(d));
        recur.nth = Math.floor((day - 1) / 7) + 1;
        recur.month_weekday = d.getDay();
      }
      if (until) recur.until = until;
    }

    setBusy(true);
    if (edit) {
      const up = await sb.rpc("update_event", {
        p_event: edit.eventId, p_type: typeId || null, p_title: title.trim(),
        p_starts: toIso(starts), p_ends: toIso(ends), p_all_day: allDay,
        p_body: body || null, p_location_text: locText || null, p_location_url: locUrl || null, p_meeting_url: meetUrl || null,
        p_take_attendance: takeAtt,
      });
      if (!up.error) await sb.rpc("set_event_targets", { p_event: edit.eventId, p_targets: targets });
      setBusy(false);
      if (up.error) { setErr(up.error.message.replace(/^.*:\s*/, "") || "直せませんでした。"); return; }
      router.push(`/calendar/${edit.eventId}`);
      router.refresh();
      return;
    }
    const { data, error } = await sb.rpc("create_event", {
      p_type: typeId || null, p_title: title.trim(),
      p_starts: toIso(starts), p_ends: toIso(ends), p_all_day: allDay,
      p_body: body || null, p_location_text: locText || null, p_location_url: locUrl || null, p_meeting_url: meetUrl || null,
      p_take_attendance: takeAtt, p_recur: recur, p_targets: targets,
    });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "作れませんでした。"); return; }
    router.push(`/calendar/${data}`);
    router.refresh();
  }

  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-white/35 outline-none focus:border-white/40";

  return (
    <div className="space-y-3 rounded-2xl border border-white/12 bg-black/30 p-4 backdrop-blur-md">
      <h2 className="text-base font-bold text-white">{edit ? "予定を直す" : "予定を作る"}</h2>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1"><span className="text-xs text-white/55">種類</span>
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={field}>
            <option value="">（種類なし）</option>
            {options.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="space-y-1"><span className="text-xs text-white/55">タイトル</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={field} placeholder="店長会議 など" />
        </label>
        <label className="space-y-1"><span className="text-xs text-white/55">開始</span>
          <input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} className={field} />
        </label>
        <label className="space-y-1"><span className="text-xs text-white/55">終了（任意）</span>
          <input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} className={field} />
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm text-white/80">
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> 終日
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1"><span className="text-xs text-white/55">場所</span>
          <input value={locText} onChange={(e) => setLocText(e.target.value)} className={field} placeholder="本部会議室 など" />
        </label>
        <label className="space-y-1"><span className="text-xs text-white/55">地図リンク（任意）</span>
          <input value={locUrl} onChange={(e) => setLocUrl(e.target.value)} className={field} placeholder="https://maps…" />
        </label>
        <label className="space-y-1"><span className="text-xs text-white/55">オンライン会議URL（任意）</span>
          <input value={meetUrl} onChange={(e) => setMeetUrl(e.target.value)} className={field} placeholder="https://meet…" />
        </label>
        <label className="flex items-end gap-2 pb-2 text-sm text-white/80">
          <input type="checkbox" checked={takeAtt} onChange={(e) => setTakeAtt(e.target.checked)} /> 出欠をとる
        </label>
      </div>

      <label className="space-y-1 block"><span className="text-xs text-white/55">メモ（任意）</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} className={`${field} min-h-[64px]`} />
      </label>

      {/* 繰り返し（新規作成のときだけ。繰り返しの変更は作り直し） */}
      {!edit && <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
        <p className="text-xs text-white/55">繰り返し</p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={freq} onChange={(e) => setFreq(e.target.value as "none" | "weekly" | "monthly")} className={`${field} w-auto`}>
            <option value="none">なし（単発）</option>
            <option value="weekly">毎週</option>
            <option value="monthly">毎月</option>
          </select>
          {freq === "weekly" && starts && <span className="text-xs text-white/60">毎週 {WEEKDAYS[new Date(`${starts}:00+09:00`).getDay()]}曜</span>}
          {freq === "monthly" && (
            <label className="flex items-center gap-1.5 text-xs text-white/70">
              <input type="checkbox" checked={monthlyNth} onChange={(e) => setMonthlyNth(e.target.checked)} /> 第◯曜日にする（例：第2火曜）
            </label>
          )}
          {freq !== "none" && (
            <label className="flex items-center gap-1.5 text-xs text-white/70">いつまで
              <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={`${field} w-auto`} />
            </label>
          )}
        </div>
      </div>}

      {/* 対象 */}
      <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
        <p className="text-xs text-white/55">対象（だれに見せるか・複数を足せる）</p>
        <div className="flex flex-wrap gap-1.5">
          {targets.length === 0 && <span className="text-xs text-white/40">まだありません</span>}
          {targets.map((t, i) => (
            <span key={i} className="flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs text-white">
              {labelFor(t)}
              <button type="button" onClick={() => setTargets((p) => p.filter((_, j) => j !== i))} className="text-white/60 hover:text-white">×</button>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={addKind} onChange={(e) => { setAddKind(e.target.value); setAddRef(""); }} className={`${field} w-auto`}>
            <option value="all">全員</option>
            <option value="store">店</option>
            <option value="area">エリア</option>
            <option value="department">部署</option>
            <option value="role">役職</option>
            <option value="rank">ランク</option>
            <option value="person">個人</option>
          </select>
          {refList.length > 0 && (
            <select value={addRef} onChange={(e) => setAddRef(e.target.value)} className={`${field} w-auto`}>
              <option value="">選ぶ…</option>
              {refList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          {addKind === "role" && (
            <select value={addRole} onChange={(e) => setAddRole(e.target.value)} className={`${field} w-auto`}>
              {ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          )}
          {(addKind === "role" || addKind === "rank") && (
            <label className="flex items-center gap-1 text-xs text-white/70">
              <input type="checkbox" checked={addLeast} onChange={(e) => setAddLeast(e.target.checked)} /> 以上
            </label>
          )}
          <button type="button" onClick={addTarget} className="rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20">足す</button>
        </div>
      </div>

      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
      <button type="button" onClick={submit} disabled={busy}
        className="w-full rounded-xl bg-white px-4 py-2.5 text-sm font-black text-black hover:bg-white/90 disabled:opacity-60">
        {busy ? "保存中…" : edit ? "この内容で直す" : "この内容で予定を作る"}
      </button>
    </div>
  );
}
