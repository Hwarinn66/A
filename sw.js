/* sw.js: simpan berkas situs di HP supaya bisa dibuka tanpa sinyal.
   Strategi: ambil dari jaringan dulu supaya versi terbaru langsung tampil;
   kalau tidak ada sinyal, pakai salinan tersimpan.
   Naikkan VERSI setiap kali berkas situs diubah.

   Berkas besar (model di model/, ONNX Runtime di vendor/) tidak diunduh saat pasang.
   Berkas itu tersimpan sendiri saat pertama kali menghitung, di simpanan
   terpisah yang tidak ikut terhapus ketika VERSI naik. Kalau berkasnya diganti di GitHub,
   salinan di HP ikut diperbarui saat ada sinyal. */
const VERSI = 'hitung-pipa-v32';
const BESAR = 'hitung-pipa-besar';
const BERKAS = ['./', 'index.html', 'style.css', 'detector.js', 'ml.js', 'video.js', 'peta.js', 'putar.js', 'ukuran.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

// simpan semua berkas situs; cache: 'reload' supaya tidak menyimpan salinan lama dari cache browser
const simpanSemua = () => caches.open(VERSI).then((c) => c.addAll(BERKAS.map((u) => new Request(u, { cache: 'reload' }))));
let lengkap = null;
const lengkapi = () => lengkap || (lengkap = caches.open(VERSI).then(async (c) => { if ((await c.keys()).length < BERKAS.length) await simpanSemua(); }).catch(() => { lengkap = null; }));

self.addEventListener('install', (e) => {
  // Kunjungan pertama: langsung aktif, supaya halaman bisa segera dibuka ulang dengan isolasi (lihat isolate);
  // berkasnya disimpan menyusul. Pembaruan: berkas baru disimpan lengkap dulu, baru menggantikan yang lama.
  e.waitUntil(caches.keys().then((ks) => ks.some((k) => k !== VERSI && k !== BESAR) ? simpanSemua() : null).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSI && k !== BESAR).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Tambahkan header isolasi (COOP/COEP). GitHub Pages tidak bisa mengaturnya sendiri.
   Dengan isolasi, model di CPU HP boleh memakai beberapa inti sekaligus.
   Aman karena semua berkas situs berasal dari alamat yang sama. */
function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
  try {
    const h = new Headers(res.headers);
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (err) { return res; }
}

// simpan salinan, kecuali isinya sama dengan yang sudah tersimpan (hemat tulis untuk berkas besar)
async function keep(name, req, res) {
  const c = await caches.open(name);
  const old = await c.match(req, { ignoreSearch: true });
  if (old) {
    const et = res.headers.get('etag'), lm = res.headers.get('last-modified');
    if ((et && old.headers.get('etag') === et) || (!et && lm && old.headers.get('last-modified') === lm)) return;
  }
  await c.put(req, res);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const name = /\/(vendor|model)\//.test(url.pathname) ? BESAR : VERSI;
  if (req.mode === 'navigate') e.waitUntil(lengkapi());
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok && res.type === 'basic') e.waitUntil(keep(name, req, res.clone()).catch(() => {}));
        return isolate(res);
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => {
        if (hit) return isolate(hit);
        if (req.mode === 'navigate') return caches.match('index.html').then((r) => r ? isolate(r) : Response.error());
        return Response.error();
      }))
  );
});
