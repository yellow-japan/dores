import StatusCard from "@/components/ui/StatusCard";

// ページが見つからないとき（英語の 404 のかわり）
export default function NotFound() {
  return <StatusCard title="ページが見つかりません" text="URL がまちがっているか、ページがなくなりました。" />;
}
