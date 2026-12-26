// 採用の画面の共通スタイル。2026-12-26 代表決定で、黄色をやめてクリーム色にそろえた（色は globals.css の @theme）。
//  画面ぜんたいをうすい面（surface-soft）で包み、中はカード（surface）＋濃い文字。
const shadow = "shadow-[0_8px_24px_rgba(0,0,0,0.18)]";
export const rc = {
  // 画面ぜんたいの下地（ページの一番外側を包む）
  screen: `rounded-[22px] border border-line bg-surface-soft p-4 text-ink ${shadow}`,
  // 下地の上に重ねるパネル
  cardLg: "rounded-[18px] border border-line bg-surface p-4",
  card: "rounded-[18px] border border-line bg-surface p-4",
  inner: "rounded-xl border border-line bg-surface-soft p-3",
  item: "rounded-xl border border-line bg-surface px-3 py-2.5",
  h1: "font-serif text-[22px] font-semibold text-ink",
  h2: "font-serif text-lg font-semibold text-ink",
  title: "font-bold text-ink",
  sub: "text-ink-sub",
  muted: "text-ink-sub",
  field: "min-h-11 rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-sub/70 outline-none focus:border-accent",
  label: "block text-xs text-ink-sub mb-1",
  btn: "inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-bold text-white hover:bg-accent-strong disabled:opacity-60",
  btnSub: "inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface-soft px-3 text-xs font-bold text-ink hover:bg-[#F7E3CC] disabled:opacity-60",
  link: "text-accent-strong underline-offset-2 hover:underline",
  err: "rounded-xl bg-danger px-3 py-2 text-sm text-white",
};
