import { notFound } from "next/navigation";
import AppShell from "@/components/AppShell";
import AppsLaunchpad, { type AppItem } from "@/components/AppsLaunchpad";

// レイアウト確認・画面写真用（認証なし・サンプルデータ）。本番では 404。
export default function PreviewApps() {
  if (process.env.NODE_ENV === "production") notFound();
  const it = (key: string, name: string, category: string, description: string | null = null, state: AppItem["state"] = "available"): AppItem =>
    ({ key, name, category, description, state, href: "/preview" });
  const groups = [
    { code: "daily", label: "毎日つかう", items: [it("daily_report", "日報", "daily", "今日のことを書く"), it("tasks", "タスク", "daily"), it("calendar", "カレンダー", "daily"), it("notices", "お知らせ", "daily"), it("notifications", "スマホの通知", "daily")] },
    { code: "store", label: "お店", items: [it("store_page", "店舗ページ", "store", "売上・予算・ミーティング"), it("shifts", "シフト", "store"), it("timecard", "タイムカード", "store"), it("labor_sim", "人時売上シミュレーター", "store"), it("store_staff_list", "アルバイト所属一覧", "store"), it("store_pl", "PL（損益）", "store", null, "preparing")] },
    { code: "people", label: "人", items: [it("people", "人材", "people"), it("recruiting", "採用", "people"), it("dept_page", "部署", "people")] },
    { code: "learn", label: "学ぶ", items: [it("library", "ライブラリー", "learn", "レシピ・マニュアル")] },
  ];
  return (
    <AppShell companyName="テスト株式会社" storeName="テスト店舗A" backgroundUrl="/default-bg.jpg" showPrivate>
      <AppsLaunchpad groups={groups} catLabel="" />
    </AppShell>
  );
}
