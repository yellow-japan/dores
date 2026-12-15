// 採用の画面の共通スタイル（代表要望 2026-12-06）：
//  画面全体を「黄色寄り(アンバー)の半透明パネル」で包み、中は淡い白パネル＋黒字で見やすく。
export const rc = {
  // 画面ぜんたいの下地（ページの一番外側を包む）。背景が透けて読みにくくならないよう、ほぼ不透明。
  screen: "rounded-3xl border border-amber-300/60 bg-amber-400/90 p-4 shadow-lg backdrop-blur-xl",
  // 下地の上に重ねるパネル（白をほぼ不透明にして黒字をはっきり出す）
  cardLg: "rounded-2xl border border-black/10 bg-white/90 p-4 backdrop-blur-md",
  card: "rounded-2xl border border-black/10 bg-white/85 p-4 backdrop-blur-md",
  inner: "rounded-xl border border-black/10 bg-white/80 p-3",
  item: "rounded-lg border border-black/10 bg-white/90 px-3 py-2.5",
  h1: "text-xl font-black text-black",
  h2: "text-base font-bold text-black",
  title: "font-bold text-black",
  sub: "text-black/70",
  muted: "text-black/65",
  field: "rounded-lg border border-black/30 bg-white px-3 py-2 text-sm text-black placeholder-black/50 outline-none focus:border-black/60",
  label: "block text-xs text-black/70 mb-1",
  btn: "rounded-lg bg-black px-4 py-2 text-sm font-black text-white hover:bg-black/85 disabled:opacity-60",
  btnSub: "rounded-lg border border-black/25 bg-white/70 px-3 py-1.5 text-xs font-bold text-black hover:bg-white/90 disabled:opacity-60",
  link: "text-black/70 hover:text-black",
  err: "rounded-lg bg-rose-600/90 px-3 py-2 text-sm text-white",
};
