import { notFound } from "next/navigation";
import AppShell from "@/components/AppShell";
import TodayCard from "@/components/home/TodayCard";

// 今日カードの見た目の確認用（認証なし・架空の数字）。本番では 404。
export default function PreviewToday() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <AppShell companyName="テスト株式会社" storeName="テスト店舗A" backgroundUrl="/default-bg.jpg" showShift showPrivate>
      <div className="flex flex-col gap-4">
        <TodayCard card={{ kind: "part", today: { store: "テスト店舗A", times: ["17:00〜22:00"] }, next: null, deadline: { date: "12/5", daysLeft: 2 } }} />
        <TodayCard card={{ kind: "part", today: null, next: { date: "12/28", time: "11:00〜" }, deadline: null }} />
        <TodayCard card={{ kind: "store", storeId: "x", storeName: "テスト店舗A", daySales: 412300, dayRate: 1.04, forecast: 9876000, forecastRate: 0.97, seesSales: true, working: 7 }} />
        <TodayCard card={{ kind: "store", storeId: "x", storeName: "テスト店舗B", daySales: null, dayRate: null, forecast: null, forecastRate: null, seesSales: false, working: 4 }} />
        <TodayCard card={{ kind: "area", stores: [{ id: "a", name: "テスト店舗C", forecast: 7200000, rate: 0.91 }, { id: "b", name: "テスト店舗D", forecast: 8100000, rate: 0.98 }, { id: "c", name: "テスト店舗E", forecast: 9900000, rate: 1.06 }], more: 2 }} />
      </div>
    </AppShell>
  );
}
