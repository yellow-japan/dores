import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getIsPlatformAdmin } from "@/lib/platform";
import PlatformMfaGate from "@/components/platform/PlatformMfaGate";

// DO'reS運営の画面。
//  ・ログインしていない → /login
//  ・運営メンバーでない → 専用メッセージ（リダイレクトしない＝ループ回避）
//  ・運営メンバーだが2段階認証が未完了 → MFAゲート（ページ内で登録/確認。リダイレクトしない）
//  ・2段階認証済み（運営操作可）→ 画面を表示
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const isMember = await getIsPlatformAdmin(supabase);
  if (!isMember) {
    return (
      <div className="grid min-h-dvh place-items-center bg-black px-6 text-center">
        <p className="text-sm text-white/60">この画面は DO&rsquo;reS 運営スタッフ専用です。</p>
      </div>
    );
  }

  const { data: isOperator } = await supabase.rpc("is_platform_operator");
  if (!isOperator) return <PlatformMfaGate />;

  return <>{children}</>;
}
