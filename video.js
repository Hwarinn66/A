/* video.js: hitung pipa dari video. Semua diproses di HP, tidak ada unggahan.
 *
 * Alur: ambil beberapa frame per detik -> model ML mencari pipa di tiap frame ->
 * peta.js (di Web Worker) menyatukan frame jadi satu peta tumpukan -> model dijalankan
 * sekali lagi di peta untuk mengisi pipa yang terlewat -> tiap pipa diberi satu nomor.
 *
 * Supaya cepat, tiga pekerjaan berjalan bersamaan: video dibaca selagi model bekerja, dan
 * tiap frame langsung dikirim ke peta.js begitu pipanya ditemukan.
 *
 * Belasan frame dijajar dalam satu masukan model, dengan dua ukuran selang-seling supaya pipa besar dan
 * kecil sama-sama kebagian ukuran yang pas. Ukuran yang lebih besar (lebih lambat) baru dicoba bila di
 * beberapa frame pertama pipanya hampir tidak terlihat atau terlalu kecil.
 */
(function (global) {
  'use strict';

  const CFG = {
    fps: 6, fpsMin: 4,        // potongan per detik
    maksFrame: 150,           // batas supaya memori dan waktu di HP wajar
    sisi: 640,                // ukuran frame untuk menyusun peta
    // pilihan ukuran frame di masukan model, sebagai bagian dari ukuran masukan; dari yang tercepat
    skala: [[0.267, 0.329], [0.483], [1]],
    lebihBaik: 1.15,          // ukuran lebih besar (lebih lambat) dipakai hanya bila hasilnya jelas lebih baik
    cukup: 0.15,              // bagian gambar yang tertutup pipa; kalau sudah segini ...
    pipaMin: 13,              // ... dan sisi pipanya di masukan model minimal segini (px), ukuran lain tidak dicoba
    diameterPeta: 56          // garis tengah pipa di masukan model saat memeriksa peta (px), selama petanya muat
  };

  const err = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };
  const tunggu = (el, ev, ms) => new Promise((ok, no) => {
    let t = 0; const ya = () => { bersih(); ok(); }, tak = () => { bersih(); no(err('video')); };
    const bersih = () => { clearTimeout(t); el.removeEventListener(ev, ya); el.removeEventListener('error', tak); };
    el.addEventListener(ev, ya); el.addEventListener('error', tak); t = setTimeout(tak, ms);
  });

  /* Buka video. Hasil: { el, url, w, h, dur } */
  async function buka(file) {
    const el = document.createElement('video'), url = URL.createObjectURL(file);
    el.muted = true; el.playsInline = true; el.preload = 'auto';
    try {
      const p = tunggu(el, 'loadeddata', 20000); el.src = url; el.load(); await p;
      if (!isFinite(el.duration)) { const q = tunggu(el, 'durationchange', 8000); el.currentTime = 1e7; await q.catch(() => {}); }   // rekaman tanpa keterangan durasi
      if (!el.videoWidth || !isFinite(el.duration) || el.duration <= 0) throw err('video');
      await cari(el, 0);
    } catch (e) { URL.revokeObjectURL(url); throw err('video'); }
    return { el, url, w: el.videoWidth, h: el.videoHeight, dur: el.duration };
  }

  async function cari(el, t) {
    t = Math.max(0, Math.min(el.duration - 0.02, t));
    if (Math.abs(el.currentTime - t) < 1e-3 && el.readyState >= 2 && !el.seeking) return;
    const p = tunggu(el, 'seeked', 15000); el.currentTime = t; await p;
  }

  /* Ambil gambar di saat-saat T sambil video diputar, untuk HP yang lambat melompat ke tiap saat. ambil(i, t) dipanggil
     untuk tiap saat yang tertangkap; penuh() benar: berhenti dulu sampai lega() selesai. Hasil: nomor yang tidak tertangkap. */
  async function sambilPutar(el, T, daftar, ambil, penuh, lega, henti) {
    const sisa = daftar.slice(); await cari(el, Math.max(0, T[sisa[0]] - 0.02)); el.muted = true; el.playbackRate = 2;
    await new Promise((ok) => {
      let akhir = performance.now(), jeda = false, usai = false;
      const selesai = () => { if (usai) return; usai = true; clearInterval(jaga); el.removeEventListener('ended', selesai); el.pause(); el.playbackRate = 1; ok(); };
      const putar = () => el.play().catch(() => selesai());
      const jaga = setInterval(() => { if (henti() || (!jeda && performance.now() - akhir > 2500)) selesai(); }, 200);
      const langkah = async (_, m) => {
        if (usai) return; akhir = performance.now(); const t = m.mediaTime;
        while (sisa.length > 1 && T[sisa[1]] <= t) ambil.lewat(sisa.shift());                  // terlewat: gambarnya datang terlalu lambat
        if (sisa.length && t >= T[sisa[0]] - 0.012) ambil(sisa.shift(), t);
        if (!sisa.length) { selesai(); return; }
        if (penuh()) { jeda = true; el.pause(); await lega(); jeda = false; akhir = performance.now(); if (usai || henti()) { selesai(); return; } el.requestVideoFrameCallback(langkah); putar(); return; }
        el.requestVideoFrameCallback(langkah);
      };
      el.addEventListener('ended', selesai); el.requestVideoFrameCallback(langkah); putar();
    });
    return sisa;
  }

  function potret(el, sisi) {
    const r = Math.min(1, sisi / Math.max(el.videoWidth, el.videoHeight)), c = document.createElement('canvas');
    c.width = Math.round(el.videoWidth * r); c.height = Math.round(el.videoHeight * r);
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(el, 0, 0, c.width, c.height);
    return c;
  }

  // skala: ukuran frame selang-seling (bagian dari sisi masukan model)
  function deteksi(list, skala) {
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h);
    return PipaML.detectMany(list, { side: skala.map((k) => k * S), conf: 0.1, iou: 0.5 });
  }

  /* ---------- ukuran frame yang paling cocok untuk model ---------- */

  /* Seberapa pas suatu ukuran: bagian gambar yang tertutup kotak pipa. Di ukuran yang salah model malah menemukan
     banyak kotak kecil (tulisan, celah), jadi jumlah kotak tidak bisa dipakai. px: ukuran pipa di masukan model. */
  function ukur(D, C, skala, yakin) {
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), px = []; let luas = 0;
    D.forEach((d, i) => { for (const k of d) { if (k[4] < yakin) continue; const a = (k[2] - k[0]) * (k[3] - k[1]); luas += k[4] * a / (C[i].width * C[i].height); px.push(Math.sqrt(a) / Math.max(C[i].width, C[i].height) * skala[i % skala.length] * S); } });
    px.sort((p, q) => p - q);
    return { luas: luas / D.length, px: px.length ? px[px.length >> 1] : 0 };
  }

  /* contoh: [{ besar, kecil }] canvas dari beberapa saat di video. Hasil: { skala, D } dengan D = kotak di contoh. */
  async function pilihSkala(contoh, sisiUntuk, yakin, cek) {
    const uji = async (skala) => { const C = contoh.map((c) => sisiUntuk(skala) > CFG.sisi ? c.besar : c.kecil), D = await deteksi(C, skala); cek(); return { skala, D, C, ...ukur(D, C, skala, yakin) }; };
    let best = null, sebelum = null;
    for (const skala of CFG.skala) {
      const r = await uji(skala);
      if (!best || r.luas > best.luas * CFG.lebihBaik || (best.px < CFG.pipaMin && r.luas > 0.95 * best.luas)) best = r;
      if ((best.luas >= CFG.cukup && best.px >= CFG.pipaMin) || (sebelum && r.luas < 0.8 * sebelum.luas)) break;     // sudah pas, atau sudah lewat ukuran terbaiknya
      sebelum = r;
    }
    return best;
  }

  /* Proses video. opsi:
     yakin: ambang keyakinan; titik: { x, y } bagian 0..1 dari frame pertama (pipa di blok yang dipilih);
     onProgress(teks, 0..1); batal: { ya: false } -> isi ya = true untuk berhenti. */
  async function proses(v, opt) {
    const maju = opt.onProgress || (() => {}), batal = opt.batal || {}, t0 = performance.now(), waktu = { model: 0, baca: 0 };
    const yakin = opt.yakin + (PipaML.info.ringan ? 0.05 : 0);          // keyakinan model ringan sedikit lebih tinggi dari aslinya
    const fps = Math.max(CFG.fpsMin, Math.min(CFG.fps, CFG.maksFrame / v.dur)), T = [];
    for (let t = 0; t < v.dur - 0.01 && T.length < CFG.maksFrame; t += 1 / fps) T.push(t);
    if (T.length < 4) throw err('pendek');
    const terpotong = T[T.length - 1] < v.dur - 1.5 / fps, N = T.length, lompat = N > 60 ? 2 : 1;
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), besar = Math.max(CFG.sisi, Math.min(PipaML.info.size.w, 1280));
    const sisiUntuk = (skala) => Math.max(CFG.sisi, Math.min(besar, Math.round(Math.max(...skala) * S)));

    // peta.js bekerja di latar belakang sejak frame pertama selesai
    const W = new Worker('peta.js'); let galat = null, terima = 0, pesan = null, tiba = null, rapi = null, selesai = false;
    W.onerror = (e) => { e.preventDefault && e.preventDefault(); galat = galat || err('galat', e.message); tiba && tiba(); };
    W.onmessage = (ev) => { const m = ev.data; if (m.jenis === 'terima') terima++; else if (m.jenis === 'gerak') { if (rapi) rapi(m); } else if (m.jenis === 'gagal') { galat = galat || err(m.kode, m.pesan); if (rapi) rapi(null); } else if (m.jenis === 'maju') maju('Menyusun peta', m.f); else pesan = m; tiba && tiba(); };
    const cek = () => { if (batal.ya) throw err('batal'); if (galat) throw galat; };
    const tungguPesan = async (sela) => { while (!pesan) { cek(); if (sela) sela(); await new Promise((r) => { tiba = r; setTimeout(r, 250); }); } cek(); const m = pesan; pesan = null; return m; };
    const info = new Array(N); let siap = 0;
    const kirim = (i, c, det) => {
      const k = Math.max(c.width, c.height) > CFG.sisi ? kecil(c) : c, w = k.width, h = k.height, n = w * h, r = w / c.width;
      const d = k.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, gray = new Uint8Array(n), rgb = i % lompat === 0 ? new Uint8Array(3 * n) : null;
      for (let a = 0, p = 0; a < n; a++, p += 4) { gray[a] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8; if (rgb) { rgb[3 * a] = d[p]; rgb[3 * a + 1] = d[p + 1]; rgb[3 * a + 2] = d[p + 2]; } }
      info[i] = { t: T[i], w, h, k: Putar.setengah(gray, w, h) };          // k: gambar kecil untuk mengikuti gerak kamera saat video diputar
      W.postMessage({ jenis: 'frame', i, f: { t: T[i], w, h, gray, rgb, det: det.map((b) => [b[0] * r, b[1] * r, b[2] * r, b[3] * r, b[4]]) } }, rgb ? [gray.buffer, rgb.buffer] : [gray.buffer]);
      maju('Membaca video', ++siap / N);
    };

    try {
      // 1. ukuran frame, dicoba di 5 saat yang tersebar; hasilnya langsung dipakai untuk frame-frame itu
      maju('Menyiapkan', 0);
      const awal = [...new Set([0, 1, 2, 3, 4].map((i) => Math.floor((i + 0.5) * N / 5)))], contoh = [];
      const lompatan = [];
      for (const i of awal) { const a = performance.now(); await cari(v.el, T[i]); lompatan.push(performance.now() - a); cek(); contoh.push({ besar: potret(v.el, besar), kecil: potret(v.el, CFG.sisi) }); }
      const { skala, D: Da, C: Ca } = await pilihSkala(contoh, sisiUntuk, yakin, cek);
      contoh.length = 0; awal.forEach((i, q) => kirim(i, Ca[q], Da[q]));
      waktu.pilih = performance.now() - t0;

      // 2. pembaca video dan model berjalan bergantian tanpa saling menunggu: saat model bekerja, video sudah maju ke frame berikutnya
      const sisi = sisiUntuk(skala), m1 = PipaML.muat(v.w, v.h, Math.round(Math.max(...skala) * S)), kel = Math.max(4, m1.nx * m1.ny), sisa = T.map((_, i) => i).filter((i) => awal.indexOf(i) < 0);
      const antre = []; let habis = false, henti = false, salah = null, bangun = null, lega = null;
      const colek = () => { const f = bangun; bangun = null; if (f) f(); }, longgar = () => { const f = lega; lega = null; if (f) f(); };
      const penuh = () => antre.length >= 2 * kel && !henti, tungguLega = async () => { while (penuh()) await new Promise((r) => { lega = r; }); }, simpanFrame = (i) => { antre.push({ i, c: potret(v.el, sisi) }); colek(); };
      (async () => {
        let perlu = sisa; const lompat1 = lompatan.sort((a, b) => a - b)[lompatan.length >> 1];
        if (v.el.requestVideoFrameCallback && lompat1 > 500 / fps) {       // melompat lebih lama daripada memutar video dua kali kecepatan
          const ambil = (i, t) => { T[i] = t; simpanFrame(i); }, lewat = []; ambil.lewat = (i) => lewat.push(i);
          perlu = await sambilPutar(v.el, T, sisa, ambil, penuh, tungguLega, () => henti || batal.ya); perlu = lewat.concat(perlu);
        }
        for (const i of perlu) {
          await tungguLega(); if (henti) return; cek(); await cari(v.el, T[i]);
          if (henti) return; cek(); simpanFrame(i);
        }
      })().catch((e) => { salah = e; }).finally(() => { habis = true; colek(); });
      try {
        for (;;) {
          let t = performance.now(); while (antre.length < kel && !habis) await new Promise((r) => { bangun = r; }); waktu.baca += performance.now() - t;
          if (salah) throw salah; cek(); if (!antre.length) break;
          const part = antre.splice(0, kel); longgar();
          t = performance.now(); const D = await deteksi(part.map((p) => p.c), skala); waktu.model += performance.now() - t; cek();
          part.forEach((p, q) => kirim(p.i, p.c, D[q]));
        }
      } finally { henti = true; longgar(); }

      // 3. peta disusun, lalu diperiksa model sekali lagi untuk mencari pipa yang belum bernomor
      let t = performance.now();
      W.postMessage({ jenis: 'susun', yakin, titik: opt.titik ? { f: 0, x: opt.titik.x * info[0].w, y: opt.titik.y * info[0].h } : null });
      const P = await tungguPesan(() => { if (terima < N) maju('Mencocokkan frame', terima / N); }); waktu.peta = performance.now() - t; t = performance.now();
      maju('Memeriksa peta', 0.5);
      const c = kanvas(P.peta), sisiPeta = Math.min(S, Math.max(c.width, c.height) * CFG.diameterPeta / (2 * P.peta.sc)), [kotak] = await PipaML.detectMany([c], { side: sisiPeta, conf: 0.3, iou: 0.5 }); cek();
      W.postMessage({ jenis: 'isi', kotak });
      const m = await tungguPesan(); waktu.periksa = performance.now() - t;
      const R = { peta: kanvas(m.peta), pipa: m.pipa, bidang: m.bidang, frames: info, baris: m.baris, lain: m.lain, kamera: m.kamera, terpotong, ms: performance.now() - t0, waktu, skala, gerak: null };
      // jumlahnya sudah ada; letak kotak untuk video menyusul
      t = performance.now(); selesai = true;
      R.rapi = new Promise((ok) => { rapi = (g) => { rapi = null; W.terminate(); if (g) { R.gerak = { H: g.H, X: g.X, K: g.K, T: g.T }; waktu.kotak = performance.now() - t; } ok(R.gerak); }; W.onerror = () => rapi && rapi(null); });
      R.tutup = () => { if (rapi) rapi(null); };
      return R;
    } finally { if (!selesai) W.terminate(); }
  }

  function kecil(c) { const r = CFG.sisi / Math.max(c.width, c.height), k = document.createElement('canvas'); k.width = Math.round(c.width * r); k.height = Math.round(c.height * r); const x = k.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, k.width, k.height); return k; }
  function kanvas(p) { const c = document.createElement('canvas'); c.width = p.W; c.height = p.H; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.data), p.W, p.H), 0, 0); return c; }

  global.VideoPipa = { CFG, buka, proses, potret, cari };
})(window);
