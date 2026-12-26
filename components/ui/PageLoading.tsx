// 画面を移るあいだの「読み込み中」の枠（loading.tsx から使う）。
// 最初の 180ms は透明（.dores-loading の animation-delay）＝速い画面では見えないまま切りかわり、ちらつかない。
// 枠の高さは決めておく（切りかわったときに下の物がはねない）。
export default function PageLoading({ cards = 3 }: { cards?: number }) {
  return (
    <div className="dores-loading space-y-3" aria-busy="true" aria-label="読み込み中">
      <div className="h-[72px] rounded-2xl border border-line bg-surface" />
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="h-[132px] rounded-2xl border border-line bg-surface p-4">
          <div className="h-3 w-1/3 rounded bg-[#F7E3CC]" />
          <div className="mt-4 h-3 w-5/6 rounded bg-surface-soft" />
          <div className="mt-2 h-3 w-2/3 rounded bg-surface-soft" />
        </div>
      ))}
    </div>
  );
}
