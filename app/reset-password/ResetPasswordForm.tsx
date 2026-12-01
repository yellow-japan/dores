"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { authInputClass, authButtonClass } from "@/components/AuthShell";

/**
 * 新しいパスワードを決めるフォーム（再設定リンクから来たとき）。
 * 決まりはパスワード変更と同じ（8文字以上／社員番号と同じ不可／確認一致）。
 * 変更後は仮パスワード状態も解除して会社ホームへ。
 */
export default function ResetPasswordForm({ employeeCode }: { employeeCode: string }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw.length < 8) {
      setErr("パスワードは8文字以上にしてください。");
      return;
    }
    if (employeeCode && pw === employeeCode) {
      setErr("社員番号と同じパスワードは使えません。別のものにしてください。");
      return;
    }
    if (pw !== pw2) {
      setErr("確認用のパスワードが一致しません。");
      return;
    }
    setBusy(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) {
        setErr("変更できませんでした。もう一度お試しください。");
        setBusy(false);
        return;
      }
      await supabase.rpc("complete_password_change");
      window.location.href = "/";
    } catch {
      setErr("通信に失敗しました。電波の良い場所で、もう一度お試しください。");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">新しいパスワード</span>
        <input
          type="password"
          autoComplete="new-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          required
          className={authInputClass}
          placeholder="8文字以上"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-white/80">新しいパスワード（確認）</span>
        <input
          type="password"
          autoComplete="new-password"
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
          required
          className={authInputClass}
          placeholder="もう一度"
        />
      </label>

      <p className="text-xs text-white/50">8文字以上。社員番号と同じものは使えません。</p>
      {err && <p className="text-sm text-rose-300">{err}</p>}

      <button type="submit" disabled={busy} className={authButtonClass}>
        {busy ? "設定中…" : "このパスワードにする"}
      </button>
    </form>
  );
}
