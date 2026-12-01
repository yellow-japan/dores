import AuthShell from "@/components/AuthShell";
import ForgotPasswordForm from "./ForgotPasswordForm";

/**
 * 「パスワードを忘れた」画面。メールアドレスを入れると、再設定メールを送る。
 * 戻り先は会社のURL（このページを開いたホスト）。
 */
export default function ForgotPasswordPage() {
  return (
    <AuthShell title="パスワードの再設定" subtitle="登録のメールアドレスに、再設定の案内を送ります">
      <ForgotPasswordForm />
    </AuthShell>
  );
}
