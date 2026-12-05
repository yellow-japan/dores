"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// 応募アンケート（ログインなし）。面接官が作った有効URLでだけ答えられる。書き込みは関数経由だけ。
type Meta = { valid: boolean; label?: string; stores?: { id: string; name: string }[]; sources?: { id: string; name: string }[] };

const WEEK = ["週1〜2", "週3〜4", "週5以上", "応相談"];
const TIME = ["朝", "昼", "夜", "時間帯は問わない"];
const SUNDAY = ["ない", "ときどきある", "毎週ある"];

export default function ApplyForm({ token }: { token: string }) {
  const sb = createClient();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [storeId, setStoreId] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [contact, setContact] = useState("");
  const [week, setWeek] = useState("");
  const [time, setTime] = useState("");
  const [weekday, setWeekday] = useState("");
  const [weekend, setWeekend] = useState("");
  const [sunday, setSunday] = useState("");
  const [effort, setEffort] = useState("");

  useEffect(() => {
    (async () => {
      const { data } = await sb.rpc("apply_form_meta", { p_token: token });
      setMeta((data ?? { valid: false }) as Meta);
    })();
  }, [sb, token]);

  async function submit() {
    setErr("");
    if (!name.trim()) { setErr("お名前を入れてください。"); return; }
    setBusy(true);
    const { error } = await sb.rpc("submit_application", {
      p_token: token,
      p_payload: {
        name: name.trim(), store_id: storeId || null, source_id: sourceId || null,
        contact: contact || null, age: age || null,
        answers: { week, time, weekday, weekend, sunday, effort },
      },
    });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "") || "送信できませんでした。"); return; }
    setDone(true);
  }

  const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder-white/35 outline-none focus:border-white/40";
  const label = "block text-xs text-white/60 mb-1";

  if (meta === null) return <p className="text-white/70">読み込み中…</p>;
  if (!meta.valid) return (
    <div className="rounded-2xl border border-white/15 bg-black/35 p-5 text-center">
      <p className="text-white/85">この応募URLは使えません。</p>
      <p className="mt-1 text-sm text-white/55">期限切れ・停止・上限に達した可能性があります。面接官にお問い合わせください。</p>
    </div>
  );
  if (done) return (
    <div className="rounded-2xl border border-white/15 bg-black/35 p-6 text-center">
      <p className="text-xl font-black text-white">ご回答ありがとうございました</p>
      <p className="mt-2 text-sm text-white/70">面接でお会いできるのを楽しみにしています。</p>
    </div>
  );

  return (
    <div className="space-y-3">
      {meta.label && <p className="text-sm text-white/60">{meta.label}</p>}
      <div><label className={label}>お名前</label><input value={name} onChange={(e) => setName(e.target.value)} className={field} placeholder="山田 太郎" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={label}>年齢</label><input value={age} onChange={(e) => setAge(e.target.value)} inputMode="numeric" className={field} placeholder="例）20" /></div>
        <div><label className={label}>応募店舗</label>
          <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className={field}>
            <option value="">選択してください</option>
            {(meta.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </div>
      <div><label className={label}>どこで知りましたか（応募の入口）</label>
        <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className={field}>
          <option value="">選択してください</option>
          {(meta.sources ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div><label className={label}>連絡先（電話 / LINE など）</label><input value={contact} onChange={(e) => setContact(e.target.value)} className={field} placeholder="ご連絡のつく方法" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={label}>週何回入れますか？</label>
          <select value={week} onChange={(e) => setWeek(e.target.value)} className={field}><option value="">選択</option>{WEEK.map((w) => <option key={w}>{w}</option>)}</select></div>
        <div><label className={label}>どの時間帯で働きたいですか？</label>
          <select value={time} onChange={(e) => setTime(e.target.value)} className={field}><option value="">選択</option>{TIME.map((t) => <option key={t}>{t}</option>)}</select></div>
      </div>
      <div><label className={label}>希望の時間帯（平日）</label><input value={weekday} onChange={(e) => setWeekday(e.target.value)} className={field} placeholder="例）17:00〜22:00" /></div>
      <div><label className={label}>希望の時間帯（土日祝）</label><input value={weekend} onChange={(e) => setWeekend(e.target.value)} className={field} placeholder="例）11:00〜23:00" /></div>
      <div><label className={label}>日曜日に固定の予定はありますか？</label>
        <select value={sunday} onChange={(e) => setSunday(e.target.value)} className={field}><option value="">選択</option>{SUNDAY.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div><label className={label}>今まで頑張ってきたことがあったら教えてください</label>
        <textarea value={effort} onChange={(e) => setEffort(e.target.value)} className={`${field} min-h-[72px]`} placeholder="部活・勉強・仕事・趣味など、なんでもどうぞ" /></div>

      {err && <p className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{err}</p>}
      <button type="button" onClick={submit} disabled={busy}
        className="w-full rounded-xl bg-white px-4 py-3 text-sm font-black text-black hover:bg-white/90 disabled:opacity-60">
        {busy ? "送信中…" : "送信する"}
      </button>
    </div>
  );
}
