import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Noto_Sans_JP } from "next/font/google";
import "./globals.css";
import { createClient } from "@/lib/supabase/server";
import { resolvePwa } from "@/lib/pwa";
import LineBrowserNotice from "@/components/LineBrowserNotice";

const notoSansJp = Noto_Sans_JP({
  variable: "--font-noto-sans-jp",
  subsets: ["latin"],
  weight: ["400", "500", "700", "900"],
});

// タブ名・ホーム画面アプリ（PWA）の設定：会社のURLは会社ごとの名前・アイコン・色（host_pwa から）。
export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const supabase = await createClient();
  const pwa = await resolvePwa(supabase, h.get("host"));
  const title = pwa.name;
  const base: Metadata = {
    title,
    description: pwa.kind === "tenant" ? `${pwa.name}｜DO'reS` : "DO'reS 運営",
    appleWebApp: { capable: true, statusBarStyle: "black-translucent", title },
    icons: {
      icon: pwa.icons.map((i) => ({ url: i.src, sizes: i.sizes, type: i.type })),
      // iPhoneのホーム画面アイコン：180pxのPNGを確実に渡す（sizes明記＋版の印は src 側に付与済み）
      apple: [{ url: pwa.appleTouch, sizes: "180x180", type: "image/png" }],
    },
  };
  // 登録ホストのときだけ manifest を出す（未登録URLでは出さない）
  if (pwa.kind !== "unknown") base.manifest = "/manifest.webmanifest";
  return base;
}

export async function generateViewport(): Promise<Viewport> {
  const h = await headers();
  const supabase = await createClient();
  const pwa = await resolvePwa(supabase, h.get("host"));
  return {
    themeColor: pwa.themeColor,
    viewportFit: "cover", // ステータスバーと背景がなじむように（black-translucent）
  };
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className={`${notoSansJp.variable} h-full`}>
      <body className="min-h-full bg-neutral-900 text-white antialiased">
        <LineBrowserNotice />
        {children}
      </body>
    </html>
  );
}
