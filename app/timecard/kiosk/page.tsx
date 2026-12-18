"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const TOKEN_KEY = "dores_timecard_token";
type Member = { person_id: string; name: string; has_shift: boolean };
type Kind = "in" | "break_in" | "break_out" | "out";
const ACTIONS: { kind: Kind; label: string; cls: string }[] = [
  { kind: "in", label: "出勤", cls: "bg-emerald-500 hover:bg-emerald-400" },
  { kind: "break_in", label: "休憩に入る", cls: "bg-amber-500 hover:bg-amber-400" },
  { kind: "break_out", label: "休憩から戻る", cls: "bg-sky-500 hover:bg-sky-400" },
  { kind: "out", label: "退勤", cls: "bg-rose-500 hover:bg-rose-400" },
];
const KIND_LABEL: Record<Kind, string> = { in: "出勤", break_in: "休憩に入る", break_out: "休憩から戻る", out: "退勤" };

export default function TimecardKiosk() {
  const sb = createClient();
  const [token, setToken] = useState<string | null>(null);
  const [inputToken, setInputToken] = useState("");
  const [roster, setRoster] = useState<Member[] | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<Member | null>(null);
  const [pin, setPin] = useState("");
  const [done, setDone] = useState<{ name: string; kind: Kind; at: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { try { setToken(localStorage.getItem(TOKEN_KEY)); } catch { /* private mode */ } }, []);

  const loadRoster = useCallback(async (t: string) => {
    const { data, error } = await sb.rpc("timecard_roster", { p_token: t });
    if (error) { setErr("この端末は使えません。店長に設定し直してもらってください。"); setRoster(null); }
    else { setErr(""); setRoster((data ?? []) as Member[]); }
  }, [sb]);

  useEffect(() => { if (token) loadRoster(token); }, [token, loadRoster]);

  function saveToken(t: string) {
    const v = t.trim(); if (!v) return;
    try { localStorage.setItem(TOKEN_KEY, v); } catch { /* ignore */ }
    setToken(v);
  }
  function back() { setSel(null); setPin(""); }
  async function punch(kind: Kind) {
    if (!token || !sel || pin.length !== 4) return;
    setBusy(true); setErr("");
    const { data, error } = await sb.rpc("timecard_punch", { p_token: token, p_person: sel.person_id, p_pin: pin, p_kind: kind });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^.*:\s*/, "")); setPin(""); return; }
    const d = data as { name: string; at: string };
    setDone({ name: d.name, kind, at: d.at });
    back();
    setTimeout(() => setDone(null), 3500);
  }

  // 端末がまだ設定されていない
  if (!token) {
    return (
      <Shell>
        <div className="mx-auto max-w-md space-y-4 text-center">
          <h1 className="text-2xl font-black text-white">タイムカード</h1>
          <p className="text-white/70">この端末はまだ設定されていません。店長に「この端末をタイムカードにする」を押してもらうか、鍵を貼り付けてください。</p>
          <input value={inputToken} onChange={(e) => setInputToken(e.target.value)} placeholder="端末の鍵" className="w-full rounded-xl border border-white/20 bg-black/40 px-4 py-3 text-center text-white" />
          <button onClick={() => saveToken(inputToken)} className="w-full rounded-xl bg-amber-400 px-4 py-3 text-lg font-black text-black">この端末をタイムカードにする</button>
        </div>
      </Shell>
    );
  }

  // 打刻の確認（数秒だけ大きく）
  if (done) {
    return (
      <Shell>
        <div className="text-center">
          <p className="text-3xl font-bold text-white/80">{done.name} さん</p>
          <p className="mt-3 text-6xl font-black text-emerald-300">{KIND_LABEL[done.kind]}</p>
          <p className="mt-3 text-5xl font-black text-white">{done.at}</p>
          <p className="mt-6 text-white/50">お疲れさまです</p>
        </div>
      </Shell>
    );
  }

  // 暗証番号＋打刻
  if (sel) {
    return (
      <Shell>
        <div className="mx-auto max-w-lg">
          <button onClick={back} className="mb-3 text-white/60">‹ もどる</button>
          <p className="text-center text-2xl font-black text-white">{sel.name} さん</p>
          <p className="mt-1 text-center text-white/60">4桁の暗証番号を入れてください</p>
          <div className="mt-3 flex justify-center gap-2">
            {[0, 1, 2, 3].map((i) => <span key={i} className={`h-5 w-5 rounded-full ${i < pin.length ? "bg-amber-300" : "bg-white/20"}`} />)}
          </div>
          <div className="mx-auto mt-4 grid max-w-xs grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => (
              <button key={n} onClick={() => setPin((p) => (p + n).slice(0, 4))} className="rounded-xl bg-white/10 py-4 text-2xl font-bold text-white hover:bg-white/20">{n}</button>
            ))}
            <button onClick={() => setPin("")} className="rounded-xl bg-white/5 py-4 text-sm text-white/70">消す</button>
            <button onClick={() => setPin((p) => (p + "0").slice(0, 4))} className="rounded-xl bg-white/10 py-4 text-2xl font-bold text-white hover:bg-white/20">0</button>
            <button onClick={() => setPin((p) => p.slice(0, -1))} className="rounded-xl bg-white/5 py-4 text-sm text-white/70">←</button>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2">
            {ACTIONS.map((a) => (
              <button key={a.kind} disabled={pin.length !== 4 || busy} onClick={() => punch(a.kind)}
                className={`rounded-2xl py-5 text-xl font-black text-white disabled:opacity-40 ${a.cls}`}>{a.label}</button>
            ))}
          </div>
          {err && <p className="mt-3 text-center text-rose-300">{err}</p>}
        </div>
      </Shell>
    );
  }

  // 名前をえらぶ
  return (
    <Shell>
      <div className="mx-auto max-w-3xl">
        <p className="mb-3 text-center text-xl font-bold text-white">名前をえらんでください</p>
        {err && <p className="mb-3 text-center text-rose-300">{err}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {(roster ?? []).map((m) => (
            <button key={m.person_id} onClick={() => { setSel(m); setPin(""); setErr(""); }}
              className={`rounded-2xl border px-3 py-5 text-lg font-bold ${m.has_shift ? "border-emerald-400/50 bg-emerald-500/15 text-white" : "border-white/15 bg-white/5 text-white/80"}`}>
              {m.name}{m.has_shift && <span className="ml-1 text-[11px] font-normal text-emerald-300">今日</span>}
            </button>
          ))}
          {roster && roster.length === 0 && <p className="col-span-full text-center text-white/60">この店の人がいません。</p>}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center bg-neutral-950 p-5">{children}</div>;
}
