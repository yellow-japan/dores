// 【2026-12-26 代表決定で変更】全部の画面をクリーム色のデザインにそろえる（読むだけの画面もふくむ）。
//   新しい画面は components/ui/cream.tsx（Page・Card・Heading・Button・ListRow・EmptyState・Field・Chip・Tabs）を使う。
//   色の名前は globals.css の @theme（surface / surface-soft / ink / ink-sub / accent / accent-strong / danger / line）。
//   ここ（surface.ts）の黒い板は、まだ黒いままの数字・表の画面（人時売上シミュ／全店一覧／予算管理 など）が使っている。
//   design-cream の第2回でクリーム色に置きかえ、そのあとこのファイルは cream.tsx の名前を出すだけにする。
//   （前の決定 2026-12-15「読むだけの画面は今のままでよい」は、この決定でおわり）
//
// 文字のコントラスト方針（WCAG 4.5:1 目安）：
//   本文 text-white（=100%）／補足 text-white/75 まで。text-white/70 より薄くしない。
//   小さい文字は text-xs（12px）を下限にする（これより小さいクラスは使わない）。

// --- 板（セクション／カード） -------------------------------------------------
// 大きな板（画面の各セクション）
export const panel =
  "rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl shadow-lg shadow-black/40";
export const panelPad = `${panel} p-4`;
// 中くらいのカード（板の中に並べる区画）
export const card =
  "rounded-xl border border-white/12 bg-neutral-900/80 backdrop-blur-lg";
export const cardPad = `${card} p-3`;
// さらに中の小区画（カードの中の数字ブロックなど）
export const inner = "rounded-lg border border-white/12 bg-white/[0.07] px-3 py-2";
// 表をくるむ板（横スクロールする表）
export const tableWrap =
  "overflow-x-auto rounded-2xl border border-white/15 bg-neutral-900/90 backdrop-blur-xl";

// --- 文字 --------------------------------------------------------------------
export const h1 = "text-xl font-bold text-white";
export const h2 = "text-base font-bold text-white";
export const body = "text-white"; // 本文 100%
export const sub = "text-sm text-white/75"; // 補足（下限）
export const subXs = "text-xs text-white/75"; // 補足・小（12px）

// --- 表のヘッダー／行 ----------------------------------------------------------
export const thead = "bg-white/12 text-xs text-white/80";
export const trBorder = "border-t border-white/12";

// --- 入力 --------------------------------------------------------------------
export const field =
  "rounded-lg border border-white/25 bg-black/45 px-3 py-2 text-base text-white outline-none focus:border-white/60";
export const fieldSm =
  "rounded-lg border border-white/25 bg-black/45 px-2 py-1.5 text-sm text-white outline-none focus:border-white/60";

// --- ボタン ------------------------------------------------------------------
// 強調（主ボタン）
export const btnPrimary =
  "rounded-xl bg-amber-400 px-4 py-2 font-semibold text-black hover:bg-amber-300 disabled:opacity-50";
// ふつう（押せる）
export const btn =
  "rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-50";

// セグメント型ボタン（選択・未選択・押せない の3状態を見分ける）。
//   selected : いま選んでいる（濃い）
//   それ以外 : 押せる（枠あり）
//   disabled : 押せない（薄い＋点線枠。理由は別に小さく出す）
export function seg(selected: boolean, disabled = false): string {
  const base = "rounded-full px-3 py-1 text-xs font-bold transition-colors";
  if (disabled) return `${base} cursor-not-allowed border border-dashed border-white/20 bg-white/5 text-white/45`;
  if (selected) return `${base} bg-amber-400 text-black`;
  return `${base} border border-white/30 bg-white/10 text-white hover:bg-white/20`;
}

// 状態の色（数字の良し悪し・ラベル）。薄すぎないトーンでそろえる。
export const good = "text-emerald-300";
export const warn = "text-amber-300";
export const bad = "text-rose-300";
export const muted = "text-white/70"; // 「—」や補足の下限
