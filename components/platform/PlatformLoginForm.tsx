"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// 運営(dores.app)ログイン：パスワード → 2段階認証（認証アプリ6桁）→（初回は予備コード表示）。
// 認証アプリが使えない時は予備コードで復旧。運営操作はDB側でも aal2/復旧窓 を必須化している。
// skipPassword=true: 既にログイン中（運営ページでMFA未完了）→ パスワードを飛ばしてMFAから。
type Step = "loading" | "password" | "enroll" | "backup" | "challenge" | "recovery";

const inputCls =
  "min-h-[48px] w-full rounded-xl border border-white/15 bg-white/[0.05] px-4 text-base text-white placeholder-white/30 outline-none focus:border-white/40";
const btnCls =
  "min-h-[48px] w-full rounded-xl bg-white text-base font-bold text-black transition hover:bg-white/90 disabled:opacity-60";

async function sha256hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function genBackupCodes(n = 10) {
  const AB = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 紛らわしい文字を除く
  const codes: string[] = [];
  for (let i = 0; i < n; i++) {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    const s = [...b].map((x) => AB[x % AB.length]).join("");
    codes.push(s.slice(0, 4) + "-" + s.slice(4, 8));
  }
  return codes;
}

export default function PlatformLoginForm({ skipPassword = false }: { skipPassword?: boolean }) {
  const [step, setStep] = useState<Step>(skipPassword ? "loading" : "password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [factorId, setFactorId] = useState("");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [backup, setBackup] = useState<string[]>([]);

  const sb = () => createClient();
  const toPlatform = () => (window.location.href = "/platform");

  // 既にログイン中でMFA未完了のときは、パスワードを飛ばしてMFAへ
  useEffect(() => {
    if (!skipPassword) return;
    (async () => {
      setBusy(true);
      try {
        await afterPassword();
      } catch {
        setErr("2段階認証の準備に失敗しました。再読み込みしてください。");
      }
      setBusy(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function afterPassword() {
    const supabase = sb();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === "aal2") return toPlatform();
    if (aal?.nextLevel === "aal2") {
      setStep("challenge"); // 認証アプリは登録済み → 6桁を聞く
      return;
    }
    // 未登録 → 認証アプリを登録
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "authenticator" });
    if (error || !data) {
      setErr("2段階認証の準備に失敗しました。");
      return;
    }
    setFactorId(data.id);
    setQr(data.totp.qr_code);
    setSecret(data.totp.secret);
    setStep("enroll");
  }

  async function onPassword(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const { error } = await sb().auth.signInWithPassword({ email, password });
      if (error) {
        setErr("メールアドレスかパスワードが正しくありません。");
        setBusy(false);
        return;
      }
      await afterPassword();
    } catch {
      setErr("通信に失敗しました。もう一度お試しください。");
    }
    setBusy(false);
  }

  async function onEnrollVerify(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const supabase = sb();
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (error) {
        setErr("コードが正しくありません。認証アプリの数字を確認してください。");
        setBusy(false);
        return;
      }
      // aal2 になったので予備コードを作って保存（ハッシュのみDBへ）
      const codes = genBackupCodes();
      const hashes = await Promise.all(codes.map((c) => sha256hex(c)));
      await supabase.rpc("set_backup_codes", { p_hashes: hashes });
      setBackup(codes);
      setCode("");
      setStep("backup");
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  async function onChallenge(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const supabase = sb();
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const totp = factors?.totp?.[0];
      if (!totp) {
        setErr("認証アプリの登録が見つかりません。");
        setBusy(false);
        return;
      }
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: totp.id, code: code.trim() });
      if (error) {
        setErr("コードが正しくありません。");
        setBusy(false);
        return;
      }
      toPlatform();
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  async function onRecovery(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const hash = await sha256hex(code.trim().toUpperCase());
      const { data, error } = await sb().rpc("redeem_backup_code", { p_code_hash: hash });
      if (error || data !== true) {
        setErr("予備コードが正しくありません。");
        setBusy(false);
        return;
      }
      toPlatform();
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  // ---- 画面 ----
  if (step === "loading") {
    return <p className="py-4 text-center text-sm text-white/60">{err || "準備中…"}</p>;
  }
  if (step === "password") {
    return (
      <form onSubmit={onPassword} className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-white/60">メールアドレス</span>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required className={inputCls} placeholder="you@example.com" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-white/60">パスワード</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={inputCls} placeholder="••••••••" />
        </label>
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="submit" disabled={busy} className={btnCls}>{busy ? "ログイン中…" : "ログイン"}</button>
      </form>
    );
  }

  if (step === "enroll") {
    return (
      <form onSubmit={onEnrollVerify} className="space-y-4">
        <p className="text-sm text-white/70">認証アプリ（Google Authenticator 等）で下のQRを読み取り、表示される6桁を入力してください。</p>
        {qr && (
          <div className="mx-auto w-fit rounded-xl bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="2段階認証のQRコード" width={180} height={180} />
          </div>
        )}
        {secret && <p className="break-all text-center text-xs text-white/40">手入力用キー：{secret}</p>}
        <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required className={inputCls + " text-center tracking-[0.4em]"} placeholder="______" />
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="submit" disabled={busy} className={btnCls}>{busy ? "確認中…" : "登録して進む"}</button>
      </form>
    );
  }

  if (step === "backup") {
    return (
      <div className="space-y-4">
        <p className="text-sm text-white/70">
          <strong className="text-white">予備コード</strong>です。認証アプリが使えない時に使います。
          <br />安全な場所に保管してください（この画面は一度きりです）。
        </p>
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/15 bg-white/[0.04] p-3">
          {backup.map((c) => (
            <code key={c} className="text-center text-sm tracking-widest text-white">{c}</code>
          ))}
        </div>
        <button onClick={toPlatform} className={btnCls}>保存しました → 運営ホームへ</button>
      </div>
    );
  }

  if (step === "challenge") {
    return (
      <form onSubmit={onChallenge} className="space-y-4">
        <p className="text-sm text-white/70">認証アプリに表示されている6桁を入力してください。</p>
        <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required className={inputCls + " text-center tracking-[0.4em]"} placeholder="______" />
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="submit" disabled={busy} className={btnCls}>{busy ? "確認中…" : "確認する"}</button>
        <button type="button" onClick={() => { setErr(""); setCode(""); setStep("recovery"); }} className="block w-full text-center text-sm text-white/50 underline">
          認証アプリが使えない方（予備コード）
        </button>
      </form>
    );
  }

  // recovery
  return (
    <form onSubmit={onRecovery} className="space-y-4">
      <p className="text-sm text-white/70">予備コードを1つ入力してください（使うと無効になります）。</p>
      <input value={code} onChange={(e) => setCode(e.target.value)} required className={inputCls + " text-center tracking-widest"} placeholder="XXXX-XXXX" />
      {err && <p className="text-sm text-rose-300">{err}</p>}
      <button type="submit" disabled={busy} className={btnCls}>{busy ? "確認中…" : "予備コードで入る"}</button>
      <button type="button" onClick={() => { setErr(""); setCode(""); setStep("challenge"); }} className="block w-full text-center text-sm text-white/50 underline">
        認証アプリで入力する
      </button>
    </form>
  );
}
