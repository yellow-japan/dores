import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * メールのリンク（パスワード再設定など）の戻り先。
 * ?code=... を受け取り、セッションに交換してから次の画面へ送る。
 * 戻り先は会社のURL（この route を踏んだホスト）。
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") || "/";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }
  // コードが無い・交換に失敗 → ログインへ
  return NextResponse.redirect(`${origin}/login?error=auth`);
}
