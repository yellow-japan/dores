// 売上取り込み（本部の画面）の共通スタイル。暗い背景に合わせた見た目。
export const sc = {
  h1: "text-xl font-bold text-white",
  h2: "text-base font-bold text-white",
  sub: "text-white/55",
  card: "rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-md",
  item: "rounded-xl border border-white/10 bg-white/5 px-3 py-2",
  field: "rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40",
  btn: "rounded-lg bg-white px-4 py-2 text-sm font-black text-black hover:bg-white/90 disabled:opacity-60",
  btnSub: "rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-60",
  err: "rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100",
  okMsg: "rounded-lg bg-emerald-400/15 px-3 py-2 text-sm text-emerald-100",
};
export const STATUS_COLOR: Record<string, string> = {
  success: "text-emerald-300",
  partial: "text-amber-300",
  failed: "text-rose-300",
  skipped: "text-white/50",
};
