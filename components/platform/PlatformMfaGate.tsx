import PlatformLoginForm from "@/components/platform/PlatformLoginForm";

// 運営メンバーだが2段階認証が未完了のときに出す（リダイレクトしない＝ループしない）。
// 認証アプリの登録/確認を済ませると aal2 になり、運営の操作ができるようになる。
export default function PlatformMfaGate() {
  return (
    <div className="grid min-h-dvh place-items-center bg-black px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <p className="text-[11px] font-light uppercase tracking-[0.3em] text-white/55">DO&rsquo;reS 運営</p>
          <h1 className="mt-2 text-lg font-bold text-white">2段階認証</h1>
          <p className="mt-2 text-sm text-white/60">
            運営の操作には2段階認証が必要です。認証アプリで設定・確認してください。
          </p>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
          <PlatformLoginForm skipPassword />
        </div>
      </div>
    </div>
  );
}
