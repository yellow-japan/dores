"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { authInputClass, authButtonClass } from "@/components/AuthShell";

/**
 * パスワード変更フォーム。
 * 決まり：8文字以上／社員番号と同じは不可／確認用と一致。
 * 変更できたら must_change_password を下ろして（complete_password_change）会社ホームへ。
 */
export default function ChangePasswordForm({
  employeeCode,
  firstTime,
}: {
  employeeCode: string;
  firstTime: boolean;
}) {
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
      {firstTime && (
        <p className="rounded-xl bg-amber-400/15 px-3 py-2 text-xs text-amber-100">
          初回だけの設定です。このあとは、決めたパスワードでログインします。
        </p>
      )}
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
        {busy ? "変更中…" : "このパスワードにする"}
      </button>
    </form>
  );
}
