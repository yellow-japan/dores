// 日報：中身は「日報 v1」の指示書で作る。ここは枠だけ（ドックから来たとき用）。
export default function ReportPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-black text-white">日報</h1>
      <section className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md">
        <p className="text-sm text-white/70">
          日報の画面は準備中です（「日報 v1」で作ります）。今日の日報はホームからも書けるようになります。
        </p>
      </section>
    </div>
  );
}
