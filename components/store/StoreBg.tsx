// 店舗系ページの背景：クレヨンの上に薄い黄色の透けるベールを敷いて見やすくする。
// AppShell の背景(クレヨン)・黒グラデは fixed inset-0 -z-10。これも -z-10・後ろのDOMなので
// その上（＝クレヨンの上）に重なり、本文(z auto)の下に入る。薄い黄色 60%。
export default function StoreBg() {
  return <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-amber-100/60" />;
}
