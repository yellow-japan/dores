import type { SupabaseClient } from "@supabase/supabase-js";

// URL(ホスト) → PWA（ホーム画面アプリ）の設定：会社名・アイコン・色。
//  アイコンの優先順位：会社がStorageに入れた分 → リポジトリ同梱(public/pwa/<slug>) → DO'reS 既定。
//  判定は host_pwa（definer・anon可・該当ホスト1件のみ・未登録は出さない）。

const BUNDLED = new Set(["yellow"]); // public/pwa/<slug>/ に同梱済みのスラッグ
const SUPA = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

export type PwaIcon = { src: string; sizes: string; type: string; purpose?: string };
export type PwaInfo = {
  kind: "platform" | "tenant" | "unknown";
  name: string;
  slug: string | null;
  themeColor: string;
  backgroundColor: string;
  icons: PwaIcon[];
  appleTouch: string;
};

const DEFAULTS = { theme: "#171717", bg: "#171717" };
function publicUrl(path: string) { return `${SUPA}/storage/v1/object/public/pwa-icons/${path}`; }

function iconSet(storagePath: string | null, slug: string | null): { icons: PwaIcon[]; appleTouch: string } {
  if (storagePath) {
    const base = storagePath.replace(/\/+$/, "");
    return {
      icons: [
        { src: publicUrl(`${base}/icon-192.png`), sizes: "192x192", type: "image/png" },
        { src: publicUrl(`${base}/icon-512.png`), sizes: "512x512", type: "image/png" },
        { src: publicUrl(`${base}/icon-maskable-512.png`), sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      appleTouch: publicUrl(`${base}/apple-touch-180.png`),
    };
  }
  if (slug && BUNDLED.has(slug)) {
    const b = `/pwa/${slug}`;
    return {
      icons: [
        { src: `${b}/icon-192.png`, sizes: "192x192", type: "image/png" },
        { src: `${b}/icon-512.png`, sizes: "512x512", type: "image/png" },
        { src: `${b}/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      appleTouch: `${b}/apple-touch-180.png`,
    };
  }
  return {
    icons: [
      { src: "/pwa/default/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/pwa/default/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
    appleTouch: "/pwa/default/icon.svg",
  };
}

export async function resolvePwa(supabase: SupabaseClient, host: string | null | undefined): Promise<PwaInfo> {
  const fallback = (kind: PwaInfo["kind"]): PwaInfo => ({
    kind, name: "DO'reS", slug: null, themeColor: DEFAULTS.theme, backgroundColor: DEFAULTS.bg, ...iconSet(null, null),
  });
  const h = (host ?? "").toLowerCase();
  try {
    const { data } = await supabase.rpc("host_pwa", { p_host: h });
    const row = (Array.isArray(data) ? data[0] : null) as
      | { kind: string; slug: string | null; display_name: string | null; icon_path: string | null; theme_color: string | null; background_color: string | null }
      | null;
    if (!row) return fallback("unknown");
    if (row.kind === "platform") return fallback("platform");
    return {
      kind: "tenant",
      name: row.display_name ?? "DO'reS",
      slug: row.slug ?? null,
      themeColor: row.theme_color ?? DEFAULTS.theme,
      backgroundColor: row.background_color ?? DEFAULTS.bg,
      ...iconSet(row.icon_path ?? null, row.slug ?? null),
    };
  } catch {
    return fallback("unknown");
  }
}
