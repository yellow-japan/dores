import type { Metadata } from "next";
import ApplyForm from "@/components/recruiting/ApplyForm";

// 応募者は DO'reS を使わないので、この画面では DO'reS のPWA（manifest・アプリ名・アイコン）を出さない。
//  ＝ホーム画面に追加しても DO'reS アプリとして残らない／目立たない。
export const metadata: Metadata = {
  title: "応募アンケート",
  manifest: null,
  appleWebApp: { capable: false },
  icons: { icon: [], apple: [] },
};

// 公開の応募アンケート（ログインなし）。ドック等は出さない。
export default async function ApplyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="relative min-h-dvh">
      <div aria-hidden className="dores-bg -z-10 bg-gradient-to-b from-slate-800 via-slate-900 to-black" />
      <main className="mx-auto w-full max-w-lg px-4 py-8">
        <div className="mb-5 text-center">
          <p className="text-lg font-black tracking-wide text-white">DO&rsquo;reS</p>
          <h1 className="mt-1 text-xl font-bold text-white">応募アンケート</h1>
          <p className="mt-1 text-sm text-white/70">面接の前に、かんたんな質問にお答えください。</p>
        </div>
        <div className="rounded-[22px] border border-line bg-surface p-5 text-ink shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
          <ApplyForm token={token} />
        </div>
      </main>
    </div>
  );
}
