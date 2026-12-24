/* video.js: hitung pipa dari video. Semua diproses di HP, tidak ada unggahan.
 *
 * Alur: ambil beberapa frame per detik -> model ML mencari pipa di tiap frame ->
 * peta.js (di Web Worker) menyatukan frame jadi satu peta tumpukan -> model dijalankan
 * sekali lagi di peta untuk mengisi pipa yang terlewat -> tiap pipa diberi satu nomor.
 *
 * Saat model diganti (model/pipa.onnx), tidak ada yang perlu diubah di sini: ukuran frame
 * yang paling cocok untuk model dipilih otomatis lewat beberapa frame percobaan.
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
      const g = o.filter((b) => iou(o[0], b) > 0.45); let s = 0, c = 0; const m = [0, 0, 0, 0];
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

  /* Proses video. opsi:
     yakin: ambang keyakinan; titik: { x, y } bagian 0..1 dari frame pertama (pipa di blok yang dipilih);
     onProgress(teks, 0..1); batal: { ya: false } -> isi ya = true untuk berhenti. */
  async function proses(v, opt) {
    const maju = opt.onProgress || (() => {}), batal = opt.batal || {}, cek = () => { if (batal.ya) throw err('batal'); }, t0 = performance.now(), waktu = {};
    const tanda = (n) => { waktu[n] = Math.round(performance.now() - t0); };
    const fps = Math.max(CFG.fpsMin, Math.min(CFG.fps, CFG.maksFrame / v.dur)), T = [];
    for (let t = 0; t < v.dur - 0.01 && T.length < CFG.maksFrame; t += 1 / fps) T.push(t);
    if (T.length < 4) throw err('pendek');
    const terpotong = T[T.length - 1] < v.dur - 1.5 / fps;

    // ukuran frame yang paling cocok untuk model
    maju('Menyiapkan', 0);
    const contoh = [], besar = Math.max(CFG.sisi, Math.min(PipaML.info.size.w, 1280));
    for (let i = 0; i < 5; i++) { await cari(v.el, T[Math.floor((i + 0.5) * T.length / 5)]); contoh.push(potret(v.el, besar)); cek(); }
    let skala = CFG.skala[0], nilai = -1;
    for (const s of CFG.skala) {
      const d = await deteksi(contoh, s); cek();
      // ukuran yang tepat membuat kotak pipa menutupi sebagian besar gambar; di ukuran yang salah
      // model malah menemukan banyak kotak kecil (tulisan, celah), jadi jumlah kotak tidak bisa dipakai
      const n = d.reduce((a, b, i) => a + b.filter((k) => k[4] >= opt.yakin).reduce((x, k) => x + k[4] * (k[2] - k[0]) * (k[3] - k[1]), 0) / (contoh[i].width * contoh[i].height), 0);
      if (nilai < 0 || n > nilai * CFG.lebihBaik) { nilai = Math.max(n, 1e-6); skala = s; }
    }
    tanda('skala');

    // ambil frame dan cari pipanya, sedikit demi sedikit supaya hemat memori
    const S = Math.min(PipaML.info.size.w, PipaML.info.size.h), n1 = Math.max(1, Math.floor(S / (Math.max(...skala) * S + 4))), kel = Math.max(4, n1 * n1), sisi = Math.max(CFG.sisi, Math.min(besar, Math.round(Math.max(...skala) * S)));
    const frames = [], lompat = T.length > 60 ? 2 : 1;
    for (let q = 0; q < T.length; q += kel) {
      const part = [];
      for (let i = q; i < Math.min(T.length, q + kel); i++) {
        await cari(v.el, T[i]); cek(); const c = potret(v.el, sisi); part.push(c);
        const k = Math.max(c.width, c.height) > CFG.sisi ? kecil(c) : c, d = k.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, k.width, k.height).data, n = k.width * k.height;
        const gray = new Uint8Array(n), rgb = i % lompat === 0 ? new Uint8Array(3 * n) : null;
        for (let a = 0, p = 0; a < n; a++, p += 4) { gray[a] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8; if (rgb) { rgb[3 * a] = d[p]; rgb[3 * a + 1] = d[p + 1]; rgb[3 * a + 2] = d[p + 2]; } }
        frames.push({ t: T[i], w: k.width, h: k.height, gray, rgb });
        maju('Membaca video', frames.length / T.length);
      }
      const D = await deteksi(part, skala); cek();
      D.forEach((d, i) => { const f = frames[q + i], r = f.w / part[i].width; f.det = d.map((b) => [b[0] * r, b[1] * r, b[2] * r, b[3] * r, b[4]]); });
    }
    tanda('deteksi');
    const info = frames.map((f) => ({ t: f.t, w: f.w, h: f.h }));

    // peta disusun di latar belakang
    const W = new Worker('peta.js');
    try {
      return await new Promise((ok, no) => {
        const jaga = setInterval(() => { if (batal.ya) no(err('batal')); }, 200); const usai = (f) => (x) => { clearInterval(jaga); f(x); }; ok = usai(ok); no = usai(no);
        W.onerror = (e) => { e.preventDefault && e.preventDefault(); no(err('galat', e.message)); };
        W.onmessage = async (ev) => {
          const m = ev.data;
          try {
            if (m.jenis === 'maju') maju(m.tahap === 'ciri' ? 'Mengenali pipa' : m.tahap === 'cocok' ? 'Mencocokkan frame' : 'Menyusun peta', m.f);
            else if (m.jenis === 'gagal') no(err(m.kode, m.pesan));
            else if (m.jenis === 'peta') {
              tanda('susun'); maju('Memeriksa peta', 0.5);
              const c = kanvas(m.peta), L = Math.max(c.width, c.height); let kotak = [];
              for (const d of CFG.diameterPeta) {
                const s = L * d / (2 * m.peta.sc);
                if (s <= S) kotak = kotak.concat((await PipaML.detectMany([c], { side: s, conf: 0.3, iou: 0.5 }))[0]);
                else kotak = kotak.concat((await PipaML.detect(c, { conf: 0.3, iou: 0.5, tiles: s > 1.8 * S ? 3 : 2 })).boxes.map((b) => [b.x1, b.y1, b.x2, b.y2, b.score]));
              }
              W.postMessage({ jenis: 'isi', kotak });
            } else if (m.jenis === 'hasil') {
              tanda('selesai');
              ok({ peta: kanvas(m.peta), pipa: m.pipa, kotak: new Float32Array(m.kotak), np: m.np, frames: info, baris: m.baris, lain: m.lain, kamera: m.kamera, terpotong, ms: performance.now() - t0, waktu, skala });
            }
          } catch (e) { no(e); }
        };
        W.postMessage({ jenis: 'susun', frames, yakin: opt.yakin, titik: opt.titik ? { f: 0, x: opt.titik.x * info[0].w, y: opt.titik.y * info[0].h } : null }, [].concat(...frames.map((f) => f.rgb ? [f.gray.buffer, f.rgb.buffer] : [f.gray.buffer])));
      });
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
