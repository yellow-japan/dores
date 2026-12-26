"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// お店の iPad の打刻画面の中身（ログイン不要・端末の鍵で認証）。app/timecard/kiosk/page.tsx が読む。デザイン「DO'reS タイムカード（iPad）」①。
//  名前 → 4けたの暗証番号 → 出勤／休憩／退勤 → 終わりの画面（3秒で最初へ）。
//  Wi‑Fi が切れたら、打刻を iPad（localStorage）にためて、つながったら古い順に送る（暗証番号はためない）。
const TOKEN_KEY = "dores_timecard_token";
const QUEUE_KEY = "dores_timecard_queue";
const ROSTER_KEY = "dores_timecard_roster";
const STORE_KEY = "dores_timecard_store";

type Kind = "in" | "break_in" | "break_out" | "out";
type Status = "yet" | "work" | "break" | "done";
type Member = {
  person_id: string; name: string; has_shift: boolean; shift_start: number | null; shift_end: number | null;
  status: Status; last_kind: Kind | null; last_at: string | null; is_helper: boolean; home_store: string | null;
};
type Helper = { person_id: string; name: string; home_store: string; has_shift: boolean; shift_start: number | null; shift_end: number | null };
type Sel = { person_id: string; name: string; shift: string | null; shiftStart: number | null; help: boolean; home: string | null };
type Queued = { person_id: string; name: string; kind: Kind; device_at: string; client_id: string };
type Screen = "list" | "search" | "pin" | "act" | "done";

const KIND_LABEL: Record<Kind, string> = { in: "出勤", break_in: "休憩に入る", break_out: "休憩から戻る", out: "退勤" };
const STATUS: Record<Status, { label: string; fg: string; bg: string }> = {
  yet: { label: "まだ", fg: "#FFFFFF", bg: "#5E5E5E" },
  work: { label: "勤務中", fg: "#FFFFFF", bg: "#DB6010" },
  break: { label: "休憩中", fg: "#1A1A1A", bg: "#F3D2B0" },
  done: { label: "退勤", fg: "#333333", bg: "#EFE0D0" },
};
const NEXT_STATUS: Record<Kind, Status> = { in: "work", break_in: "break", break_out: "work", out: "done" };
const DONE_NOTE: Record<Kind, string> = { in: "今日もよろしくお願いします", break_in: "ゆっくり休んでください", break_out: "おかえりなさい", out: "おつかれさまでした！" };

const hm = (m: number | null) => (m == null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
const shiftText = (s: number | null, e: number | null) => (s == null ? null : `${hm(s)}〜${hm(e)}`);
// 営業日（朝5時くぎり）の0時からの分（iPad の時計）
function nowMin(d = new Date()) { const h = d.getHours(), m = d.getMinutes(); return (h < 5 ? h + 24 : h) * 60 + m; }
function diffText(start: number | null) {
  if (start == null) return "今日はこの店のシフトがありません。打刻すると、店長に「シフトのない打刻」として知らせます。";
  const d = nowMin() - start;
  return d < 0 ? `シフトより${-d}分早い出勤です` : d > 0 ? `シフトより${d}分おそい出勤です` : "シフトどおりです";
}
const read = <T,>(k: string, fb: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : fb; } catch { return fb; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
// サーバーに届かなかった（Wi‑Fi 切れ）か。Postgres のエラーには code が付く。
const isNetErr = (e: { message?: string; code?: string } | null) =>
  !!e && ((typeof navigator !== "undefined" && !navigator.onLine) || (!e.code && /fetch|network|load failed|timeout/i.test(e.message ?? "")));
const cleanMsg = (m: string) => m.replace(/^.*:\s*/, "");
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

const C = { bg: "#FFEEDB", card: "#FFF8F0", accent: "#DB6010", accentDark: "#A6470A", text: "#1A1A1A", sub: "#5E5E5E", line: "rgba(91,41,8,0.14)" };
const serif = "'EB Garamond', 'Shippori Mincho', serif";

export default function TimecardKiosk() {
  const sb = useMemo(() => createClient(), []);
  // このコンポーネントはブラウザだけで描く（page.tsx が ssr:false で読む）ので、最初から localStorage を読める
  const [token, setToken] = useState<string | null>(() => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } });
  const [inputToken, setInputToken] = useState("");
  const [storeName, setStoreName] = useState(() => read<string>(STORE_KEY, ""));
  const [roster, setRoster] = useState<Member[]>(() => read<Member[]>(ROSTER_KEY, []));
  const [online, setOnline] = useState(() => navigator.onLine);
  const [queue, setQueue] = useState<Queued[]>(() => read<Queued[]>(QUEUE_KEY, []));
  const [screen, setScreen] = useState<Screen>("list");
  const [sel, setSel] = useState<Sel | null>(null);
  const [pin, setPin] = useState("");
  const [hint, setHint] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ name: string; kind: Kind; at: string; note: string; offline: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const [helpers, setHelpers] = useState<Helper[] | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());
  const flushing = useRef(false);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 時計
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10_000); return () => clearInterval(t); }, []);

  const saveQueue = useCallback((q: Queued[]) => { setQueue(q); write(QUEUE_KEY, q); }, []);

  const loadRoster = useCallback(async (t: string) => {
    const [{ data, error }, st] = await Promise.all([sb.rpc("timecard_roster", { p_token: t }), sb.rpc("timecard_device_store", { p_token: t })]);
    if (error) {
      if (isNetErr(error)) { setOnline(false); return; }
      setErr("この端末は使えません。店長に設定し直してもらってください。"); return;
    }
    setOnline(true); setErr("");
    const rows = (data ?? []) as Member[];
    setRoster(rows); write(ROSTER_KEY, rows);
    if (typeof st.data === "string") { setStoreName(st.data); write(STORE_KEY, st.data); }
  }, [sb]);

  // ためた打刻を古い順に送る（同じ番号はサーバーが2回入れない）
  const flush = useCallback(async () => {
    if (!token || flushing.current) return;
    flushing.current = true;
    try {
      let q = read<Queued[]>(QUEUE_KEY, []);
      while (q.length > 0) {
        const x = q[0];
        const { error } = await sb.rpc("timecard_punch_offline", { p_token: token, p_person: x.person_id, p_kind: x.kind, p_device_at: x.device_at, p_client_id: x.client_id });
        // サーバーに届かない・エラーのときは消さずに次の機会へ（打刻をなくさない）
        if (error) { if (isNetErr(error)) setOnline(false); break; }
        // ok・dup・pending（店長の確認待ち）・rejected は、サーバーが受け取ったので iPad からは消す
        q = q.slice(1); saveQueue(q);
      }
      if (q.length === 0) setOnline(true);
    } finally { flushing.current = false; }
  }, [sb, token, saveQueue]);

  useEffect(() => {
    if (!token) return;
    const tick = () => { loadRoster(token).then(flush); };
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 60_000);
    const on = () => { setOnline(true); loadRoster(token).then(flush); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { clearTimeout(first); clearInterval(t); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [token, loadRoster, flush]);

  // ヘルプの人をさがす（2文字から）
  useEffect(() => {
    if (screen !== "search" || !token) return;
    const qq = query.trim();
    if (qq.length < 2) return;
    const t = setTimeout(async () => {
      const { data, error } = await sb.rpc("timecard_search_helper", { p_token: token, p_query: qq });
      if (error) { if (isNetErr(error)) setOnline(false); setHelpers([]); return; }
      setHelpers((data ?? []) as Helper[]);
    }, 300);
    return () => clearTimeout(t);
  }, [query, screen, token, sb]);

  function home() {
    if (doneTimer.current) clearTimeout(doneTimer.current);
    setScreen("list"); setSel(null); setPin(""); setErr(""); setHint(""); setDone(null); setQuery(""); setHelpers(null);
  }
  function pick(s: Sel) {
    setSel(s); setPin(""); setErr("");
    if (!online) { setHint(diffText(s.shiftStart)); setScreen("act"); return; } // オフライン中は名前を押すだけ（印付き・店長が確認）
    setScreen("pin");
  }
  async function pressKey(v: string) {
    if (busy || !sel || !token) return;
    if (v === "del") { setPin((p) => p.slice(0, -1)); return; }
    if (v === "clr") { setPin(""); return; }
    const np = (pin + v).slice(0, 4);
    setPin(np);
    if (np.length < 4) return;
    setBusy(true); setErr("");
    const { data, error } = await sb.rpc("timecard_check_pin", { p_token: token, p_person: sel.person_id, p_pin: np });
    setBusy(false);
    if (error) {
      if (isNetErr(error)) { setOnline(false); setHint(diffText(sel.shiftStart)); setPin(""); setScreen("act"); return; }
      setErr(cleanMsg(error.message)); setPin(""); return;
    }
    const d = data as { ok: boolean; error?: string; hint?: string; shift?: string | null };
    if (!d.ok) { setErr(d.error ?? "暗証番号がちがいます"); setPin(""); return; }
    setHint(d.hint ?? ""); if (d.shift) setSel({ ...sel, shift: d.shift });
    setScreen("act");
  }
  function finish(name: string, kind: Kind, at: string, note: string, offline: boolean) {
    setDone({ name, kind, at, note, offline }); setScreen("done"); setPin("");
    if (doneTimer.current) clearTimeout(doneTimer.current);
    doneTimer.current = setTimeout(home, 3000);
  }
  function enqueue(kind: Kind) {
    if (!sel) return;
    const t = new Date();
    saveQueue([...read<Queued[]>(QUEUE_KEY, []), { person_id: sel.person_id, name: sel.name, kind, device_at: t.toISOString(), client_id: newId() }]);
    // 画面の状態だけ先に進める（送るのはつながってから）
    setRoster((rs) => rs.map((m) => m.person_id === sel.person_id ? { ...m, status: NEXT_STATUS[kind], last_kind: kind, last_at: hm(nowMin(t) % 1440) } : m));
    finish(sel.name, kind, hm(nowMin(t) % 1440), kind === "in" ? diffText(sel.shiftStart) : DONE_NOTE[kind], true);
  }
  async function act(kind: Kind) {
    if (!sel || !token || busy) return;
    if (!online || pin.length !== 4) { enqueue(kind); return; }
    setBusy(true); setErr("");
    const { data, error } = await sb.rpc("timecard_punch", { p_token: token, p_person: sel.person_id, p_pin: pin, p_kind: kind });
    setBusy(false);
    if (error) {
      if (isNetErr(error)) { setOnline(false); enqueue(kind); return; }
      setErr(cleanMsg(error.message)); return;
    }
    const d = data as { ok: boolean; error?: string; name?: string; at?: string; hint?: string | null };
    if (!d.ok) { setErr(d.error ?? "打刻できませんでした"); setPin(""); setScreen("pin"); return; }
    finish(d.name ?? sel.name, kind, d.at ?? "", kind === "in" && d.hint ? `${d.hint.replace(/です$/, "")}。${DONE_NOTE.in}` : DONE_NOTE[kind], false);
    loadRoster(token);
  }
  function saveToken(t: string) {
    const v = t.trim(); if (!v) return;
    try { localStorage.setItem(TOKEN_KEY, v); } catch { /* ignore */ }
    setToken(v);
  }

  // 端末がまだ設定されていない
  if (!token) {
    return (
      <Shell>
        <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6 text-center">
          <h1 className="text-3xl font-semibold" style={{ fontFamily: serif }}>タイムカード</h1>
          <p style={{ color: C.sub }}>この端末はまだ設定されていません。店長に「このiPadを打刻画面にする」を押してもらうか、端末の鍵を貼り付けてください。</p>
          <input value={inputToken} onChange={(e) => setInputToken(e.target.value)} placeholder="端末の鍵" className="min-h-14 w-full rounded-2xl border px-4 text-center text-lg" style={{ background: C.card, borderColor: C.accent }} />
          <button onClick={() => saveToken(inputToken)} className="min-h-20 w-full rounded-2xl text-xl font-bold text-white" style={{ background: C.accent }}>この端末をタイムカードにする</button>
        </div>
      </Shell>
    );
  }

  const cnt = (s: Status) => roster.filter((m) => m.status === s).length;
  const yet = roster.filter((m) => m.status === "yet" && m.has_shift).length;
  const nm = nowMin(now);
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const dateText = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short" }).format(now).replace(/\((.)\)/, "（$1）");
  const shownHelpers = query.trim().length < 2 ? null : helpers;
  const memberSel = (m: Member): Sel => ({ person_id: m.person_id, name: m.name, shift: shiftText(m.shift_start, m.shift_end), shiftStart: m.shift_start, help: m.is_helper, home: m.home_store });

  return (
    <Shell>
      <div className="flex min-h-dvh flex-col md:h-dvh md:flex-row">
        {/* 左の列：店名・つながり・時計・今日の出勤 */}
        <aside className="flex flex-none flex-col gap-4 border-b p-5 md:w-[340px] md:gap-5 md:border-b-0 md:border-r md:px-8 md:py-9" style={{ background: C.card, borderColor: "rgba(91,41,8,0.12)" }}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[15px] font-bold">{storeName || "タイムカード"}</span>
            <span className="rounded-full px-3 py-1 text-[13px] font-bold" style={online ? { color: "#4E6B2E", background: "#E6EBD2" } : { color: "#7E3507", background: "#FBDDC0" }}>
              {online ? "つながっています" : "オフライン"}
            </span>
          </div>
          <div className="flex items-end justify-between gap-4 md:mt-6 md:flex-col md:items-start md:gap-0.5">
            <span className="text-base" style={{ color: C.sub }}>{dateText}</span>
            <span className="text-6xl font-semibold leading-none tracking-wide md:text-[92px]" style={{ fontFamily: serif }}>{clock}</span>
          </div>
          <span className="hidden text-[15px] leading-relaxed md:block" style={{ color: "#333" }}>名前を押して、暗証番号を入れてください。</span>
          {(!online || queue.length > 0) && (
            <div className="flex flex-col gap-1 rounded-2xl px-4 py-3.5" style={{ background: "#FBDDC0" }}>
              <span className="text-[15px] font-bold" style={{ color: "#7E3507" }}>{online ? "ためた打刻を送っています" : "Wi‑Fi が切れています"}</span>
              <span className="text-[13px] leading-relaxed" style={{ color: "#333" }}>打刻は iPad にためています（{queue.length}件）。つながったら自動で送ります。押した時刻のまま記録されます。</span>
            </div>
          )}
          <div className="flex flex-col gap-2.5 md:mt-auto">
            <span className="text-[13px]" style={{ color: C.sub }}>今日の出勤</span>
            <div className="grid grid-cols-3 gap-2">
              {[["勤務中", cnt("work")], ["休憩中", cnt("break")], ["まだ", yet]].map(([l, n]) => (
                <div key={l as string} className="flex flex-col rounded-xl p-2.5" style={{ background: C.bg }}>
                  <span className="text-2xl font-bold">{n}</span><span className="text-xs" style={{ color: C.sub }}>{l}</span>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* 右：画面ごと */}
        <main className="relative flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5 md:px-9 md:py-8">
          {screen === "list" && (
            <>
              <div className="flex items-center justify-between gap-3">
                <h1 className="m-0 text-3xl font-semibold tracking-wider md:text-[34px]" style={{ fontFamily: serif }}>今日の人</h1>
                <button onClick={() => { setScreen("search"); setQuery(""); setHelpers(null); }} disabled={!online}
                  className="flex min-h-[52px] items-center gap-2 rounded-2xl border px-5 text-base font-bold disabled:opacity-40" style={{ borderColor: C.accent, color: C.accentDark }}>
                  <SearchIcon color={C.accentDark} />ヘルプの人をさがす
                </button>
              </div>
              {err && <p className="font-bold" style={{ color: "#A32018" }}>{err}</p>}
              <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-3">
                {roster.map((m) => {
                  const st = STATUS[m.status] ?? STATUS.yet;
                  const late = m.status === "yet" && m.shift_start != null && nm > m.shift_start;
                  const sub = m.last_kind && m.last_at ? `${m.last_at} ${KIND_LABEL[m.last_kind]}` : late ? "シフトの時間をすぎています" : "まだ打刻していません";
                  return (
                    <button key={m.person_id} onClick={() => pick(memberSel(m))}
                      className="flex min-h-[116px] flex-col justify-between rounded-[18px] border p-4 text-left" style={{ borderColor: C.line, background: C.card, boxShadow: "0 8px 22px rgba(91,41,8,0.06)" }}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[22px] font-bold leading-tight">{m.name}</span>
                        <span className="whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ color: st.fg, background: st.bg }}>{st.label}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[15px]" style={{ color: "#333" }}>{m.has_shift ? `シフト ${shiftText(m.shift_start, m.shift_end)}` : "シフトなし"}</span>
                        <span className="text-xs" style={{ color: late && !m.last_kind ? "#A32018" : C.sub }}>{m.is_helper ? `ヘルプ（${m.home_store ?? "ほかの店"}）・` : ""}{sub}</span>
                      </div>
                    </button>
                  );
                })}
                {roster.length === 0 && <p className="col-span-full py-10 text-center" style={{ color: C.sub }}>{online ? "この店の人がいません。" : "名簿を読めません。つながるまでお待ちください。"}</p>}
              </div>
            </>
          )}

          {screen === "search" && (
            <>
              <div className="flex items-center gap-3.5">
                <BackBtn onClick={home}>‹ もどる</BackBtn>
                <h1 className="m-0 text-3xl font-semibold tracking-wider" style={{ fontFamily: serif }}>ヘルプの人をさがす</h1>
              </div>
              <label className="flex min-h-16 items-center gap-3 rounded-2xl border-2 px-4" style={{ background: C.card, borderColor: C.accent }}>
                <SearchIcon color={C.sub} size={22} />
                <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} aria-label="名前でさがす" placeholder="ニックネーム" className="flex-1 border-0 bg-transparent text-[22px] outline-none" />
              </label>
              <span className="text-sm" style={{ color: C.sub }}>会社のほかの店の人が出ます。ニックネームの最初の2文字くらいで探せます。</span>
              <div className="flex flex-col gap-2.5">
                {(shownHelpers ?? []).map((h) => (
                  <button key={h.person_id} onClick={() => pick({ person_id: h.person_id, name: h.name, shift: shiftText(h.shift_start, h.shift_end), shiftStart: h.shift_start, help: true, home: h.home_store })}
                    className="flex min-h-[76px] items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left" style={{ borderColor: C.line, background: C.card }}>
                    <span className="flex flex-col gap-0.5"><span className="text-xl font-bold">{h.name}</span><span className="text-sm" style={{ color: C.sub }}>{h.home_store}</span></span>
                    <span className="text-right text-sm font-bold" style={{ color: C.accentDark }}>{h.has_shift ? `今日 ${storeName || "この店"}でシフトあり` : "シフトなし（打刻すると店長に知らせます）"}</span>
                  </button>
                ))}
                {shownHelpers && shownHelpers.length === 0 && <p style={{ color: C.sub }}>見つかりません。</p>}
              </div>
            </>
          )}

          {screen === "pin" && sel && (
            <div className="flex flex-1 flex-col items-stretch gap-8 md:flex-row md:items-center md:gap-9">
              <div className="flex flex-1 flex-col gap-3.5">
                <BackBtn onClick={home}>‹ 名前をえらびなおす</BackBtn>
                <span className="text-4xl font-bold md:text-[44px]">{sel.name}さん</span>
                <span className="text-lg" style={{ color: "#333" }}>{sel.shift ? `今日のシフト ${sel.shift}` : "今日のシフトなし"}</span>
                {sel.help && <span className="self-start rounded-full px-3 py-1 text-sm font-bold text-white" style={{ background: "#5B2908" }}>ヘルプ（{sel.home ?? "ほかの店"}から）</span>}
                <span className="mt-2.5 text-base" style={{ color: C.sub }}>暗証番号（4けた）</span>
                <div className="flex gap-3" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => <span key={i} className="h-[26px] w-[26px] rounded-full border-2" style={{ borderColor: C.accent, background: i < pin.length ? C.accent : "transparent" }} />)}
                </div>
                {err && <p className="font-bold" style={{ color: "#A32018" }}>{err}</p>}
              </div>
              <div className="mx-auto grid w-full max-w-[360px] grid-cols-3 gap-3">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", "clr", "0", "del"].map((v) => (
                  <button key={v} onClick={() => pressKey(v)} disabled={busy} aria-label={v === "del" ? "1文字消す" : v === "clr" ? "全部消す" : v}
                    className="h-[86px] rounded-[20px] border text-3xl font-semibold disabled:opacity-50" style={{ borderColor: C.line, background: v === "del" || v === "clr" ? "#FBDDC0" : C.card }}>
                    {v === "del" ? "⌫" : v === "clr" ? "C" : v}
                  </button>
                ))}
              </div>
            </div>
          )}

          {screen === "act" && sel && (
            <div className="flex flex-1 flex-col gap-5">
              <div className="flex items-end justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-4xl font-bold">{sel.name}さん</span>
                  <span className="text-lg" style={{ color: "#333" }}>{sel.shift ? `今日のシフト ${sel.shift}` : "今日のシフトなし"}</span>
                </div>
                <BackBtn onClick={home}>やめる</BackBtn>
              </div>
              <div className="rounded-2xl border px-4 py-3.5 text-[17px] leading-relaxed" style={{ background: C.card, borderColor: C.line }}>
                {hint}
                {!online && <span className="mt-1 block text-[15px] font-bold" style={{ color: "#7E3507" }}>Wi‑Fi が切れているので、暗証番号なしで打刻します（印が付き、あとで店長が確かめます）。</span>}
              </div>
              {err && <p className="font-bold" style={{ color: "#A32018" }}>{err}</p>}
              <div className="grid flex-1 grid-cols-2 gap-4" style={{ gridAutoRows: "minmax(96px, 1fr)" }}>
                <ActBtn onClick={() => act("in")} disabled={busy} style={{ background: C.accent, color: "#fff", border: 0, fontSize: 34 }}>出勤</ActBtn>
                <ActBtn onClick={() => act("break_in")} disabled={busy} style={{ background: "#F3D2B0", fontSize: 30 }}>休憩に入る</ActBtn>
                <ActBtn onClick={() => act("break_out")} disabled={busy} style={{ background: "#FBDDC0", fontSize: 30 }}>休憩から戻る</ActBtn>
                <ActBtn onClick={() => act("out")} disabled={busy} style={{ background: C.text, color: "#fff", border: 0, fontSize: 34 }}>退勤</ActBtn>
              </div>
            </div>
          )}

          {screen === "done" && done && (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
              <span className="flex h-[110px] w-[110px] items-center justify-center rounded-full" style={{ background: C.accent }}>
                <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
              </span>
              <span className="text-4xl font-bold md:text-[46px]">{done.name}さん　{KIND_LABEL[done.kind]}</span>
              <span className="text-6xl font-semibold" style={{ fontFamily: serif }}>{done.at}</span>
              <span className="text-xl" style={{ color: "#333" }}>{done.note}</span>
              {done.offline && <span className="text-[15px] font-bold" style={{ color: "#7E3507" }}>Wi‑Fi が切れているので、あとで送ります</span>}
              <BackBtn onClick={home}>最初の画面へ（3秒でもどります）</BackBtn>
            </div>
          )}
        </main>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh select-none antialiased" style={{ background: C.bg, color: C.text, fontFamily: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Noto Sans JP', sans-serif" }}>
      {children}
    </div>
  );
}
function BackBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="min-h-[52px] self-start whitespace-nowrap rounded-2xl border px-5 text-base font-bold" style={{ borderColor: "rgba(91,41,8,0.2)", background: C.card }}>{children}</button>;
}
function ActBtn({ onClick, disabled, style, children }: { onClick: () => void; disabled: boolean; style: React.CSSProperties; children: React.ReactNode }) {
  return <button onClick={onClick} disabled={disabled} className="min-h-24 rounded-3xl border font-bold disabled:opacity-50" style={{ borderColor: "rgba(91,41,8,0.2)", color: C.text, ...style }}>{children}</button>;
}
function SearchIcon({ color, size = 18 }: { color: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>;
}
