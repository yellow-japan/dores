import type { CSSProperties } from "react";

// 背景の写真の style。アプリ同梱の写真（/default-bg.jpg・/yellow-bg.jpg）は、
// スマホ用（幅1080）とパソコン用の WebP を使う（globals.css の .dores-bg-img で幅により切りかえ。WebP が使えないときは元の jpg）。
// それ以外（会社が Storage に入れた画像など）はそのまま。
const BUNDLED: Record<string, string> = { "/default-bg.jpg": "/default-bg", "/yellow-bg.jpg": "/yellow-bg" };

export function bgImageStyle(url: string): { className: string; style: CSSProperties } {
  const base = BUNDLED[url];
  if (!base) return { className: "", style: { backgroundImage: `url(${url})` } };
  return {
    className: "dores-bg-img",
    style: {
      ["--bg-jpg" as string]: `url(${url})`,
      ["--bg-m" as string]: `url(${base}-m.webp)`,
      ["--bg-d" as string]: `url(${base}-d.webp)`,
    } as CSSProperties,
  };
}
