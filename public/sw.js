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

// スマホの通知（Web Push）。届いたら見出し＋本文を出す。押したら該当画面を開く。
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = data.title || "DO'reS";
  const options = {
    body: data.body || "",
    icon: "/pwa/icon-192.png",
    badge: "/pwa/badge.png",
    tag: data.tag || undefined,     // 同じ tag は上書き（通知欄を汚さない）
    data: { url: data.url || "/", n: data.tag || null },
  };
  const tasks = [self.registration.showNotification(title, options)];
  // アイコンの数字（未確認件数）。使えない端末は何もしない。
  if (typeof data.badge === "number" && "setAppBadge" in navigator) {
    try { tasks.push(data.badge > 0 ? navigator.setAppBadge(data.badge) : navigator.clearAppBadge()); } catch { /* ignore */ }
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  let url = d.url || "/";
  // 押して開いた1件を確認済みにできるよう、開く先に印を付ける（画面側で拾う）
  if (d.n) { url += (url.includes("?") ? "&" : "?") + "nr=" + encodeURIComponent(d.n); }
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if ("focus" in c) { c.navigate(url); return c.focus(); }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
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
