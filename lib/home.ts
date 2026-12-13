import { widgetAvailable, stateOf, type FeatureState } from "@/lib/widgets";

export type HomeShow = {
  notices: boolean; calendar: boolean; myStore: boolean; shift: boolean; task: boolean; dailyReport: boolean;
  myPeoplePower: boolean; apps: boolean; store: boolean; people: boolean; recruiting: boolean; peopleAnalytics: boolean;
};

// 立場レベル(1アルバイト〜6本部)から、ホームに出す部品を決める。
//  ホーム本体と「見え方の確認」で同じロジックを使う（見え方がズレないように）。
export function homeShowFor(states: Map<string, FeatureState>, level: number): HomeShow {
  const isManager = level >= 4; // 店長以上
  const isStaff = level >= 3;   // 社員以上
  return {
    notices: widgetAvailable(states, "notices"),
    calendar: widgetAvailable(states, "calendar"),
    myStore: widgetAvailable(states, "myStore"),
    shift: widgetAvailable(states, "shift"),
    task: widgetAvailable(states, "task"),
    dailyReport: widgetAvailable(states, "dailyReport"),
    // 「わたしの人材力」はみんなに出す（代表＝運営メンバーだけホーム側で外す）
    myPeoplePower: widgetAvailable(states, "myPeoplePower"),
    apps: true,
    store: widgetAvailable(states, "myStore") && isStaff,
    people: stateOf(states, "people") === "available" && isManager,
    recruiting: stateOf(states, "recruiting") === "available" && isManager,
    peopleAnalytics: widgetAvailable(states, "peopleAnalytics") && isManager,
  };
}

export const LEVEL_LABEL: Record<number, string> = {
  1: "アルバイト", 2: "トップドリーマー", 3: "社員", 4: "店長", 5: "スーパーバイザー／マネージャー", 6: "本部",
};
