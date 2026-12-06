import ApplyForm from "@/components/recruiting/ApplyForm";

// 公開の応募アンケート（ログインなし）。ドック等は出さない。
export default async function ApplyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="relative min-h-dvh">
      <div className="fixed inset-0 -z-10 bg-gradient-to-b from-slate-800 via-slate-900 to-black" />
      <main className="mx-auto w-full max-w-lg px-4 py-8">
        <div className="mb-5 text-center">
          <p className="text-lg font-black tracking-wide text-white">DO&rsquo;reS</p>
          <h1 className="mt-1 text-xl font-bold text-white">応募アンケート</h1>
          <p className="mt-1 text-sm text-white/70">面接の前に、かんたんな質問にお答えください。</p>
        </div>
        <div className="rounded-3xl border border-amber-300/50 bg-amber-400/70 p-5 shadow-lg backdrop-blur-md">
          <ApplyForm token={token} />
        </div>
      </main>
    </div>
  );
}
