"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { authInputClass, authButtonClass } from "@/components/AuthShell";

type Step =
  | "loading"
  | "invalid"
  | "used"
  | "revoked"
  | "expired"
  | "confirm"
  | "email"
  | "code"
  | "details";

// 登録の完了でのエラー → 本人に見せる文。サーバーの文の中身で分ける（「メール」が入っていても全部同じにしない）。
export function registerErrorText(serverMessage: string): string {
  const m = serverMessage ?? "";
  if (m.includes("会社内ですでに使われています"))
    return "このメールアドレスは、もう会社の中で使われています。前に登録したことがあれば、ログイン画面からログインしてください。";
  if (m.includes("本人確認") || m.includes("メールが取得できません"))
    return "メールの確認がまだです。確認コードを入れ直してください。";
  if (m.includes("使用済み")) return "このリンクはすでに登録に使われています。店長に新しい登録リンクをもらってください。";
  if (m.includes("期限が切れています")) return "リンクの期限が切れています。店長に新しい登録リンクをもらってください。";
  if (m.includes("リンクが無効")) return "リンクが正しくありません。店長に新しい登録リンクをもらってください。";
  if (m.includes("すでに登録済み")) return "この人はもう登録が済んでいます。ログイン画面からログインしてください。";
  return "登録を完了できませんでした。店長に新しいリンクをもらってください。";
}
// 店長の画面で「どこで止まっているか」を出すための記録（失敗しても登録は続ける）
function progress(hash: string, step: "opened" | "code_sent" | "code_ok" | "failed", error?: string) {
  if (!hash) return;
  void createClient().rpc("registration_progress", { p_token_hash: hash, p_step: step, p_error: error ?? null }).then(() => {}, () => {});
}

async function sha256hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function RegisterWizard() {
  const [step, setStep] = useState<Step>("loading");
  const [hash, setHash] = useState("");
  const [nickname, setNickname] = useState("");
  const [store, setStore] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // 入力
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [phone, setPhone] = useState("");
  const [birth, setBirth] = useState("");
  const [legalName, setLegalName] = useState("");
  const [kana, setKana] = useState("");

  useEffect(() => {
    (async () => {
      const token = new URLSearchParams(window.location.search).get("t") ?? "";
      if (!token) {
        setStep("invalid");
        return;
      }
      const h = await sha256hex(token);
      setHash(h);
      const supabase = createClient();
      const { data, error } = await supabase.rpc("start_registration", { p_token_hash: h });
      if (error || !data || !data[0]) {
        setStep("invalid");
        return;
      }
      const row = data[0] as { display_name: string | null; store_name: string | null; state: string };
      if (row.state === "ok") {
        setNickname(row.display_name ?? "");
        setStore(row.store_name ?? "");
        setStep("confirm");
        progress(h, "opened");
      } else {
        setStep((row.state as Step) ?? "invalid");
      }
    })();
  }, []);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      if (error) {
        setErr("確認コードを送れませんでした。メールアドレスをご確認ください。");
        setBusy(false);
        return;
      }
      setStep("code");
      progress(hash, "code_sent");
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: "email" });
      if (error) {
        setErr("確認コードが正しくありません。もう一度ご確認ください。");
        setBusy(false);
        return;
      }
      setStep("details");
      progress(hash, "code_ok");
    } catch {
      setErr("通信に失敗しました。");
    }
    setBusy(false);
  }

  async function submitDetails(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw.length < 8) {
      setErr("パスワードは8文字以上にしてください。");
      return;
    }
    if (pw !== pw2) {
      setErr("確認用のパスワードが一致しません。");
      return;
    }
    if (!legalName.trim() || !kana.trim()) {
      setErr("本名とフリガナを入力してください。");
      return;
    }
    setBusy(true);
    try {
      const supabase = createClient();
      const up = await supabase.auth.updateUser({ password: pw });
      // やり直しで前と同じパスワードを入れたとき（same_password）は、そのまま進める
      const samePw = up.error && ((up.error as { code?: string }).code === "same_password" || /different from the old password/i.test(up.error.message));
      if (up.error && !samePw) {
        setErr(/weak|at least|characters/i.test(up.error.message) ? "パスワードが弱すぎます。英字と数字をまぜて8文字以上にしてください。" : "パスワードを設定できませんでした。もう一度ためしてください。");
        progress(hash, "failed", "password");
        setBusy(false);
        return;
      }
      const { data, error } = await supabase.rpc("complete_registration", {
        p_token_hash: hash,
        p_phone: phone,
        p_birth: birth || null,
        p_legal_name: legalName.trim(),
        p_legal_name_kana: kana.trim(),
      });
      if (error) {
        setErr(registerErrorText(error.message));
        progress(hash, "failed", error.message.replace(/^complete_registration:\s*/, ""));
        setBusy(false);
        return;
      }
      if (data === "ok") {
        window.location.href = "/";
        return;
      }
      setErr("登録を完了できませんでした。");
      setBusy(false);
    } catch {
      setErr("通信に失敗しました。");
      setBusy(false);
    }
  }

  // --- 画面 ---
  if (step === "loading") return <p className="text-center text-sm text-white/70">読み込み中…</p>;

  if (step === "invalid" || step === "used" || step === "revoked" || step === "expired") {
    const msg =
      step === "used"
        ? "このリンクはすでに登録に使われています。"
        : step === "expired"
          ? "リンクの期限が切れています。"
          : step === "revoked"
            ? "このリンクは新しいものに置き換えられました。"
            : "リンクが正しくありません。";
    return (
      <div className="space-y-4 text-center">
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/85">
          {msg}
          <br />
          店長に新しい登録リンクをもらってください。
        </p>
        <a href="/login" className="block text-sm text-amber-300 underline">
          ログイン画面へ
        </a>
      </div>
    );
  }

  if (step === "confirm") {
    return (
      <div className="space-y-5 text-center">
        <div className="rounded-2xl bg-white/10 px-4 py-5">
          <p className="text-xs text-white/60">あなたで合っていますか？</p>
          <p className="mt-1 text-2xl font-black text-white">{nickname}</p>
          {store && <p className="mt-1 text-sm text-white/70">{store}</p>}
        </div>
        <button onClick={() => setStep("email")} className={authButtonClass}>
          はい、登録を始める
        </button>
        <p className="text-xs text-white/50">違う場合は、このまま閉じて店長にご連絡ください。</p>
      </div>
    );
  }

  if (step === "email") {
    return (
      <form onSubmit={sendCode} className="space-y-4">
        <p className="text-sm text-white/80">
          <span className="font-bold text-white">{nickname}</span> さん、メールアドレスを登録します。
        </p>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-white/80">メールアドレス</span>
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className={authInputClass}
            placeholder="you@example.com"
          />
        </label>
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="submit" disabled={busy} className={authButtonClass}>
          {busy ? "送信中…" : "確認コードを送る"}
        </button>
      </form>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={verifyCode} className="space-y-4">
        <p className="text-sm text-white/80">
          {email} に届いた<strong>8桁の確認コード</strong>を入力してください。
        </p>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
          required
          className={authInputClass + " text-center tracking-[0.4em]"}
          placeholder="________"
        />
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="submit" disabled={busy} className={authButtonClass}>
          {busy ? "確認中…" : "確認する"}
        </button>
        <button
          type="button"
          onClick={() => setStep("email")}
          className="block w-full text-center text-sm text-white/60 underline"
        >
          メールアドレスを変える
        </button>
      </form>
    );
  }

  // details
  return (
    <form onSubmit={submitDetails} className="space-y-4">
      <p className="text-sm text-white/80">最後に、本名などを入力してください。</p>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">本名</span>
        <input type="text" autoComplete="name" value={legalName} onChange={(e) => setLegalName(e.target.value)} required className={authInputClass} placeholder="山田 花子" />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">フリガナ</span>
        <input type="text" value={kana} onChange={(e) => setKana(e.target.value)} required className={authInputClass} placeholder="ヤマダ ハナコ" />
      </label>
      <p className="text-xs text-white/50">本名・フリガナは、本人と本部だけが見られます（画面の表示はニックネームです）。</p>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">パスワード（8文字以上）</span>
        <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required className={authInputClass} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">パスワード（確認）</span>
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required className={authInputClass} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">電話番号</span>
        <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={authInputClass} placeholder="09012345678" />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">生年月日</span>
        <input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} className={authInputClass} />
      </label>
      {err && <p className="text-sm text-rose-300">{err}</p>}
      <button type="submit" disabled={busy} className={authButtonClass}>
        {busy ? "登録中…" : "登録して始める"}
      </button>
    </form>
  );
}
