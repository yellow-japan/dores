"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { authInputClass, authButtonClass } from "@/components/AuthShell";

/**
 * 再設定メールを送るフォーム。
 * 戻り先は、今いる会社のURL（window.location.origin）＋ /auth/callback → /reset-password。
 * ※ メールの有無は画面に出さない（存在を漏らさないため、常に同じ完了メッセージ）。
 */
export default function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    } catch {
      // 失敗しても、存在を漏らさないため同じ完了表示にする
    }
    setSent(true);
    setBusy(false);
  }

  if (sent) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/85">
          メールをお送りしました。届いたメールのリンクから、新しいパスワードを設定してください。
          <br />
          （数分待っても届かない場合は、迷惑メールもご確認ください）
        </p>
        <a href="/login" className="block text-center text-sm text-amber-300 underline">
          ログイン画面にもどる
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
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
      <button type="submit" disabled={busy} className={authButtonClass}>
        {busy ? "送信中…" : "再設定メールを送る"}
      </button>
      <a href="/login" className="block text-center text-sm text-white/70 underline">
        ログイン画面にもどる
      </a>
    </form>
  );
}
