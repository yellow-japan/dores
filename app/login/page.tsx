import { headers } from "next/headers";
import LoginForm from "./LoginForm";
import PlatformLogin from "@/components/platform/PlatformLogin";
import UnknownHost from "@/components/UnknownHost";
import { createClient } from "@/lib/supabase/server";
import { resolveHost } from "@/lib/host";
import { bgImageStyle } from "@/lib/bg-image";

// URL（ホスト名）で画面を分ける（追加7・データ化）：
//   dores-home → DO'reS運営ログイン（黒）／会社URL → その会社のログイン／未登録 → 入口なし
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const h = await headers();
  const { reason } = await searchParams;
  const supabase = await createClient();
  const info = await resolveHost(supabase, h.get("host"));

  if (info.kind === "platform") return <PlatformLogin />;
  if (info.kind === "unknown") return <UnknownHost />;

  // 会社用（背景・会社名）。会社名は対応データ(tenant_hostnames→tenants)から。
  const companyName = info.displayName;

  return (
    <div className="relative grid min-h-dvh place-items-center px-4">
      <div
        aria-hidden className="dores-bg dores-bg-img -z-10 bg-cover bg-center"
        style={bgImageStyle("/default-bg.jpg").style}
      />
      <div aria-hidden className="dores-bg -z-10 bg-gradient-to-b from-black/50 via-black/45 to-black/70" />

      <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-black/85 p-6 backdrop-blur-xl">
        <div className="mb-5 text-center">
          <p className="text-xs font-bold tracking-[0.2em] text-white/60">DO&rsquo;reS</p>
          <h1 className="mt-0.5 text-3xl font-black tracking-wide text-white drop-shadow">
            {companyName}
          </h1>
          <p className="mt-2 text-sm text-white/70">ログインしてください</p>
        </div>
        {reason === "resigned" && (
          <p className="mb-4 rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-center text-sm text-amber-100">
            退職の手続きが済んでいるため、ログインできません。
          </p>
        )}
        <LoginForm />
      </div>
    </div>
  );
}
