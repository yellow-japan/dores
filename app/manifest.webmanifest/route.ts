import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { resolvePwa } from "@/lib/pwa";

// 会社ごとの Web App Manifest（URL=ホストから会社を判定）。未登録ホストでは出さない。
export const dynamic = "force-dynamic";

export async function GET() {
  const h = await headers();
  const supabase = await createClient();
  const pwa = await resolvePwa(supabase, h.get("host"));
  if (pwa.kind === "unknown") {
    return new Response("Not found", { status: 404 });
  }
  const manifest = {
    name: pwa.name,
    short_name: pwa.name,
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    lang: "ja",
    dir: "ltr",
    background_color: pwa.backgroundColor,
    theme_color: pwa.themeColor,
    icons: pwa.icons,
  };
  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
