import { createClient } from "@/lib/supabase/server";
import AuthShell from "@/components/AuthShell";
import ResetPasswordForm from "./ResetPasswordForm";

/**
 * パスワード再設定画面（メールのリンクから /auth/callback 経由で来る）。
 * ここに来た時点で再設定用のセッションがあるはず。無ければ案内を出す。
 */
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <AuthShell title="パスワードの再設定" subtitle="リンクの有効期限が切れている可能性があります">
        <div className="space-y-4">
          <p className="rounded-xl bg-white/10 px-3 py-3 text-sm text-white/85">
            リンクが無効か、期限が切れています。お手数ですが、もう一度やり直してください。
          </p>
          <a href="/forgot-password" className="block text-center text-sm text-amber-300 underline">
            再設定メールを送り直す
          </a>
        </div>
      </AuthShell>
    );
  }

  const { data: me } = await supabase
    .from("people")
    .select("employee_code")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  return (
    <AuthShell title="新しいパスワード" subtitle="新しいパスワードを決めてください">
      <ResetPasswordForm employeeCode={me?.employee_code ?? ""} />
    </AuthShell>
  );
}
