/* video.js: hitung pipa dari video. Semua diproses di HP, tidak ada unggahan.
 *
 * Alur: ambil beberapa frame per detik -> model ML mencari pipa di tiap frame ->
 * peta.js (di Web Worker) menyatukan frame jadi satu peta tumpukan -> model dijalankan
 * sekali lagi di peta untuk mengisi pipa yang terlewat -> tiap pipa diberi satu nomor.
 *
 * Supaya cepat, tiga pekerjaan berjalan bersamaan: video dibaca selagi model bekerja, dan
 * tiap frame langsung dikirim ke peta.js begitu pipanya ditemukan.
 *
 * Saat model diganti (model/pipa.onnx), tidak ada yang perlu diubah di sini: ukuran frame
 * yang paling cocok untuk model dipilih otomatis lewat beberapa frame percobaan, lalu diingat
 * di HP. Video berikutnya cukup dicek singkat; kalau jarak rekamnya jauh berbeda, dipilih ulang.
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
    cukup: 0.6,               // bagian gambar yang tertutup pipa; kalau sudah segini, ukuran lain tidak perlu dicoba
    ingat: 'hitung-pipa-skala',   // ukuran terpilih disimpan di HP dengan nama ini
    diameterPeta: [50, 62]    // garis tengah pipa di masukan model saat memeriksa peta (px)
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

  function potret(el, sisi) {
    const r = Math.min(1, sisi / Math.max(el.videoWidth, el.videoHeight)), c = document.createElement('canvas');
    c.width = Math.round(el.videoWidth * r); c.height = Math.round(el.videoHeight * r);
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(el, 0, 0, c.width, c.height);
    return c;
  }

  const iou = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i); };

  /* Gabungkan hasil beberapa ukuran: kotak yang sama dirata-rata, keyakinannya dibagi jumlah ukuran. */
  function satukan(sets) {
    let o = [].concat(...sets).sort((a, b) => b[4] - a[4]); const out = [];
    while (o.length) {
      const g = o.filter((b, i) => !i || iou(o[0], b) > 0.45); let s = 0, c = 0; const m = [0, 0, 0, 0];
      for (const b of g) { const w = b[4] * b[4]; s += w; c += b[4]; for (let i = 0; i < 4; i++) m[i] += w * b[i]; }
      out.push([m[0] / s, m[1] / s, m[2] / s, m[3] / s, Math.min(1, c / sets.length)]); const S = new Set(g); o = o.filter((b) => !S.has(b));
    }
    return out;
  }

  async function deteksi(list, skala, onBatch) {
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), sets = [];
    for (let i = 0; i < skala.length; i++) sets.push(await PipaML.detectMany(list, { side: skala[i] * S, conf: 0.1, iou: 0.5, onBatch: (f) => onBatch && onBatch((i + f) / skala.length) }));
    return list.map((_, i) => satukan(sets.map((s) => s[i])));
  }

  /* ---------- ukuran frame yang paling cocok untuk model ---------- */

  function ingatan() { try { const v = JSON.parse(localStorage.getItem(CFG.ingat)); return v && v.model === PipaML.info.id && Array.isArray(v.skala) ? v : null; } catch (e) { return null; } }
  function simpanIngatan(v) { try { localStorage.setItem(CFG.ingat, JSON.stringify(v)); } catch (e) { /* tidak wajib */ } }

  /* Seberapa pas suatu ukuran: bagian gambar yang tertutup kotak pipa. Di ukuran yang salah model malah menemukan
     banyak kotak kecil (tulisan, celah), jadi jumlah kotak tidak bisa dipakai. px: ukuran pipa di masukan model. */
  function ukur(D, C, skala, yakin) {
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), px = []; let luas = 0;
    D.forEach((d, i) => { for (const k of d) { if (k[4] < yakin) continue; const a = (k[2] - k[0]) * (k[3] - k[1]); luas += k[4] * a / (C[i].width * C[i].height); px.push(Math.sqrt(a) / Math.max(C[i].width, C[i].height) * Math.max(...skala) * S); } });
    px.sort((p, q) => p - q);
    return { luas: luas / D.length, px: px.length ? px[px.length >> 1] : 0 };
  }

  /* contoh: [{ besar, kecil }] canvas dari beberapa saat di video. Hasil: { skala, D } dengan D = kotak di contoh. */
  async function pilihSkala(contoh, sisiUntuk, yakin, cek) {
    const uji = async (skala) => { const C = contoh.map((c) => sisiUntuk(skala) > CFG.sisi ? c.besar : c.kecil), D = await deteksi(C, skala); cek(); return { skala, D, C, ...ukur(D, C, skala, yakin) }; };
    const lama = ingatan();
    if (lama) {
      const r = await uji(lama.skala), k = r.px / lama.px;
      if (r.luas >= Math.max(0.25, 0.6 * lama.luas) && k > 0.6 && k < 1.7) return r;            // jarak rekamnya mirip: langsung pakai
    }
    let best = null, sebelum = null;
    for (const skala of CFG.skala) {
      const r = await uji(skala);
      if (!best || r.luas > best.luas * CFG.lebihBaik) best = r;
      if (best.luas >= CFG.cukup || (sebelum && r.luas < 0.8 * sebelum.luas)) break;     // sudah pas, atau sudah lewat ukuran terbaiknya
      sebelum = r;
    }
    if (best.luas > 0.1) simpanIngatan({ model: PipaML.info.id, skala: best.skala, luas: best.luas, px: best.px });
    return best;
  }

  /* Proses video. opsi:
     yakin: ambang keyakinan; titik: { x, y } bagian 0..1 dari frame pertama (pipa di blok yang dipilih);
     onProgress(teks, 0..1); batal: { ya: false } -> isi ya = true untuk berhenti. */
  async function proses(v, opt) {
    const maju = opt.onProgress || (() => {}), batal = opt.batal || {}, t0 = performance.now(), waktu = { model: 0, baca: 0 };
    const fps = Math.max(CFG.fpsMin, Math.min(CFG.fps, CFG.maksFrame / v.dur)), T = [];
    for (let t = 0; t < v.dur - 0.01 && T.length < CFG.maksFrame; t += 1 / fps) T.push(t);
    if (T.length < 4) throw err('pendek');
    const terpotong = T[T.length - 1] < v.dur - 1.5 / fps, N = T.length, lompat = N > 60 ? 2 : 1;
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), besar = Math.max(CFG.sisi, Math.min(PipaML.info.size.w, 1280));
    const sisiUntuk = (skala) => Math.max(CFG.sisi, Math.min(besar, Math.round(Math.max(...skala) * S)));

    // peta.js bekerja di latar belakang sejak frame pertama selesai
    const W = new Worker('peta.js'); let galat = null, terima = 0, pesan = null, tiba = null;
    W.onerror = (e) => { e.preventDefault && e.preventDefault(); galat = galat || err('galat', e.message); tiba && tiba(); };
    W.onmessage = (ev) => { const m = ev.data; if (m.jenis === 'terima') terima++; else if (m.jenis === 'gagal') galat = galat || err(m.kode, m.pesan); else if (m.jenis === 'maju') maju('Menyusun peta', m.f); else pesan = m; tiba && tiba(); };
    const cek = () => { if (batal.ya) throw err('batal'); if (galat) throw galat; };
    const tungguPesan = async (sela) => { while (!pesan) { cek(); if (sela) sela(); await new Promise((r) => { tiba = r; setTimeout(r, 250); }); } cek(); const m = pesan; pesan = null; return m; };
    const info = new Array(N); let siap = 0;
    const kirim = (i, c, det) => {
      const k = Math.max(c.width, c.height) > CFG.sisi ? kecil(c) : c, w = k.width, h = k.height, n = w * h, r = w / c.width;
      const d = k.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, gray = new Uint8Array(n), rgb = i % lompat === 0 ? new Uint8Array(3 * n) : null;
      for (let a = 0, p = 0; a < n; a++, p += 4) { gray[a] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8; if (rgb) { rgb[3 * a] = d[p]; rgb[3 * a + 1] = d[p + 1]; rgb[3 * a + 2] = d[p + 2]; } }
      info[i] = { t: T[i], w, h };
      W.postMessage({ jenis: 'frame', i, f: { t: T[i], w, h, gray, rgb, det: det.map((b) => [b[0] * r, b[1] * r, b[2] * r, b[3] * r, b[4]]) } }, rgb ? [gray.buffer, rgb.buffer] : [gray.buffer]);
      maju('Membaca video', ++siap / N);
    };

    try {
      // 1. ukuran frame, dicoba di 5 saat yang tersebar; hasilnya langsung dipakai untuk frame-frame itu
      maju('Menyiapkan', 0);
      const awal = [...new Set([0, 1, 2, 3, 4].map((i) => Math.floor((i + 0.5) * N / 5)))], contoh = [];
      for (const i of awal) { await cari(v.el, T[i]); cek(); contoh.push({ besar: potret(v.el, besar), kecil: potret(v.el, CFG.sisi) }); }
      const { skala, D: Da, C: Ca } = await pilihSkala(contoh, sisiUntuk, opt.yakin, cek);
      contoh.length = 0; awal.forEach((i, q) => kirim(i, Ca[q], Da[q]));
      waktu.pilih = performance.now() - t0;

      // 2. pembaca video dan model berjalan bergantian tanpa saling menunggu: saat model bekerja, video sudah maju ke frame berikutnya
      const sisi = sisiUntuk(skala), m1 = PipaML.muat(v.w, v.h, Math.round(Math.max(...skala) * S)), kel = Math.max(4, m1.nx * m1.ny), sisa = T.map((_, i) => i).filter((i) => awal.indexOf(i) < 0);
      const antre = []; let habis = false, henti = false, salah = null, bangun = null, lega = null;
      const colek = () => { const f = bangun; bangun = null; if (f) f(); }, longgar = () => { const f = lega; lega = null; if (f) f(); };
      (async () => {
        for (const i of sisa) {
          while (antre.length >= 2 * kel && !henti) await new Promise((r) => { lega = r; });
          if (henti) return; cek(); await cari(v.el, T[i]);
          if (henti) return; cek(); antre.push({ i, c: potret(v.el, sisi) }); colek();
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
      W.postMessage({ jenis: 'susun', yakin: opt.yakin, titik: opt.titik ? { f: 0, x: opt.titik.x * info[0].w, y: opt.titik.y * info[0].h } : null });
      const P = await tungguPesan(() => { if (terima < N) maju('Mencocokkan frame', terima / N); }); waktu.peta = performance.now() - t; t = performance.now();
      maju('Memeriksa peta', 0.5);
      const c = kanvas(P.peta), L = Math.max(c.width, c.height); let kotak = [];
      for (const d of CFG.diameterPeta) {
        const s = L * d / (2 * P.peta.sc);
        if (s <= S) kotak = kotak.concat((await PipaML.detectMany([c], { side: s, conf: 0.3, iou: 0.5 }))[0]);
        else kotak = kotak.concat((await PipaML.detect(c, { conf: 0.3, iou: 0.5, tiles: s > 1.8 * S ? 3 : 2 })).boxes.map((b) => [b.x1, b.y1, b.x2, b.y2, b.score]));
        cek();
      }
      W.postMessage({ jenis: 'isi', kotak });
      const m = await tungguPesan(); waktu.periksa = performance.now() - t;
      return { peta: kanvas(m.peta), pipa: m.pipa, kotak: new Float32Array(m.kotak), np: m.np, frames: info, baris: m.baris, lain: m.lain, kamera: m.kamera, terpotong, ms: performance.now() - t0, waktu, skala };
    } finally { W.terminate(); }
  }

  function kecil(c) { const r = CFG.sisi / Math.max(c.width, c.height), k = document.createElement('canvas'); k.width = Math.round(c.width * r); k.height = Math.round(c.height * r); const x = k.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, k.width, k.height); return k; }
  function kanvas(p) { const c = document.createElement('canvas'); c.width = p.W; c.height = p.H; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.data), p.W, p.H), 0, 0); return c; }

  /* Gambar kotak bernomor di atas video pada waktu t. aktif: Set id pipa yang masih dihitung. */
  function gambarKotak(x, W, H, R, t, aktif) {
    const F = R.frames; let a = 0; while (a < F.length - 1 && F[a + 1].t <= t) a++;
    const b = Math.min(F.length - 1, a + 1), u = b > a ? Math.min(1, Math.max(0, (t - F[a].t) / (F[b].t - F[a].t))) : 0, sx = W / F[a].w, sy = H / F[a].h, K = R.kotak, np = R.np;
    x.clearRect(0, 0, W, H); let n = 0; const lw = Math.max(1.5, W / 360);
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    for (const p of R.pipa) {
      if (!aktif.has(p.id)) continue;
      const tl = F[p.lahir].t; if (tl > t + 1e-3) continue; n++;
      const i = 4 * (a * np + p.id), j = 4 * (b * np + p.id), A = !isNaN(K[i]), B = !isNaN(K[j]); if (!A && !B || (!A && u < 0.5) || (!B && u >= 0.5)) continue;
      const q = [0, 1, 2, 3].map((c) => A && B ? K[i + c] * (1 - u) + K[j + c] * u : A ? K[i + c] : K[j + c]), X = q[0] * sx, Y = q[1] * sy, w = (q[2] - q[0]) * sx, h = (q[3] - q[1]) * sy;
      x.lineWidth = lw * 2; x.strokeStyle = 'rgba(0,0,0,.7)'; x.strokeRect(X, Y, w, h);
      x.lineWidth = lw; x.strokeStyle = t - tl < 0.5 ? '#FFD400' : '#2BE37A'; x.strokeRect(X, Y, w, h);
      const fs = Math.max(9, Math.min(W / 18, w * 0.34)); x.font = '700 ' + fs + 'px system-ui, sans-serif'; x.lineWidth = fs / 5; x.strokeStyle = 'rgba(0,0,0,.8)'; x.strokeText(p.no, X + w / 2, Y + h / 2); x.fillStyle = '#fff'; x.fillText(p.no, X + w / 2, Y + h / 2);
    }
    return n;
  }

  global.VideoPipa = { CFG, buka, proses, potret, gambarKotak };
})(window);
