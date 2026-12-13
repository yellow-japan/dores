import { headers } from "next/headers";
import AuthShell from "@/components/AuthShell";
import RegisterWizard from "./RegisterWizard";
import LineBrowserNotice from "@/components/LineBrowserNotice";
import { createClient } from "@/lib/supabase/server";
import { resolveHost } from "@/lib/host";

/**
 * 本人専用の登録リンク（LINE/QR）から開く登録画面。未ログインでも開ける。
 * 会社URLのときだけ有効。会社の見た目で、合言葉が正しいときにニックネーム＋店舗を出す。
 */
export default async function RegisterPage() {
  const h = await headers();
  const supabase = await createClient();
  const info = await resolveHost(supabase, h.get("host"));

  if (info.kind !== "tenant") {
    return (
      <AuthShell title="登録">
        <p className="text-sm text-white/80">この画面は、会社のURLから開いてください。</p>
        <a href="/login" className="mt-4 block text-center text-sm text-amber-300 underline">
          ログイン画面へ
        </a>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={info.displayName} subtitle="はじめての登録">
      <LineBrowserNotice />
      <RegisterWizard />
    </AuthShell>
  );
}
