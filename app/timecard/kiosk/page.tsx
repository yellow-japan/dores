"use client";
import dynamic from "next/dynamic";

// お店の iPad の打刻画面（ログイン不要・端末の鍵で認証）。中身は localStorage（端末の鍵・ためた打刻）を使うのでブラウザだけで描く。
const TimecardKiosk = dynamic(() => import("@/components/timecard/TimecardKiosk"), {
  ssr: false,
  loading: () => <div className="min-h-dvh" style={{ background: "#FFEEDB" }} />,
});

export default function TimecardKioskPage() {
  return <TimecardKiosk />;
}
