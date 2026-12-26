// 【2026-12-26 代表決定で変更】全部の画面をクリーム色のデザインにそろえる（読むだけの画面もふくむ）。
//   新しい画面は components/ui/cream.tsx（Page・Card・Heading・Button・ListRow・EmptyState・Field・Chip・Tabs）を使う。
//   色の名前は globals.css の @theme（surface / surface-soft / ink / ink-sub / accent / accent-strong / danger / line）。
//   ここ（surface.ts）は、前から使っている数字・表の画面（人時売上シミュ／全店一覧／予算管理 など）のための名前。
//   design-cream の第2回で、中身をクリーム色（@theme の名前）に置きかえた。新しく書くときは cream.tsx を使う。
//   （前の決定 2026-12-15「読むだけの画面は今のままでよい」は、この決定でおわり）
//
// 文字のコントラスト方針（WCAG 4.5:1 目安）：カードの上で 本文 ink 16.5:1／補足 ink-sub 6.2:1。
//   小さい文字は text-xs（12px）を下限にする（これより小さいクラスは使わない）。

// --- 板（セクション／カード） -------------------------------------------------
const shadow = "shadow-[0_8px_24px_rgba(0,0,0,0.18)]";
// 大きな板（画面の各セクション）
export const panel = `rounded-[18px] border border-line bg-surface text-ink ${shadow}`;
export const panelPad = `${panel} p-4`;
// 中くらいのカード（板の中に並べる区画）
export const card = "rounded-xl border border-line bg-surface text-ink";
export const cardPad = `${card} p-3`;
// さらに中の小区画（カードの中の数字ブロックなど）
export const inner = "rounded-lg border border-line bg-surface-soft px-3 py-2";
// 表をくるむ板（横スクロールする表）
export const tableWrap = `overflow-x-auto rounded-[18px] border border-line bg-surface ${shadow}`;

// --- 文字 --------------------------------------------------------------------
export const h1 = "font-serif text-xl font-semibold text-ink";
export const h2 = "font-serif text-lg font-semibold text-ink";
export const body = "text-ink";
export const sub = "text-sm text-ink-sub";
export const subXs = "text-xs text-ink-sub";

// --- 表のヘッダー／行 ----------------------------------------------------------
export const thead = "bg-surface-soft text-xs text-ink-sub";
export const trBorder = "border-t border-line";

// --- 入力 --------------------------------------------------------------------
export const field =
  "min-h-11 rounded-xl border border-line bg-white px-3 py-2 text-base text-ink outline-none focus:border-accent";
export const fieldSm =
  "min-h-11 rounded-lg border border-line bg-white px-2 py-1.5 text-sm text-ink outline-none focus:border-accent";

// --- ボタン ------------------------------------------------------------------
// 強調（主ボタン）
export const btnPrimary =
  "min-h-11 rounded-xl bg-accent px-4 py-2 font-bold text-white hover:bg-accent-strong disabled:opacity-50";
// ふつう（押せる）
export const btn =
  "min-h-11 rounded-lg border border-line bg-surface-soft px-3 py-1.5 text-sm font-bold text-ink hover:bg-[#F7E3CC] disabled:opacity-50";

// セグメント型ボタン（選択・未選択・押せない の3状態を見分ける）。
export function seg(selected: boolean, disabled = false): string {
  const base = "min-h-11 shrink-0 whitespace-nowrap rounded-full px-3.5 text-sm font-bold transition-colors";
  if (disabled) return `${base} cursor-not-allowed border border-dashed border-line bg-surface-soft text-ink-sub`;
  if (selected) return `${base} bg-accent text-white`;
  return `${base} border border-line bg-surface-soft text-ink hover:bg-[#F7E3CC]`;
}

// 状態の色（数字の良し悪し・ラベル）。クリーム色の上で読める濃さ。
export const good = "text-[#4E6B2E]";
export const warn = "text-accent-strong";
export const bad = "text-danger";
export const muted = "text-ink-sub"; // 「—」や補足
