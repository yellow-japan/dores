import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { resolveHost, type HostInfo } from "@/lib/host";

// URL→会社 の判定の覚え（proxy の同じ実行環境の中だけ・5分）。
//   proxy が使うのは「会社／運営／未登録」の種類だけ（会社名・背景は画面側で毎回読む＝設定の変更はすぐ出る）。
//   未登録は覚えない＝URL を足したらすぐ使える。URL を外したときだけ、最大5分は前の答えのまま。
const HOST_TTL_MS = 5 * 60 * 1000;
const hostMemo = new Map<string, { at: number; info: HostInfo }>();
async function resolveHostMemo(supabase: Parameters<typeof resolveHost>[0], host: string | null): Promise<HostInfo> {
  const key = (host ?? "").toLowerCase();
  const hit = hostMemo.get(key);
  if (hit && Date.now() - hit.at < HOST_TTL_MS) return hit.info;
  const info = await resolveHost(supabase, key);
  if (info.kind !== "unknown") {
    if (hostMemo.size > 200) hostMemo.clear();
    hostMemo.set(key, { at: Date.now(), info });
  }
  return info;
}

// 何に何msかかったかを Server-Timing ヘッダーで返す（ブラウザの開発ツールで見られる。中身の値は出さない）
function timing(marks: [string, number][]) {
  return marks.map(([k, v]) => `${k};dur=${v.toFixed(1)}`).join(", ");
}

// 認証チェック＋URL(ホスト名)で画面を分ける（追加7・データ化）。
//   ・未登録URL → 入口を出さない（/login で「登録されていません」を表示）
//   ・dores-home のルート → 運営ホーム /platform（ただし運営が会社に入っている間は会社アプリ）
export async function updateSession(request: NextRequest) {
  const t0 = performance.now();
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

  // ログイン確認は getClaims（ES256 の公開鍵で手元で確かめる＝Supabase Auth への往復なし。鍵はこの環境で覚える）。
  // トークンが切れていればここで更新される（Cookie は setAll で書き直す）。
  // ログアウトは Cookie が消えるので入れない。退職は下の people で毎回止める。
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = (claimsData?.claims?.sub as string | undefined) ?? null;
  const user = userId ? { id: userId } : null;
  const tAuth = performance.now();

  // 退職チェック（people）と URL→会社 の判定（host_branding）は互いに関係ないので同時に聞く
  const [meRes, info] = await Promise.all([
    user
      ? supabase.from("people").select("employment_status").eq("auth_user_id", user.id).maybeSingle()
      : Promise.resolve({ data: null as { employment_status: string } | null }),
    resolveHostMemo(supabase, request.headers.get("host")),
  ]);
  const tDb = performance.now();
  const serverTiming = timing([["mw-auth", tAuth - t0], ["mw-db", tDb - tAuth]]);

  // 退職した人はログインできない：ログイン中でも在籍が「退職(resigned)」になっていたら
  // 即サインアウトして /login?reason=resigned に戻す。
  //  ・退職予定（未来日・まだ在籍 active）の間は今まで通り使える（resigned になるのは退職日以降）。
  //  ・本部が「退職を取り消す」と在籍にもどるので、また入れるようになる。
  //  ・運営（people に居ない）や未ログインは対象外。
  if (user) {
    const me = meRes.data;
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

  const withTiming = <T extends NextResponse>(res: T): T => {
    res.headers.set("Server-Timing", serverTiming);
    return res;
  };

  // 未登録URL：入口を出さない（公開パスは除く）。/login では UnknownHost を表示。
  if (info.kind === "unknown") {
    if (isPublic) return withTiming(response);
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return withTiming(NextResponse.rewrite(url));
  }

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return withTiming(NextResponse.redirect(url));
  }

  const isPlatformHost = info.kind === "platform";

  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = isPlatformHost ? "/platform" : "/";
    return withTiming(NextResponse.redirect(url));
  }

  // dores-home のルートは運営ホームへ。運営が会社に入っている間（dores_enter）は会社アプリを出す。
  if (isPlatformHost && path === "/") {
    const entering = request.cookies.get("dores_enter");
    if (!entering) {
      const url = request.nextUrl.clone();
      url.pathname = "/platform";
      return withTiming(NextResponse.rewrite(url));
    }
  }

  return withTiming(response);
}
