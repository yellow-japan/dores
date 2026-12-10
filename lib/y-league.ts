// Yリーグ（200点）の点数計算（純粋ロジック・サーバー/テスト共用）。
// 設定（項目・基準バンド・解放段階）はDBから渡す。基準は暫定値（本部が変える）。
// 点数に入るのは解放段階が「正式KPI」「Yリーグ連携」の項目だけ。未解放は🔒。

export type UnlockStage = "未解放" | "計測開始" | "店舗公開・試験運用" | "正式KPI" | "Yリーグ連携";
// 点数に入れる段階（これ以外は表示だけ／🔒）
export const SCORED_STAGES: UnlockStage[] = ["正式KPI", "Yリーグ連携"];

export type YItem = {
  category_code: string;
  code: string;
  name: string;
  max_points: number;
  auto: boolean;
  metric_key: string | null;
  unlock_stage: UnlockStage;
  sort_order: number;
};
export type YCategory = { code: string; name: string; max_points: number; sort_order: number };
export type YBand = { lower: number | null; upper: number | null; points: number };

export type YMetrics = {
  sales_yoy?: number | null;          // 売上 ÷ 前年同期
  sales_budget_rate?: number | null;  // 売上 ÷ 売上予算
  profit_budget_rate?: number | null; // 営業利益 ÷ 営業利益予算
  cost_rate_diff?: number | null;     // (実原価率 − 予算原価率) × 100（ポイント）
  sales_per_hour?: number | null;     // 人時売上（円）
};

const isScored = (stage: UnlockStage) => SCORED_STAGES.includes(stage);

// raw値がどのバンドに入るか → 点数。該当なしは0。
export function scoreBand(bands: YBand[], value: number | null | undefined): number {
  if (value == null || Number.isNaN(Number(value))) return 0;
  const v = Number(value);
  for (const b of bands) {
    const geLower = b.lower == null || v >= b.lower;
    const ltUpper = b.upper == null || v < b.upper;
    if (geLower && ltUpper) return b.points;
  }
  return 0;
}

export type YItemResult = {
  category_code: string; code: string; name: string;
  max_points: number; points: number | null;   // 🔒や未計測は null
  stage: UnlockStage; scored: boolean; locked: boolean; auto: boolean;
  raw: number | null;
};
export type YCategoryResult = {
  code: string; name: string; max_points: number;
  earned: number; unlocked_max: number; items: YItemResult[];
};
export type YLeagueResult = {
  categories: YCategoryResult[];
  total_earned: number;      // 解放済み項目で取った点
  unlocked_max: number;      // 解放済み項目の満点
  full_max: number;          // 全項目の満点（200）
  achievement_rate: number | null; // earned / unlocked_max
};

// 点数を計算する。items/categories/thresholds はその期のDB設定、metrics は店の実績から算出済み。
export function computeYLeague(
  categories: YCategory[],
  items: YItem[],
  thresholdsByItem: Record<string, YBand[]>,
  metrics: YMetrics
): YLeagueResult {
  const cats = [...categories].sort((a, b) => a.sort_order - b.sort_order);
  const result: YCategoryResult[] = [];
  let totalEarned = 0, unlockedMax = 0, fullMax = 0;

  for (const cat of cats) {
    const its = items.filter((i) => i.category_code === cat.code).sort((a, b) => a.sort_order - b.sort_order);
    const itemResults: YItemResult[] = [];
    let earned = 0, catUnlockedMax = 0;
    for (const it of its) {
      fullMax += it.max_points;
      const scored = isScored(it.unlock_stage);
      const locked = it.unlock_stage === "未解放";
      let points: number | null = null;
      let raw: number | null = null;
      if (scored && it.auto && it.metric_key) {
        raw = (metrics as Record<string, number | null | undefined>)[it.metric_key] ?? null;
        points = scoreBand(thresholdsByItem[it.code] || [], raw);
        earned += points;
        catUnlockedMax += it.max_points;
      }
      itemResults.push({
        category_code: cat.code, code: it.code, name: it.name,
        max_points: it.max_points, points, stage: it.unlock_stage,
        scored, locked, auto: it.auto, raw,
      });
    }
    totalEarned += earned;
    unlockedMax += catUnlockedMax;
    result.push({ code: cat.code, name: cat.name, max_points: cat.max_points, earned, unlocked_max: catUnlockedMax, items: itemResults });
  }

  return {
    categories: result,
    total_earned: totalEarned,
    unlocked_max: unlockedMax,
    full_max: fullMax,
    achievement_rate: unlockedMax > 0 ? totalEarned / unlockedMax : null,
  };
}
