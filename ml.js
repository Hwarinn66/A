/* ml.js: deteksi ujung pipa, berpelindung maupun polos, dengan model YOLO berformat ONNX.
 *
 * Model dijalankan di HP pengguna lewat ONNX Runtime Web:
 *   - GPU HP (WebGPU) bila browser mendukung, kalau tidak
 *   - CPU HP (WebAssembly, memakai beberapa inti bila halaman terisolasi).
 * Tidak ada server: berkas model diunduh sekali dari situs ini, lalu disimpan di HP.
 *
 * Cara memasang model: taruh hasil ekspor di model/pipa.onnx (lihat model/README.md).
 * Format keluaran yang dikenali otomatis:
 *   - YOLOv8 / YOLO11 / YOLO26 biasa      [1, 4+kelas, N]   (perlu NMS, dikerjakan di sini)
 *   - YOLO26 end-to-end / ekspor nms=True [1, N, 6]          (x1, y1, x2, y2, skor, kelas)
 *   - YOLOv5                               [1, N, 5+kelas]   (dengan skor objek)
 *
 * PipaML.detect(gambar, opsi) mengembalikan
 *   { boxes: [{x1, y1, x2, y2, score, cls}], ms, tiles }  dalam koordinat piksel gambar asli.
 */
(function (global) {
  'use strict';

  const CFG = {
    model: 'model/pipa.onnx',   // ganti di sini kalau nama berkas modelnya lain
    ringan: 'model/pipa-ringan.onnx',   // model yang sama dalam bilangan 8 bit, untuk HP yang lambat (boleh tidak ada)
    lambat: 1200,               // satu putaran model lebih lama dari ini (ms): HP dianggap lambat pada kunjungan berikutnya
    ingat: 'hitung-pipa-lambat',
    ortDir: 'vendor/ort/',      // ONNX Runtime Web (salinan lokal, supaya jalan tanpa sinyal)
    maxCand: 40000,             // batas kandidat sebelum NMS, hanya pengaman. Satu pipa bisa punya belasan kandidat,
                                // jadi batas yang rendah membuang pipa di tumpukan yang banyak
    kecil: [30, 16],            // potongan otomatis: sisi pipa terkecil (px di masukan model) di bawah ini -> 2 x 2, 3 x 3
    overlap: 0.25               // tumpang-tindih antar potongan foto
  };

  let session = null, info = null, loading = null, bundle = null;

  /* ---------- memuat runtime dan model ---------- */

  function loadScript(src) {
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = ok; s.onerror = () => no(err('runtime', 'Berkas ' + src + ' tidak bisa dimuat'));
      document.head.appendChild(s);
    });
  }

  function err(code, msg) { const e = new Error(msg || code); e.code = code; return e; }

  async function gpuReady() {
    try {
      const a = navigator.gpu && await navigator.gpu.requestAdapter();
      // GPU tiruan (perangkat lunak) lebih lambat dari CPU, jadi tidak dipakai
      return !!a && !a.isFallbackAdapter && !(a.info && a.info.isFallbackAdapter);
    } catch (e) { return false; }
  }

  async function getOrt(wantGpu, latar) {
    if (!global.ort) {
      // bundel WebGPU juga berisi mesin CPU, jadi cadangannya tetap ada
      bundle = wantGpu ? 'webgpu' : 'wasm';
      await loadScript(CFG.ortDir + 'ort.' + bundle + '.min.js');
      // di CPU, model dijalankan di latar belakang (Web Worker): halaman tidak macet selama menghitung,
      // dan video bisa terus dibaca selagi model bekerja
      if (global.ort) global.ort.env.wasm.proxy = latar && bundle === 'wasm';
    }
    const ort = global.ort;
    if (!ort) throw err('runtime', 'ONNX Runtime tidak termuat');
    ort.env.wasm.wasmPaths = new URL(CFG.ortDir, location.href).href;
    // banyak inti hanya bisa dipakai bila halaman terisolasi (diatur oleh sw.js)
    ort.env.wasm.numThreads = global.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.logLevel = 'error';
    return ort;
  }

  /* Unduh model sambil melaporkan kemajuan (0..1). */
  async function fetchModel(url, onProgress) {
    let res;
    try { res = await fetch(url, { cache: 'no-cache' }); }
    catch (e) { throw err('offline', 'Model tidak bisa diunduh'); }
    if (res.status === 404) throw err('missing', 'Model belum dipasang');
    if (!res.ok) throw err('offline', 'Model tidak bisa diunduh (' + res.status + ')');
    if (/text\/html/.test(res.headers.get('content-type') || '')) throw err('missing', 'Model belum dipasang');
    const total = +res.headers.get('content-length') || 0;
    if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
    const rd = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (onProgress && total) onProgress(Math.min(1, got / total));
    }
    const out = new Uint8Array(got);
    let p = 0;
    for (const v of parts) { out.set(v, p); p += v.length; }
    return out;
  }

  /* Baca metadata_props dari berkas ONNX (protobuf ModelProto, field 14).
     Ultralytics menyimpan nama kelas, imgsz, dan end2end di sini. */
  function onnxMeta(buf) {
    const meta = {}, td = new TextDecoder();
    let p = 0;
    const n = buf.length;
    const varint = () => {
      let r = 0, s = 1, b;
      do { b = buf[p++]; r += (b & 127) * s; s *= 128; } while ((b & 128) && p < n);
      return r;
    };
    try {
      while (p < n) {
        const key = varint(), f = Math.floor(key / 8), wt = key % 8;
        if (wt === 0) varint();
        else if (wt === 1) p += 8;
        else if (wt === 5) p += 4;
        else if (wt === 2) {
          const len = varint(), end = p + len;
          if (f === 14) {
            let k = '', v = '';
            while (p < end) {
              const kk = varint(), l = varint(), s = td.decode(buf.subarray(p, p + l));
              p += l;
              if ((kk >> 3) === 1) k = s; else if ((kk >> 3) === 2) v = s;
            }
            if (k) meta[k] = v;
          }
          p = end;
        } else break;
      }
    } catch (e) { /* metadata tidak wajib */ }
    return meta;
  }

  function parseNames(s) {
    const names = [];
    if (!s) return names;
    const re = /(\d+)\s*:\s*['"]([^'"]*)['"]/g;
    let m;
    while ((m = re.exec(s))) names[+m[1]] = m[2];
    return names;
  }

  function parseImgsz(s) {
    const m = (s || '').match(/\d+/g);
    if (!m) return null;
    return m.length >= 2 ? { h: +m[0], w: +m[1] } : { h: +m[0], w: +m[0] };
  }

  /* HP yang lambat memakai model ringan: kira-kira 1,6 kali lebih cepat dan sepertiga ukuran unduhannya. */
  function hpLambat() {
    try { if (localStorage.getItem(CFG.ingat) === '1') return true; } catch (e) { /* tidak wajib */ }
    return (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
  }
  /* Tanda pengenal model asli: hash dari ujung berkasnya (di situ tanggal pelatihan dicatat), cukup mengunduh 4 KB. */
  async function ekor(url) {
    const stop = new AbortController();
    try {
      const r = await fetch(url, { headers: { Range: 'bytes=-4096' }, cache: 'no-cache', signal: stop.signal }); if (r.status !== 206) { stop.abort(); return ''; }
      const b = new Uint8Array(await r.arrayBuffer()); let h = 2166136261; for (const v of b) h = Math.imul(h ^ v, 16777619); return (h >>> 0).toString(16);
    } catch (e) { return navigator.onLine === false ? null : ''; }          // null: tanpa sinyal, tidak bisa dicocokkan
  }
  /* Model ringan hanya dipakai bila memang dibuat dari pipa.onnx yang terpasang sekarang. */
  async function modelRingan(onProgress) {
    try { const [b, asal] = await Promise.all([fetchModel(CFG.ringan, onProgress), ekor(CFG.model)]); return asal === null || onnxMeta(b).asal === asal ? b : null; } catch (e) { return null; }
  }
  function catatLaju(ms) { if (info && info.backend === 'wasm' && !info.ringan && global.crossOriginIsolated && ms > CFG.lambat) { try { localStorage.setItem(CFG.ingat, '1'); } catch (e) { /* tidak wajib */ } } }

  /* Muat model sekali. opsi: { device: 'auto' | 'cpu', onProgress(fraksi) } */
  async function load(opt) {
    opt = opt || {};
    const want = opt.device === 'cpu' ? 'cpu' : 'auto';
    if (session && info.want === want) return info;
    if (loading && loading.want === want) return loading.p;
    const p = (async () => {
      const wantGpu = want === 'auto' && await gpuReady();
      let bytes = !wantGpu && hpLambat() ? await modelRingan(opt.onProgress) : null; const ringan = !!bytes;
      if (!bytes) bytes = await fetchModel(CFG.model, opt.onProgress);
      const meta = onnxMeta(bytes), mb = bytes.length / 1048576;
      let ort = await getOrt(wantGpu, true);
      // GPU hanya bila bundel WebGPU yang termuat (pilihan CPU sebelumnya memuat bundel CPU saja)
      const tries = (wantGpu && bundle === 'webgpu') ? ['webgpu', 'wasm'] : ['wasm'];
      let s = null, used = null, last = null;
      const buat = async (ep) => {
        // yang dikirim ke latar belakang salinannya, karena aslinya tidak bisa dipakai lagi setelah dikirim
        const isi = ort.env.wasm.proxy ? bytes.slice() : bytes;
        try { s = await ort.InferenceSession.create(isi, { executionProviders: [ep], graphOptimizationLevel: 'all' }); used = ep; } catch (e) { last = e; }
      };
      for (const ep of tries) { await buat(ep); if (s) break; }
      if (!s && ort.env.wasm.proxy) {             // latar belakang tidak bisa dipakai di browser ini: jalankan di halaman
        global.ort = undefined; ort = await getOrt(false, false); await buat('wasm');
      }
      if (!s) throw err('session', 'Model tidak bisa dijalankan: ' + (last && last.message));

      // ukuran masukan: dari model, lalu dari metadata, lalu 640
      let size = null;
      const im = s.inputMetadata && (Array.isArray(s.inputMetadata) ? s.inputMetadata[0] : s.inputMetadata[s.inputNames[0]]);
      if (im && im.shape && typeof im.shape[2] === 'number' && typeof im.shape[3] === 'number') size = { h: im.shape[2], w: im.shape[3] };
      size = size || parseImgsz(meta.imgsz) || { h: 640, w: 640 };

      if (session && session.release) { try { await session.release(); } catch (e) { /* abaikan */ } }
      session = s;
      info = {
        want, backend: used, size,
        threads: used === 'wasm' ? ort.env.wasm.numThreads : 0,
        names: parseNames(meta.names),
        end2end: /true/i.test(meta.end2end || '') || /'nms':\s*True/.test(meta.args || ''),
        input: s.inputNames[0], output: s.outputNames[0],
        mb, ringan
      };
      return info;
    })();
    loading = { want, p };
    try { return await p; } finally { loading = null; }
  }

  /* ---------- pra-proses ---------- */

  let prepCanvas = null;
  function letterbox(src, sx, sy, sw, sh, S) {
    if (!prepCanvas) prepCanvas = document.createElement('canvas');
    const c = prepCanvas;
    if (c.width !== S.w || c.height !== S.h) { c.width = S.w; c.height = S.h; }
    const x = c.getContext('2d', { willReadFrequently: true });
    const r = Math.min(S.w / sw, S.h / sh);
    const nw = Math.round(sw * r), nh = Math.round(sh * r);
    const dx = Math.floor((S.w - nw) / 2), dy = Math.floor((S.h - nh) / 2);
    x.fillStyle = 'rgb(114,114,114)';                 // warna isi sama seperti Ultralytics
    x.fillRect(0, 0, S.w, S.h);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, sx, sy, sw, sh, dx, dy, nw, nh);
    const d = x.getImageData(0, 0, S.w, S.h).data;
    const n = S.w * S.h, t = new Float32Array(3 * n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      t[i] = d[p] / 255; t[n + i] = d[p + 1] / 255; t[2 * n + i] = d[p + 2] / 255;
    }
    return { t, r, dx, dy };
  }

  /* ---------- membaca keluaran model ---------- */

  function decode(data, dims, conf, nc) {
    const out = [];
    if (dims.length === 2) dims = [1].concat(dims);
    const a = dims[1], b = dims[2];
    const push = (x1, y1, x2, y2, s, c) => { if (s >= conf) out.push({ x1, y1, x2, y2, score: s, cls: c }); };

    if (b === 6 && (info.end2end || a <= 3000)) {             // [N, 6] sudah melewati NMS
      for (let i = 0; i < a; i++) {
        const o = i * 6;
        push(data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5] | 0);
      }
      return { boxes: out, nms: false };
    }
    if (a < b) {                                               // [4+kelas, N]
      const C = a, N = b;
      for (let i = 0; i < N; i++) {
        let best = 0, bc = 0;
        for (let c = 4; c < C; c++) { const v = data[c * N + i]; if (v > best) { best = v; bc = c - 4; } }
        if (best < conf) continue;
        const cx = data[i], cy = data[N + i], w = data[2 * N + i], h = data[3 * N + i];
        out.push({ x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2, score: best, cls: bc });
      }
      return { boxes: out, nms: true };
    }
    const N = a, C = b;                                        // [N, 4+kelas] atau YOLOv5 [N, 5+kelas]
    const v5 = !(nc && C - 4 === nc);
    for (let i = 0; i < N; i++) {
      const o = i * C;
      const obj = v5 ? data[o + 4] : 1;
      if (obj < conf) continue;
      let best = 0, bc = 0;
      for (let c = v5 ? 5 : 4; c < C; c++) { const v = data[o + c]; if (v > best) { best = v; bc = c - (v5 ? 5 : 4); } }
      if (C === (v5 ? 5 : 4)) best = 1;                        // model satu kelas tanpa kolom kelas
      const s = best * obj;
      if (s < conf) continue;
      const cx = data[o], cy = data[o + 1], w = data[o + 2], h = data[o + 3];
      out.push({ x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2, score: s, cls: bc });
    }
    return { boxes: out, nms: true };
  }

  /* NMS tanpa membedakan kelas: satu pipa dihitung sekali.
     Kotak yang terpotong tepi potongan foto juga dibuang bila sebagian besar berada di dalam kotak dari potongan
     lain (IoS), karena itu pipa yang sama. Kalau dua-duanya utuh, itu memang dua pipa: yang satu separuh tertutup
     yang lain, atau berada di dalamnya. */
  function nms(boxes, iou, ios) {
    boxes.sort((p, q) => q.score - p.score);
    const keep = [], dead = new Uint8Array(boxes.length);
    for (let i = 0; i < boxes.length; i++) {
      if (dead[i]) continue;
      const A = boxes[i]; keep.push(A);
      const aa = (A.x2 - A.x1) * (A.y2 - A.y1);
      for (let j = i + 1; j < boxes.length; j++) {
        if (dead[j]) continue;
        const B = boxes[j];
        const iw = Math.min(A.x2, B.x2) - Math.max(A.x1, B.x1);
        if (iw <= 0) continue;
        const ih = Math.min(A.y2, B.y2) - Math.max(A.y1, B.y1);
        if (ih <= 0) continue;
        const inter = iw * ih, ba = (B.x2 - B.x1) * (B.y2 - B.y1);
        if (inter / (aa + ba - inter) > iou) dead[j] = 1;
        else if (A.t !== B.t && (A.potong || B.potong) && inter / Math.min(aa, ba) > ios) dead[j] = 1;
      }
    }
    return keep;
  }

  /* Bagi area menjadi potongan persegi yang saling tumpang-tindih.
     n = 1 berarti satu potongan berisi seluruh area. */
  function makeTiles(rx, ry, rw, rh, n) {
    if (n <= 1) return [{ x: rx, y: ry, w: rw, h: rh }];
    const ov = CFG.overlap;
    const T = Math.min(Math.max(rw, rh) / (n - (n - 1) * ov), Math.max(rw, rh));
    const axis = (start, len) => {
      const t = Math.min(T, len);
      if (len <= t + 1) return [[start, len]];
      const k = Math.ceil((len - t) / (t * (1 - ov))) + 1, step = (len - t) / (k - 1), a = [];
      for (let i = 0; i < k; i++) a.push([start + i * step, t]);
      return a;
    };
    const tiles = [];
    for (const [y, h] of axis(ry, rh)) for (const [x, w] of axis(rx, rw)) tiles.push({ x, y, w, h });
    return tiles;
  }

  /* Buang kotak yang bukan pipa, tanpa membuang pipa berukuran lain di tumpukan campuran.
     Kotak seukuran umum (0,5 sampai 1,8 kali ukuran tengah) selalu diterima. Kotak yang jauh lebih besar atau
     lebih kecil hanya diterima bila berperilaku seperti pipa: bentuknya bulat, ada sedikitnya 3 yang seukuran dan
     salah satunya bersebelahan, tidak saling menumpuk, dan menyambung ke tumpukan. Jalan, palang, celah antarpipa,
     dan tulisan di foto gugur di salah satu syarat itu. Dua hal lagi yang sah: ukuran yang berubah sedikit demi sedikit
     dari pipa ke pipa sebelahnya (tumpukan difoto miring dari dekat), dan pipa kecil yang dimasukkan ke dalam pipa besar. */
  function saring(all, roi) {
    const n = all.length; if (n < 5) return all;
    const P = all.map((b) => { const w = b.x2 - b.x1, h = b.y2 - b.y1; return { b, w, h, s: Math.sqrt(w * h), x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, bulat: Math.max(w / h, h / w) <= 1.6 }; });
    const med = P.map((p) => p.s).sort((p, q) => p - q)[n >> 1], ok = new Uint8Array(n), antre = [];
    P.forEach((p, i) => { if (p.s >= 0.5 * med && p.s <= 1.8 * med) { ok[i] = 1; antre.push(i); } });
    if (antre.length === n) return all;
    const isi = (p, q) => { const w = Math.min(p.b.x2, q.b.x2) - Math.max(p.b.x1, q.b.x1), h = Math.min(p.b.y2, q.b.y2) - Math.max(p.b.y1, q.b.y1); return w > 0 && h > 0 ? w * h : 0; };
    const mirip = (a, b, k) => a < k * b && b < k * a, dekat = 0.03 * med;
    const tepi = (p) => roi ? [p.b.x1 < roi.x + dekat || p.b.x2 > roi.x + roi.w - dekat, p.b.y1 < roi.y + dekat || p.b.y2 > roi.y + roi.h - dekat] : [false, false];
    for (let k = 0; k < antre.length; k++) {
      const p = P[antre[k]]; if (tepi(p).some(Boolean)) continue;
      P.forEach((q, j) => {
        if (ok[j]) return; const [dx, dy] = tepi(q);
        // sisi yang terpotong tepi foto tidak bisa dibandingkan; cukup sedikitnya sepertiga pipanya terlihat
        if (dx || dy) { if (dx && dy || !(dx ? mirip(q.h, p.h, 1.5) && q.w > 0.35 * p.w && q.w < 1.5 * p.w : mirip(q.w, p.w, 1.5) && q.h > 0.35 * p.h && q.h < 1.5 * p.h)) return; }
        else if (!mirip(q.s, p.s, 1.5) || Math.max(q.w / q.h, q.h / q.w) > 2.8 || !mirip(q.w / q.h, p.w / p.h, 1.6)) return;
        if (Math.abs(p.x - q.x) > 0.65 * (p.w + q.w) || Math.abs(p.y - q.y) > 0.65 * (p.h + q.h)) return;
        if (isi(p, q) > 0.45 * Math.min(p.w * p.h, q.w * q.h)) return; ok[j] = 1; antre.push(j);
      });
    }
    let calon = [];
    P.forEach((p, i) => {
      if (ok[i] || !p.bulat) return;
      let seukuran = 1, sebelah = false, tumpuk = 0;
      P.forEach((q, j) => {
        const r = q.s / p.s; if (q.bulat && r > 1.15 && r < 3 && isi(p, q) > 0.9 * p.w * p.h) sebelah = true;      // berada di dalam pipa yang lebih besar
        if (j === i || r <= 0.7 || r >= 1 / 0.7) return;
        const iw = Math.min(p.b.x2, q.b.x2) - Math.max(p.b.x1, q.b.x1), ih = Math.min(p.b.y2, q.b.y2) - Math.max(p.b.y1, q.b.y1);
        if (iw > 0 && ih > 0 && iw * ih > 0.35 * Math.min(p.w * p.h, q.w * q.h)) tumpuk++;
        if (!q.bulat) return;
        seukuran++; if (Math.hypot(p.x - q.x, p.y - q.y) <= 1.6 * Math.sqrt(p.s * q.s)) sebelah = true;
      });
      if (seukuran >= 3 && sebelah && tumpuk < 2) calon.push(i);
    });
    // menyambung ke tumpukan, berantai dari kotak yang sudah diterima
    while (antre.length && calon.length) {
      const p = P[antre.pop()];
      calon = calon.filter((j) => {
        const q = P[j], gx = Math.max(q.b.x1 - p.b.x2, p.b.x1 - q.b.x2, 0), gy = Math.max(q.b.y1 - p.b.y2, p.b.y1 - q.b.y2, 0);
        if (Math.hypot(gx, gy) > Math.min(p.s, q.s)) return true;
        ok[j] = 1; antre.push(j); return false;
      });
    }
    return all.filter((b, i) => ok[i]);
  }

  /* Buang kotak palsu di luar tumpukan. Bayangan di bawah tumpukan dan badan pipa tumpukan sebelah kadang
     mirip ujung pipa, tapi letaknya selalu di luar tumpukan. Karena itu dua macam kotak dibuang:
     - di sisi luar tumpukan (separuh sekelilingnya kosong) dan keyakinannya hanya sedikit di atas ambang;
     - terpotong tepi foto dan terpisah jauh dari pipa lain.
     Hanya untuk foto tumpukan dari jauh. Di foto jarak dekat, pipa asli pun sering renggang dan terpotong tepi. */
  function pinggir(all, conf, roi) {
    const n = all.length, L = Math.max(roi.w, roi.h); if (n < 5) return all;
    const tengah = (a) => a.sort((p, q) => p - q)[n >> 1];
    const P = all.map((b) => ({ b, s: Math.sqrt((b.x2 - b.x1) * (b.y2 - b.y1)), x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, pisah: Infinity, arah: [] }));
    if (tengah(P.map((p) => p.s)) > 0.042 * L) return all;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const p = P[i], q = P[j], dx = q.x - p.x, dy = q.y - p.y, k = Math.hypot(dx, dy) / Math.sqrt(p.s * q.s);
      const g = Math.hypot(Math.max(p.b.x1 - q.b.x2, q.b.x1 - p.b.x2, 0), Math.max(p.b.y1 - q.b.y2, q.b.y1 - p.b.y2, 0));
      p.pisah = Math.min(p.pisah, g / q.s); q.pisah = Math.min(q.pisah, g / p.s);      // jarak antarkotak, dalam ukuran pipa tetangganya
      if (k > 0.45 && k < 1.9) { p.arah.push(Math.atan2(dy, dx)); q.arah.push(Math.atan2(-dy, -dx)); }
    }
    const renggang = tengah(P.map((p) => p.pisah));
    return all.filter((b, i) => {
      const p = P[i];
      if (Math.min(b.x1 - roi.x, b.y1 - roi.y, roi.x + roi.w - b.x2, roi.y + roi.h - b.y2) < 0.02 * p.s && p.pisah > 0.8 + renggang) return false;
      if (b.score >= 1.4 * conf) return true;
      const a = p.arah.sort((x, y) => x - y); let celah = 2 * Math.PI, ke = a.length ? a[0] + Math.PI : 0;
      if (a.length > 1) {
        celah = a[0] + 2 * Math.PI - a[a.length - 1]; ke = a[a.length - 1] + celah / 2;
        for (let k = 1; k < a.length; k++) if (a[k] - a[k - 1] > celah) { celah = a[k] - a[k - 1]; ke = a[k - 1] + celah / 2; }
      }
      if (celah <= Math.PI) return true;
      // sisi kosongnya harus masih di dalam gambar; kalau tidak, tetangganya bisa saja di luar gambar
      const x = p.x + 1.5 * p.s * Math.cos(ke), y = p.y + 1.5 * p.s * Math.sin(ke);
      return x < roi.x || y < roi.y || x > roi.x + roi.w || y > roi.y + roi.h;
    });
  }

  /* ---------- deteksi ---------- */

  /* src: <img> atau <canvas>. opsi:
     conf (0..1), iou (0..1), tiles (1, 2, 3; 0 = otomatis), roi {x, y, w, h} dalam piksel src,
     classes: daftar indeks kelas yang dihitung (kosong = semua),
     onTile(ke, jumlah): dipanggil sebelum tiap potongan diproses. */
  async function detect(src, opt) {
    opt = opt || {};
    if (opt.tiles !== 0) return potong(src, opt);
    // otomatis: lihat foto utuh dulu. Kalau ada pipa yang kecil, ulangi per potongan supaya pipanya terlihat lebih besar
    const t0 = performance.now(), a = await potong(src, Object.assign({}, opt, { tiles: 1 }));
    const L = opt.roi ? Math.max(opt.roi.w, opt.roi.h) : Math.max(src.naturalWidth || src.width, src.naturalHeight || src.height);
    const s = a.boxes.map((b) => Math.sqrt((b.x2 - b.x1) * (b.y2 - b.y1)) * info.size.w / L).sort((p, q) => p - q), kecil = s.length ? s[Math.floor(s.length * 0.1)] : 0;      // sepersepuluh terkecil: di foto miring, pipa yang jauh jauh lebih kecil
    const n = !s.length ? 2 : kecil < CFG.kecil[1] ? 3 : kecil < CFG.kecil[0] ? 2 : 1;
    if (n === 1) return a;
    const r = await potong(src, Object.assign({}, opt, { tiles: n }));
    r.ms = performance.now() - t0; return r;
  }

  async function potong(src, opt) {
    if (!session) throw err('notloaded', 'Model belum dimuat');
    // keyakinan model ringan sedikit lebih tinggi dari aslinya; ambangnya ikut digeser supaya hasilnya setara
    const conf = (opt.conf != null ? opt.conf : 0.25) + (info.ringan ? 0.03 : 0), iou = opt.iou != null ? opt.iou : 0.5;
    const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
    const roi = opt.roi || { x: 0, y: 0, w: W, h: H };
    const tiles = makeTiles(roi.x, roi.y, roi.w, roi.h, opt.tiles || 1);
    const S = info.size, nc = info.names.length;
    const ort = global.ort, t0 = performance.now();
    let all = [];

    for (let ti = 0; ti < tiles.length; ti++) {
      const T = tiles[ti];
      if (opt.onTile) { opt.onTile(ti + 1, tiles.length); await new Promise((r) => setTimeout(r, 0)); }
      const lb = letterbox(src, T.x, T.y, T.w, T.h, S);
      const feeds = {};
      feeds[info.input] = new ort.Tensor('float32', lb.t, [1, 3, S.h, S.w]);
      const t1 = performance.now(), res = await session.run(feeds); if (ti) catatLaju(performance.now() - t1);      // putaran pertama selalu lebih lama
      const o = res[info.output];
      const data = o.getData ? await o.getData() : o.data;
      let { boxes, nms: needNms } = decode(data, o.dims, conf, nc);
      if (o.dispose) o.dispose();
      if (needNms) {
        if (boxes.length > CFG.maxCand) { boxes.sort((p, q) => q.score - p.score); boxes.length = CFG.maxCand; }
        boxes = nms(boxes, iou, 1);
      }
      const pad = 2 / lb.r;          // 2 px di masukan model
      const minOv = Math.min(T.w, T.h) * CFG.overlap;
      for (const B of boxes) {
        if (opt.classes && opt.classes.length && opt.classes.indexOf(B.cls) < 0) continue;
        const b = {
          x1: Math.max(T.x, T.x + (B.x1 - lb.dx) / lb.r), y1: Math.max(T.y, T.y + (B.y1 - lb.dy) / lb.r),
          x2: Math.min(T.x + T.w, T.x + (B.x2 - lb.dx) / lb.r), y2: Math.min(T.y + T.h, T.y + (B.y2 - lb.dy) / lb.r),
          score: B.score, cls: B.cls, t: ti
        };
        if (b.x2 <= b.x1 || b.y2 <= b.y1) continue;
        if (tiles.length > 1) {
          // pipa yang terpotong tepi dalam potongan ini, padahal muat utuh di potongan tetangga, dibuang
          const small = (b.x2 - b.x1) < minOv && (b.y2 - b.y1) < minOv;
          const cut = (b.x1 <= T.x + pad && T.x > roi.x + 1) || (b.y1 <= T.y + pad && T.y > roi.y + 1) ||
                      (b.x2 >= T.x + T.w - pad && T.x + T.w < roi.x + roi.w - 1) || (b.y2 >= T.y + T.h - pad && T.y + T.h < roi.y + roi.h - 1);
          if (small && cut) continue;
          b.potong = cut;
        }
        all.push(b);
      }
    }
    if (tiles.length > 1) all = nms(all, iou, 0.6);
    // hanya pipa yang titik tengahnya di dalam area
    all = all.filter((b) => {
      const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
      return cx >= roi.x && cx <= roi.x + roi.w && cy >= roi.y && cy <= roi.y + roi.h;
    });
    all.forEach((b) => { delete b.t; delete b.potong; });
    if (opt.sizeFilter !== false) all = pinggir(saring(all, roi), conf, roi);
    return { boxes: all, ms: performance.now() - t0, tiles: tiles.length };
  }

  /* Berapa gambar berukuran w x h yang muat dalam satu masukan model bila sisi terpanjangnya jadi side px. */
  function muat(w, h, side) {
    const S = info.size, r = side / Math.max(w, h), g = side < Math.min(S.w, S.h) ? 4 : 0;     // g: jarak antargambar
    return { nx: Math.max(1, Math.floor(S.w / (Math.round(w * r) + g))), ny: Math.max(1, Math.floor(S.h / (Math.round(h * r) + g))) };
  }

  /* Deteksi banyak gambar kecil sekaligus: beberapa frame video dijajar dalam satu masukan model.
     list: daftar <canvas>; opsi: { side: sisi terpanjang tiap gambar di masukan model (px), atau daftar ukuran yang dipakai
     bergantian, conf, iou }
     Hasil: daftar kotak [x1, y1, x2, y2, skor] per gambar, dalam piksel gambar itu. */
  async function detectMany(list, opt) {
    if (!session) throw err('notloaded', 'Model belum dimuat');
    const S = info.size, sisi = [].concat(opt.side).map((v) => Math.min(S.w, S.h, Math.round(v))), side = Math.max(...sisi), k = list.map((s) => muat(s.width, s.height, side)).reduce((a, b) => ({ nx: Math.min(a.nx, b.nx), ny: Math.min(a.ny, b.ny) }), { nx: 99, ny: 99 });
    const nx = k.nx, cw = Math.floor(S.w / nx), ch = Math.floor(S.h / k.ny), per = nx * k.ny, out = list.map(() => []), ort = global.ort, conf = opt.conf != null ? opt.conf : 0.25;
    const c = document.createElement('canvas'); c.width = S.w; c.height = S.h;
    for (let q = 0; q < list.length; q += per) {
      const x = c.getContext('2d', { willReadFrequently: true }), part = list.slice(q, q + per);
      x.fillStyle = 'rgb(114,114,114)'; x.fillRect(0, 0, S.w, S.h); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      const pos = part.map((s, i) => {
        const r = sisi[(q + i) % sisi.length] / Math.max(s.width, s.height), w = Math.round(s.width * r), h = Math.round(s.height * r);
        const px = (i % nx) * cw + ((cw - w) >> 1), py = Math.floor(i / nx) * ch + ((ch - h) >> 1);
        x.drawImage(s, px, py, w, h); return { r, px, py, w, h };
      });
      const lb = letterbox(c, 0, 0, S.w, S.h, S), feeds = {};
      feeds[info.input] = new ort.Tensor('float32', lb.t, [1, 3, S.h, S.w]);
      const t1 = performance.now(), res = await session.run(feeds); if (q) catatLaju(performance.now() - t1);
      const o = res[info.output], data = o.getData ? await o.getData() : o.data;
      let { boxes, nms: need } = decode(data, o.dims, conf, info.names.length);
      if (o.dispose) o.dispose();
      if (need) { if (boxes.length > CFG.maxCand) { boxes.sort((a, b) => b.score - a.score); boxes.length = CFG.maxCand; } boxes = nms(boxes, opt.iou || 0.5, 1); }
      for (const b of boxes) {
        const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2, i = pos.findIndex((p) => cx >= p.px && cx < p.px + p.w && cy >= p.py && cy < p.py + p.h);
        if (i < 0) continue;
        const p = pos[i], X = (v) => Math.max(0, Math.min(part[i].width, (v - p.px) / p.r)), Y = (v) => Math.max(0, Math.min(part[i].height, (v - p.py) / p.r));
        out[q + i].push([X(b.x1), Y(b.y1), X(b.x2), Y(b.y2), b.score]);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    return out;
  }

  async function modelExists() {
    try {
      const r = await fetch(CFG.model, { method: 'HEAD', cache: 'no-cache' });
      return r.ok && !/text\/html/.test(r.headers.get('content-type') || '');
    } catch (e) { return null; }      // tidak diketahui (tanpa sinyal)
  }

  global.PipaML = {
    load, detect, detectMany, muat, modelExists,
    get info() { return info; },
    get loaded() { return !!session; },
    config: CFG,
    _test: { decode, nms, makeTiles, saring, pinggir, onnxMeta, parseNames }
  };
})(window);
