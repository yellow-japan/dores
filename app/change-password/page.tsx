import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AuthShell from "@/components/AuthShell";
import ChangePasswordForm from "./ChangePasswordForm";

/**
 * パスワード変更画面。
 * 初回（仮パスワード）の人は、ここで自分のパスワードに変えるまで他画面に進めない（middlewareで制御）。
 */
export default async function ChangePasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: me } = await supabase
    .from("people")
    .select("employee_code, must_change_password")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  const firstTime = !!me?.must_change_password;

  return (
    <AuthShell
      title="パスワードの設定"
      subtitle={firstTime ? "はじめに、自分のパスワードを決めてください" : "新しいパスワードに変更します"}
    >
      <ChangePasswordForm employeeCode={me?.employee_code ?? ""} firstTime={firstTime} />
    </AuthShell>
  );
}
