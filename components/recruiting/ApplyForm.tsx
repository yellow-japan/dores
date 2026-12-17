"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { TYPE_CHECK_VERSION } from "@/lib/type-check";
import TypeCheckSection from "@/components/recruiting/TypeCheckSection";

// 応募アンケート（ログインなし）。面接官が作った有効URLでだけ答えられる。書き込みは関数経由だけ。
type Meta = { valid: boolean; label?: string; stores?: { id: string; name: string }[]; sources?: { id: string; name: string }[]; type_check?: boolean };

const WEEK = ["週1", "週2、3", "週3以上"];
const YESNO = ["はい", "いいえ"];
const SUNDAY = ["ない", "ときどきある", "毎週ある"];

// 端末ごとのランダムID（連打対策用。個人情報ではない。保存できない端末でも送信は可）。
function deviceId(): string | null {
  try {
    const k = "dores_apply_device";
    let v = localStorage.getItem(k);
    if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v); }
    return v;
  } catch {
    return null;
  }
}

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
  const [morning, setMorning] = useState("");   // 10時から出勤できる日はあるか
  const [night, setNight] = useState("");       // 23時半まで入れる日はあるか
  const [sunday, setSunday] = useState("");
  const [effort, setEffort] = useState("");
  const [tcPicks, setTcPicks] = useState<Record<string, string>>({});
  const [tcDone, setTcDone] = useState(false);
  const [tcDur, setTcDur] = useState(0);

  useEffect(() => {
    (async () => {
      const { data } = await sb.rpc("apply_form_meta", { p_token: token });
      setMeta((data ?? { valid: false }) as Meta);
    })();
  }, [sb, token]);

  async function submit() {
    setErr("");
    if (!name.trim()) { setErr("お名前を入れてください。"); return; }
    if (meta?.type_check && !tcDone) { setErr("「あなたについて」の20問すべてにお答えください。"); return; }
    setBusy(true);
    try {
      const answers: Record<string, unknown> = { week, morning, night, sunday, effort };
      if (meta?.type_check) answers.type_check = { version: TYPE_CHECK_VERSION, picks: tcPicks, durationSec: tcDur };
      const res = await fetch("/api/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          device: deviceId(),
          payload: {
            name: name.trim(), store_id: storeId || null, source_id: sourceId || null,
            contact: contact || null, age: age || null,
            answers,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(json?.error || "送信できませんでした。"); return; }
      setDone(true);
    } catch {
      setErr("送信できませんでした。通信をご確認ください。");
    } finally {
      setBusy(false);
    }
  }

  const field = "w-full rounded-lg border border-black/25 bg-white/85 px-3 py-2 text-sm text-black placeholder-black/40 outline-none focus:border-black/60";
  const label = "block text-xs text-black/60 mb-1";

  if (meta === null) return <p className="text-black/70">読み込み中…</p>;
  if (!meta.valid) return (
    <div className="rounded-2xl border border-black/15 bg-amber-100/55 p-5 text-center">
      <p className="text-black">この応募URLは使えません。</p>
      <p className="mt-1 text-sm text-black/60">受付終了・期限切れ・停止の可能性があります。面接官にお問い合わせください。</p>
    </div>
  );
  if (done) return (
    <div className="rounded-2xl border border-black/15 bg-amber-100/55 p-6 text-center">
      <p className="text-xl font-black text-black">ご回答ありがとうございました</p>
      <p className="mt-2 text-sm text-black/70">Zoomの画面をオンにしてお待ちください。</p>
    </div>
  );

  return (
    <div className="space-y-3">
      {meta.label && <p className="text-sm text-black/60">{meta.label}</p>}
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
      <div><label className={label}>週何回入れますか？</label>
        <select value={week} onChange={(e) => setWeek(e.target.value)} className={field}><option value="">選択</option>{WEEK.map((w) => <option key={w}>{w}</option>)}</select></div>
      <div><label className={label}>10時から出勤可能の日はありますか？</label>
        <select value={morning} onChange={(e) => setMorning(e.target.value)} className={field}><option value="">選択</option>{YESNO.map((y) => <option key={y}>{y}</option>)}</select></div>
      <div><label className={label}>23時半まで入れる日はありますか？</label>
        <select value={night} onChange={(e) => setNight(e.target.value)} className={field}><option value="">選択</option>{YESNO.map((y) => <option key={y}>{y}</option>)}</select></div>
      <div><label className={label}>日曜日に固定の予定はありますか？</label>
        <select value={sunday} onChange={(e) => setSunday(e.target.value)} className={field}><option value="">選択</option>{SUNDAY.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div><label className={label}>今まで頑張ってきたことがあったら教えてください</label>
        <textarea value={effort} onChange={(e) => setEffort(e.target.value)} className={`${field} min-h-[72px]`} placeholder="部活・勉強・仕事・趣味など、なんでもどうぞ" /></div>

      {meta.type_check && <TypeCheckSection onChange={(p, all, dur) => { setTcPicks(p); setTcDone(all); setTcDur(dur); }} />}

      {err && <p className="rounded-lg bg-rose-600/90 px-3 py-2 text-sm text-white">{err}</p>}
      <button type="button" onClick={submit} disabled={busy}
        className="w-full rounded-xl bg-black px-4 py-3 text-sm font-black text-white hover:bg-black/85 disabled:opacity-60">
        {busy ? "送信中…" : "送信する"}
      </button>
    </div>
  );
}
