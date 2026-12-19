/* sw.js: simpan berkas situs di HP supaya bisa dibuka tanpa sinyal.
   Strategi: tampilkan versi tersimpan dulu, lalu perbarui di latar belakang.
   Naikkan VERSI setiap kali berkas situs diubah. */
const VERSI = 'hitung-pipa-v3';
const BERKAS = ['./', 'index.html', 'style.css', 'detector.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSI).then((c) => c.addAll(BERKAS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSI).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(VERSI).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((hit) => {
        const jaringan = fetch(req).then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => hit);
        return hit || jaringan;
      })
    )
  );
});
