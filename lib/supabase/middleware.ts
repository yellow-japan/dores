import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { resolveHost } from "@/lib/host";

// 認証チェック＋URL(ホスト名)で画面を分ける（追加7・データ化）。
//   ・未登録URL → 入口を出さない（/login で「登録されていません」を表示）
//   ・dores-home のルート → 運営ホーム /platform（ただし運営が会社に入っている間は会社アプリ）
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // 退職した人はログインできない：ログイン中でも在籍が「退職(resigned)」になっていたら
  // 即サインアウトして /login?reason=resigned に戻す。
  //  ・退職予定（未来日・まだ在籍 active）の間は今まで通り使える（resigned になるのは退職日以降）。
  //  ・本部が「退職を取り消す」と在籍にもどるので、また入れるようになる。
  //  ・運営（people に居ない）や未ログインは対象外。
  if (user) {
    const { data: me } = await supabase
      .from("people")
      .select("employment_status")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (me?.employment_status === "resigned") {
      try { await supabase.auth.signOut(); } catch { /* 下でCookieを消すので続行 */ }
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "reason=resigned";
      const redirect = NextResponse.redirect(url);
      // サインアウトで消したCookieをリダイレクトに引き継ぐ（ループ防止）
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      // 念のため、認証Cookie(sb-…-auth-token)は名前でも必ず消す（signOutが失敗してもループしない）
      request.cookies.getAll().forEach((c) => {
        if (c.name.startsWith("sb-") && c.name.includes("-auth-token")) {
          redirect.cookies.set(c.name, "", { maxAge: 0, path: "/" });
        }
      });
      return redirect;
    }
  }

  const path = request.nextUrl.pathname;
  const isPublic =
    path === "/login" ||
    path === "/forgot-password" ||
    path === "/reset-password" ||
    path === "/register" ||
    path.startsWith("/apply") ||
    path.startsWith("/api/apply") ||
    path.startsWith("/api/cron") ||
    path.startsWith("/api/ical") ||
    path === "/manifest.webmanifest" ||
    path === "/sw.js" ||
    path.startsWith("/pwa") ||
    path.startsWith("/preview") ||
    path.startsWith("/timecard/kiosk") || // お店のiPadの打刻画面（ログイン不要・端末の鍵で認証）
    path.startsWith("/auth");

  const info = await resolveHost(supabase, request.headers.get("host"));

  // 未登録URL：入口を出さない（公開パスは除く）。/login では UnknownHost を表示。
  if (info.kind === "unknown") {
    if (isPublic) return response;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.rewrite(url);
  }

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  const isPlatformHost = info.kind === "platform";

  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = isPlatformHost ? "/platform" : "/";
    return NextResponse.redirect(url);
  }

  // dores-home のルートは運営ホームへ。運営が会社に入っている間（dores_enter）は会社アプリを出す。
  if (isPlatformHost && path === "/") {
    const entering = request.cookies.get("dores_enter");
    if (!entering) {
      const url = request.nextUrl.clone();
      url.pathname = "/platform";
      return NextResponse.rewrite(url);
    }
  }

  return response;
}
