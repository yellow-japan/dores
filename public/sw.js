// DO'reS Service Worker（最小限）
//  目的：Android の「インストール」と、将来のスマホ通知の土台。
//  守ること：ログイン画面・個人データ・API は保存(キャッシュ)しない。
//           保存してよいのは、誰が見てもよい見た目のファイル（アイコン等 /pwa/）だけ。
//  新しい版を出したら、古いキャッシュを捨てて切り替わる（skipWaiting / clients.claim）。
const CACHE = "dores-static-v1";
const SAFE_PREFIX = "/pwa/"; // 公開の見た目ファイルだけ

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;

  // 安全な見た目ファイルだけキャッシュ。それ以外(ページ・API・ログイン・個人データ)は素通し＝保存しない。
  if (!url.pathname.startsWith(SAFE_PREFIX)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        return hit || Response.error();
      }
    })(),
  );
});
