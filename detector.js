/* detector.js: mendeteksi ujung pipa pada foto. Murni JavaScript, tanpa library.
 *
 * Alur:
 *   foto -> regangkan kontras -> abu-abu -> blur -> tepi (Sobel, juga versi yang dikoreksi cahaya)
 *   -> pemungutan suara lingkaran (Hough gradien)
 *   -> cocokkan jari-jari tiap pusat -> saring dengan mask warna
 *   -> buang lingkaran berwarna lain atau yang menyendiri -> isi celah pipa yang masuk ke dalam
 *
 * PipaDetector.detect(imageData, opsi) mengembalikan { circles: [{x, y, r, fill}], radius } atau { error }.
 * fill = true untuk pipa yang ditemukan dari celah (masuk ke dalam).
 */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;

  /* ---------- konversi warna ---------- */

  function toGray(data, n) {
    const g = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    return g;
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s: mx === 0 ? 0 : d / mx, v: mx };
  }

  function toHSV(data, n) {
    const H = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const c = rgbToHsv(data[p], data[p + 1], data[p + 2]);
      H[i] = c.h; S[i] = c.s; V[i] = c.v;
    }
    return { H, S, V };
  }

  /* Ambang Otsu: nilai yang paling memisahkan dua kelompok dalam histogram. */
  function otsu(hist) {
    let tot = 0, sum = 0;
    for (let i = 0; i < hist.length; i++) { tot += hist[i]; sum += i * hist[i]; }
    let wB = 0, sB = 0, best = -1, thr = 0;
    for (let i = 0; i < hist.length; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = tot - wB; if (!wF) break;
      sB += i * hist[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = i; }
    }
    return (thr + 0.5) / hist.length;
  }
  function percentile(arr, n, q) {
    const h = new Uint32Array(256);
    for (let i = 0; i < n; i++) h[Math.min(255, (arr[i] * 255) | 0)]++;
    let c = 0; const lim = q * n;
    for (let b = 0; b < 256; b++) { c += h[b]; if (c >= lim) return b / 255; }
    return 1;
  }

  /* Mask warna otomatis yang menyesuaikan foto: batas kecerahan relatif terhadap bagian
     paling terang, batas saturasi dari Otsu (pelindung berwarna vs. baja, langit, beton).
     Dengan begitu foto mendung, berkabut, atau dari kamera yang warnanya pucat tetap terbaca. */
  function maskAuto(hsv, n) {
    const vlo = Math.max(0.035, 0.12 * percentile(hsv.V, n, 0.95));
    const hs = new Float64Array(128);
    for (let i = 0; i < n; i++) if (hsv.V[i] >= vlo) hs[Math.min(127, (hsv.S[i] * 128) | 0)]++;
    const sThr = Math.min(0.40, Math.max(0.06, 0.75 * otsu(hs)));
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = hsv.S[i] >= sThr && hsv.V[i] >= vlo ? 1 : 0;
    return m;
  }

  function maskSamples(hsv, n, samples, tolH) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const h = hsv.H[i], s = hsv.S[i], v = hsv.V[i];
      for (let k = 0; k < samples.length; k++) {
        const sm = samples[k];
        let dh = Math.abs(h - sm.h); if (dh > 180) dh = 360 - dh;
        if (dh <= tolH && s >= Math.max(0.12, sm.s * 0.5) && v >= sm.v * 0.4) { m[i] = 1; break; }
      }
    }
    return m;
  }

  /* Rata-rata warna di sekitar satu titik (untuk kalibrasi dengan ketukan). */
  function sampleColor(imageData, cx, cy, rad) {
    const { width: w, height: h, data } = imageData;
    const rs = [], gs = [], bs = [];
    for (let y = Math.max(0, cy - rad); y <= Math.min(h - 1, cy + rad); y++) {
      for (let x = Math.max(0, cx - rad); x <= Math.min(w - 1, cx + rad); x++) {
        const p = (y * w + x) * 4;
        rs.push(data[p]); gs.push(data[p + 1]); bs.push(data[p + 2]);
      }
    }
    const med = a => { a.sort((u, v) => u - v); return a[a.length >> 1]; };
    const c = rgbToHsv(med(rs), med(gs), med(bs));
    return { h: c.h, s: c.s, v: c.v, rgb: [med(rs), med(gs), med(bs)] };
  }

  /* ---------- koreksi cahaya ---------- */

  /* Regangkan kontras: titik tergelap jadi hitam, titik terterang jadi putih (sama untuk ketiga kanal,
     jadi warnanya tidak bergeser). Menghapus lapisan kabut/mendung dan mengembalikan saturasi. */
  function stretch(data, n) {
    const lo = new Uint32Array(256), hi = new Uint32Array(256);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      lo[Math.min(r, g, b)]++; hi[Math.max(r, g, b)]++;
    }
    let c = 0, black = 0, white = 255;
    for (let i = 0; i < 256; i++) { c += lo[i]; if (c >= n * 0.005) { black = i; break; } }
    c = 0;
    for (let i = 255; i >= 0; i--) { c += hi[i]; if (c >= n * 0.005) { white = i; break; } }
    if (white - black < 40) black = Math.max(0, white - 40);
    if (black < 3 && white > 250) return data;
    const k = 255 / (white - black), out = new Uint8ClampedArray(data.length);
    for (let p = 0; p < data.length; p += 4) {
      out[p] = (data[p] - black) * k; out[p + 1] = (data[p + 1] - black) * k; out[p + 2] = (data[p + 2] - black) * k; out[p + 3] = 255;
    }
    return out;
  }

  /* Bagian foto yang kena bayangan punya tepi yang lebih lemah. Kekuatan tepi dibagi dengan
     kecerahan rata-rata di sekitarnya, supaya tepi di bagian gelap dan terang dinilai setara. */
  function normalizeIllum(mag, gray, w, h) {
    const f = 8, sw = Math.ceil(w / f), sh = Math.ceil(h / f), small = new Float32Array(sw * sh), cnt = new Float32Array(sw * sh);
    let tot = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = gray[y * w + x], j = ((y / f) | 0) * sw + ((x / f) | 0); small[j] += v; cnt[j]++; tot += v;
    }
    for (let j = 0; j < small.length; j++) small[j] /= cnt[j];
    const L = gaussBlur(small, sw, sh, Math.max(2, w / f / 40));
    const c = 0.25 * tot / (w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1.001, Math.max(0, y / f - 0.5)), y0 = fy | 0, ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(sw - 1.001, Math.max(0, x / f - 0.5)), x0 = fx | 0, tx = fx - x0, j = y0 * sw + x0;
        const l = (L[j] * (1 - tx) + L[j + 1] * tx) * (1 - ty) + (L[j + sw] * (1 - tx) + L[j + sw + 1] * tx) * ty;
        mag[y * w + x] /= (l + c);
      }
    }
  }

  /* ---------- tepi ---------- */

  function gaussBlur(src, w, h, sigma) {
    const rad = Math.max(1, Math.ceil(sigma * 3));
    const k = new Float32Array(2 * rad + 1);
    let sum = 0;
    for (let i = -rad; i <= rad; i++) { k[i + rad] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + rad]; }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = -rad; j <= rad; j++) {
          let xx = x + j; xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
          s += src[row + xx] * k[j + rad];
        }
        tmp[row + x] = s;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = -rad; j <= rad; j++) {
          let yy = y + j; yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
          s += tmp[yy * w + x] * k[j + rad];
        }
        out[y * w + x] = s;
      }
    }
    return out;
  }

  function sobel(src, w, h) {
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const a = src[i - w - 1], b = src[i - w], c = src[i - w + 1];
        const d = src[i - 1], f = src[i + 1];
        const g = src[i + w - 1], hh = src[i + w], k = src[i + w + 1];
        const sx = (c + 2 * f + k) - (a + 2 * d + g);
        const sy = (g + 2 * hh + k) - (a + 2 * b + c);
        gx[i] = sx; gy[i] = sy; mag[i] = Math.sqrt(sx * sx + sy * sy);
      }
    }
    return { gx, gy, mag };
  }

  /* Daftar piksel tepi (frac = porsi piksel terkuat yang dipakai) + indeks grid untuk pencarian cepat. */
  /* Ambang tepi: ambil porsi `frac` piksel terkuat di area hitung. */
  function edgeThreshold(mag, w, x0, y0, x1, y1, frac) {
    let mx = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const m = mag[y * w + x]; if (m > mx) mx = m; }
    if (mx === 0) return 0;
    const BINS = 512, hist = new Uint32Array(BINS);
    let total = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[Math.min(BINS - 1, (mag[y * w + x] / mx * BINS) | 0)]++; total++; }
    let cum = 0, tb = BINS - 1;
    for (let b = BINS - 1; b >= 0; b--) { cum += hist[b]; if (cum >= frac * total) { tb = b; break; } }
    return Math.max(tb / BINS * mx, mx * 0.06);
  }

  function buildEdges(gx, gy, mag, w, h, frac, roi) {
    const x0 = Math.max(1, roi.x), y0 = Math.max(1, roi.y);
    const x1 = Math.min(w - 1, roi.x + roi.w), y1 = Math.min(h - 1, roi.y + roi.h);
    const E = { n: 0, x: null, y: null, dx: null, dy: null, w, h, G: 16, B: { x0: x0, y0: y0, x1: x1 - 1, y1: y1 - 1 } };
    const thr = edgeThreshold(mag, w, x0, y0, x1, y1, frac);
    if (!thr) { E.x = E.y = new Float32Array(0); E.dx = E.dy = E.x; E.cellStart = new Int32Array(1); E.cellList = new Int32Array(0); E.gw = 1; E.gh = 1; return E; }

    // penipisan tepi: piksel harus lebih kuat dari kedua tetangganya searah gradien
    const keep = new Uint8Array(w * h);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (m < thr) continue;
        const gm = Math.hypot(gx[i], gy[i]), nx = Math.round(gx[i] / gm), ny = Math.round(gy[i] / gm);
        if (m >= mag[i + ny * w + nx] && m >= mag[i - ny * w - nx]) { keep[i] = 1; n++; }
      }
    }
    E.n = n;
    E.x = new Float32Array(n); E.y = new Float32Array(n); E.dx = new Float32Array(n); E.dy = new Float32Array(n);
    let k = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (keep[i]) { const gm = Math.hypot(gx[i], gy[i]); E.x[k] = x; E.y[k] = y; E.dx[k] = gx[i] / gm; E.dy[k] = gy[i] / gm; k++; }
      }
    }
    // grid
    const G = E.G, gw = Math.ceil(w / G), gh = Math.ceil(h / G);
    const cnt = new Int32Array(gw * gh + 1);
    for (let i = 0; i < n; i++) cnt[((E.y[i] / G) | 0) * gw + ((E.x[i] / G) | 0) + 1]++;
    for (let i = 0; i < gw * gh; i++) cnt[i + 1] += cnt[i];
    const fill = cnt.slice(0, gw * gh), list = new Int32Array(n);
    for (let i = 0; i < n; i++) { const c = ((E.y[i] / G) | 0) * gw + ((E.x[i] / G) | 0); list[fill[c]++] = i; }
    E.gw = gw; E.gh = gh; E.cellStart = cnt; E.cellList = list;
    return E;
  }

  /* ---------- Hough lingkaran ---------- */

  /* Cocokkan jari-jari terbaik untuk pusat (cx, cy): hitung piksel tepi yang arah gradiennya
     menghadap pusat, per jarak. support = jumlah tepi pada jari-jari terbaik / keliling. */
  function fitRadius(E, cx, cy, rmin, rmax) {
    const G = E.G, len = rmax - rmin + 3;
    const hist = new Float32Array(len);
    const lo = rmin - 1, hi = rmax + 1;
    const gx0 = Math.max(0, ((cx - hi) / G) | 0), gx1 = Math.min(E.gw - 1, ((cx + hi) / G) | 0);
    const gy0 = Math.max(0, ((cy - hi) / G) | 0), gy1 = Math.min(E.gh - 1, ((cy + hi) / G) | 0);
    const lo2 = lo * lo, hi2 = hi * hi;
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const c = gy * E.gw + gx;
        for (let q = E.cellStart[c], e = E.cellStart[c + 1]; q < e; q++) {
          const k = E.cellList[q];
          const ddx = E.x[k] - cx, ddy = E.y[k] - cy, d2 = ddx * ddx + ddy * ddy;
          if (d2 < lo2 || d2 > hi2) continue;
          const d = Math.sqrt(d2);
          const cosA = Math.abs((E.dx[k] * ddx + E.dy[k] * ddy) / d);
          if (cosA < 0.8) continue;
          hist[Math.round(d) - rmin + 1]++;
        }
      }
    }
    let best = -1, bi = 1;
    for (let i = 1; i < len - 1; i++) {
      const s = hist[i - 1] + hist[i] + hist[i + 1];
      if (s > best) { best = s; bi = i; }
    }
    if (best <= 0) return null;
    const r = (hist[bi - 1] * (bi - 1) + hist[bi] * bi + hist[bi + 1] * (bi + 1)) / best + rmin - 1;
    const f = visibleFrac(cx, cy, r, E.B);
    if (f < 0.45) return null;                  // kurang dari separuh pipa yang masuk foto
    return { r, support: best / (TAU * r * f), vis: f };
  }

  /* Porsi keliling lingkaran yang berada di dalam foto (atau area yang dibatasi).
     Pipa yang terpotong tepi foto dinilai dari bagian yang terlihat saja. */
  function visibleFrac(cx, cy, r, B) {
    let k = 0;
    for (let i = 0; i < 48; i++) {
      const a = i * TAU / 48, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      if (x >= B.x0 && x <= B.x1 && y >= B.y0 && y <= B.y1) k++;
    }
    return k / 48;
  }

  function houghPass(E, w, h, rmin, rmax, o) {
    const acc = new Float32Array(w * h);
    for (let k = 0; k < E.n; k++) {
      const x = E.x[k], y = E.y[k], dx = E.dx[k], dy = E.dy[k];
      for (let r = rmin; r <= rmax; r++) {
        let cx = Math.round(x + dx * r), cy = Math.round(y + dy * r);
        if (cx >= 0 && cx < w && cy >= 0 && cy < h) acc[cy * w + cx]++;
        cx = Math.round(x - dx * r); cy = Math.round(y - dy * r);
        if (cx >= 0 && cx < w && cy >= 0 && cy < h) acc[cy * w + cx]++;
      }
    }
    // jumlahkan 3x3 supaya suara yang tersebar karena pembulatan menyatu
    const sm = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        sm[i] = acc[i - w - 1] + acc[i - w] + acc[i - w + 1] + acc[i - 1] + acc[i] + acc[i + 1] + acc[i + w - 1] + acc[i + w] + acc[i + w + 1];
      }
    }
    const cand = [];
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x, v = sm[i];
        if (v < o.voteMin) continue;
        if (v < sm[i - 1] || v < sm[i + 1] || v < sm[i - w] || v < sm[i + w] ||
            v < sm[i - w - 1] || v < sm[i - w + 1] || v < sm[i + w - 1] || v < sm[i + w + 1]) continue;
        cand.push(i);
      }
    }
    cand.sort((a, b) => sm[b] - sm[a]);
    if (cand.length > 20000) cand.length = 20000;

    const out = [], md2 = o.minDist * o.minDist;
    for (let q = 0; q < cand.length; q++) {
      const i = cand[q], cx = i % w, cy = (i / w) | 0;
      let close = false;
      for (let j = 0; j < out.length; j++) {
        const ddx = out[j].x - cx, ddy = out[j].y - cy;
        if (ddx * ddx + ddy * ddy < md2) { close = true; break; }
      }
      if (close) continue;
      const fit = fitRadius(E, cx, cy, rmin, rmax);
      if (!fit || fit.support < o.minSupport) continue;
      if (o.filter && !o.filter(cx, cy, fit.r)) continue;
      out.push({ x: cx, y: cy, r: fit.r, support: fit.support });
      if (o.maxOut && out.length >= o.maxOut) break;
    }
    return out;
  }

  /* ---------- fungsi utama ---------- */

  /* Mask warna untuk opsi yang sama dengan detect(); dipakai juga untuk pratinjau "Lihat warna". */
  function buildMask(data, n, opt) {
    const hsv = toHSV(data, n);
    return (opt.colorMode === 'samples' && opt.samples && opt.samples.length)
      ? maskSamples(hsv, n, opt.samples, opt.hueTol || 20)
      : maskAuto(hsv, n);
  }

  function colorMask(imageData, opt) {
    const n = imageData.width * imageData.height;
    return buildMask(stretch(imageData.data, n), n, opt || {});
  }


  /* Jari-jari pipa: cari lingkaran di rentang ukuran yang lebar, lalu ambil median berbobot.
     Bobot = kekuatan tepi x jari-jari, supaya lengkung kecil (tulisan, bibir dalam pipa)
     tidak mengalahkan lingkaran pipa yang sebenarnya. */
  function estimateRadius(E, w, h, filter) {
    const rmin = Math.max(4, Math.round(0.008 * w)), rmax = Math.round(0.075 * w);
    const found = houghPass(E, w, h, rmin, rmax, {
      voteMin: 0.2 * TAU * rmin, minSupport: 0.42, minDist: rmin * 1.6, filter, maxOut: 600
    });
    if (found.length < 6) return null;
    const a = found.map(c => ({ r: c.r, wt: c.support * c.r })).sort((p, q) => p.r - q.r);
    const tot = a.reduce((s, c) => s + c.wt, 0);
    let acc = 0;
    for (const c of a) { acc += c.wt; if (acc >= tot / 2) return c.r; }
    return a[a.length >> 1].r;
  }

  /* ---------- pasca-proses: buang yang salah, isi celah ---------- */

  /* Porsi piksel berwarna pelindung di dalam lingkaran, dan rona rata-ratanya. */
  function statDisk(mask, H, w, h, cx, cy, rr) {
    const r2 = rr * rr;
    const xa = Math.max(0, Math.floor(cx - rr)), xb = Math.min(w - 1, Math.ceil(cx + rr));
    const ya = Math.max(0, Math.floor(cy - rr)), yb = Math.min(h - 1, Math.ceil(cy + rr));
    let tot = 0, hit = 0, sx = 0, sy = 0;
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        tot++;
        const i = y * w + x;
        if (mask[i]) { hit++; const a = H[i] * Math.PI / 180; sx += Math.cos(a); sy += Math.sin(a); }
      }
    }
    let hue = Math.atan2(sy, sx) * 180 / Math.PI; if (hue < 0) hue += 360;
    return { cover: tot ? hit / tot : 0, hue: hit ? hue : -1 };
  }

  function meanHue(cs) {
    let sx = 0, sy = 0, k = 0;
    for (const c of cs) if (c.hue >= 0) { const a = c.hue * Math.PI / 180; sx += Math.cos(a); sy += Math.sin(a); k++; }
    if (!k) return -1;
    const hh = Math.atan2(sy, sx) * 180 / Math.PI;
    return hh < 0 ? hh + 360 : hh;
  }

  function hueDist(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

  /* Jarak antarpusat pipa yang bersebelahan (median jarak ke tetangga terdekat). */
  function spacing(cs, r0) {
    const nn = cs.map((a, i) => {
      let m = Infinity;
      for (let j = 0; j < cs.length; j++) if (j !== i) m = Math.min(m, Math.hypot(cs[j].x - a.x, cs[j].y - a.y));
      return m;
    }).filter(v => v < r0 * 4).sort((a, b) => a - b);
    return nn.length ? nn[nn.length >> 1] : r0 * 2.05;
  }

  /* Warna yang hanya dimiliki segelintir lingkaran (mis. palang kuning) dibuang.
     Tumpukan dengan beberapa warna pelindung tetap aman selama tiap warna cukup banyak. */
  function dropHueOutliers(cs) {
    const min = Math.max(3, Math.ceil(cs.length * 0.06));
    return cs.filter(a => {
      if (a.hue < 0) return true;
      let k = 0;
      for (const b of cs) if (b.hue >= 0 && hueDist(a.hue, b.hue) <= 18) k++;
      return k >= min;
    });
  }

  /* Lingkaran yang warnanya berbeda dari pipa di sebelahnya DAN tidak penuh berwarna
     (mis. tiang kuning atau batang pipa di pinggir tumpukan) dibuang.
     Pelindung warna lain di tumpukan campuran tetap aman karena warnanya penuh. */
  function dropOddEdge(cs, r0) {
    const lim = r0 * 2.9;
    return cs.filter(a => {
      if (a.hue < 0 || a.cover >= 0.8) return true;
      const nb = cs.filter(b => b !== a && b.hue >= 0 && Math.hypot(b.x - a.x, b.y - a.y) < lim);
      if (nb.length < 2) return true;
      return hueDist(meanHue(nb), a.hue) <= 12;
    });
  }

  /* Pipa dalam tumpukan selalu bersentuhan dengan pipa lain; lingkaran yang menyendiri dibuang. */
  function dropLoners(cs, d) {
    const lim = d * 1.45;
    return cs.filter(a => {
      let k = 0;
      for (const b of cs) if (b !== a && Math.hypot(b.x - a.x, b.y - a.y) < lim && ++k >= 2) return true;
      return false;
    });
  }

  /* Pipa yang masuk ke dalam tidak punya tepi yang jelas, jadi dicari dari letaknya:
     - celah seukuran satu pipa di antara dua pipa yang berjarak dua kali jarak normal, atau
     - titik ketiga dari segitiga dua pipa yang bersentuhan (pipa yang menopang atau ditopang).
     Titik itu dihitung sebagai pipa bila kosong, dikelilingi paling sedikit tiga pipa,
     dan warnanya sama dengan pelindung pipa di sekitarnya. */
  function fillGaps(cs, d, r0, E, rmin, rmax, diskStat) {
    const pts = [];
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j], dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist >= d * 1.6 && dist <= d * 2.45) {          // celah di antara dua pipa
          pts.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        } else if (dist >= d * 0.85 && dist <= d * 1.2) {   // pipa ketiga yang menopang/ditopang dua pipa
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = d * 0.866 / dist;
          const px = -(b.y - a.y) * k, py = (b.x - a.x) * k;
          pts.push({ x: mx + px, y: my + py }, { x: mx - px, y: my - py });
        }
      }
    }
    const free = (x, y, lim) => cs.every(c => Math.hypot(c.x - x, c.y - y) >= lim);
    const groups = [];
    for (const p of pts) {
      if (!free(p.x, p.y, d * 0.7)) continue;
      const g = groups.find(q => Math.hypot(q.x - p.x, q.y - p.y) < d * 0.45);
      if (g) { g.sx += p.x; g.sy += p.y; g.k++; g.x = g.sx / g.k; g.y = g.sy / g.k; }
      else groups.push({ x: p.x, y: p.y, sx: p.x, sy: p.y, k: 1 });
    }
    const out = [];
    for (const g of groups) {
      const near = cs.filter(c => Math.hypot(c.x - g.x, c.y - g.y) < d * 1.3);
      if (near.length < 3) continue;
      // cari pusat terbaik di sekitar titik tengah
      let best = { x: g.x, y: g.y, r: r0, s: 0 };
      const R = Math.round(d * 0.2);
      for (let dy = -R; dy <= R; dy += 2) {
        for (let dx = -R; dx <= R; dx += 2) {
          const fit = fitRadius(E, Math.round(g.x + dx), Math.round(g.y + dy), rmin, rmax);
          if (fit && fit.support > best.s) best = { x: Math.round(g.x + dx), y: Math.round(g.y + dy), r: fit.r, s: fit.support };
        }
      }
      if (best.s < 0.12) best = { x: Math.round(g.x), y: Math.round(g.y), r: r0, s: 0 };
      if (visibleFrac(best.x, best.y, best.r, E.B) < 0.5) continue;
      if (!free(best.x, best.y, d * 0.7) || !out.every(c => Math.hypot(c.x - best.x, c.y - best.y) >= d * 0.7)) continue;
      const st = diskStat(best.x, best.y, r0 * 0.6);
      if (st.cover < 0.75 || st.hue < 0) continue;
      const ref = meanHue(near);
      if (ref >= 0 && hueDist(ref, st.hue) > 15) continue;
      out.push({ x: best.x, y: best.y, r: best.r, hue: st.hue, fill: true });
    }
    return out;
  }

  /**
   * opt.colorMode   'auto' (semua warna jenuh) | 'samples' (warna dari ketukan)
   * opt.samples     [{h, s, v}]
   * opt.roi         {x, y, w, h} | null
   * opt.radius      jari-jari (px) | null = otomatis
   * opt.sens        0..1 (makin besar makin banyak lingkaran diterima)
   */
  function detect(imageData, opt) {
    opt = opt || {};
    const w = imageData.width, h = imageData.height, n = w * h;
    let data = imageData.data;
    const roi = opt.roi ? {
      x: Math.max(0, Math.round(opt.roi.x)), y: Math.max(0, Math.round(opt.roi.y)),
      w: Math.min(w, Math.round(opt.roi.w)), h: Math.min(h, Math.round(opt.roi.h))
    } : { x: 0, y: 0, w, h };

    data = stretch(data, n);
    const gray = toGray(data, n);
    const blurred = gaussBlur(gray, w, h, 1.4);
    const { gx, gy, mag } = sobel(blurred, w, h);
    const frac = opt.edgeFrac || 0.10;
    if (opt.illum !== false) {
      // gabungkan dua peta tepi: apa adanya, dan yang sudah dikoreksi cahaya (untuk bagian berbayang).
      // Masing-masing dibagi ambangnya sendiri, lalu diambil yang lebih kuat.
      const x0 = Math.max(1, roi.x), y0 = Math.max(1, roi.y), x1 = Math.min(w - 1, roi.x + roi.w), y1 = Math.min(h - 1, roi.y + roi.h);
      const t1 = edgeThreshold(mag, w, x0, y0, x1, y1, frac) || 1;
      const magN = Float32Array.from(mag);
      normalizeIllum(magN, gray, w, h);
      const t2 = edgeThreshold(magN, w, x0, y0, x1, y1, frac) || 1;
      for (let i = 0; i < n; i++) mag[i] = Math.max(mag[i] / t1, magN[i] / t2);
    }
    const E = buildEdges(gx, gy, mag, w, h, opt.illum !== false ? 0.14 : frac, roi);   // gabungan dua peta: ambil porsi sedikit lebih besar

    const mask = buildMask(data, n, opt);
    const filter = function (cx, cy, r) {
        const rr = r * 0.85, r2 = rr * rr;
        const xa = Math.max(0, Math.floor(cx - rr)), xb = Math.min(w - 1, Math.ceil(cx + rr));
        const ya = Math.max(0, Math.floor(cy - rr)), yb = Math.min(h - 1, Math.ceil(cy + rr));
        let tot = 0, hit = 0;
        for (let y = ya; y <= yb; y++) {
          for (let x = xa; x <= xb; x++) {
            const dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy <= r2) { tot++; hit += mask[y * w + x]; }
          }
        }
      return tot > 0 && hit / tot >= (opt.cover || 0.5);
    };

    let r0 = opt.radius || null;
    if (!r0) {
      r0 = estimateRadius(E, w, h, filter);
      if (!r0) return { error: 'radius' };
    }
    const rmin = Math.max(3, Math.round(r0 * 0.78)), rmax = Math.round(r0 * 1.28);
    const sens = opt.sens == null ? 0.5 : opt.sens;
    let circles = houghPass(E, w, h, rmin, rmax, {
      voteMin: 0.2 * TAU * rmin,
      minSupport: 0.55 - 0.35 * sens,
      minDist: r0 * 1.35,
      filter
    });

    const hsv = toHSV(data, n);
    const diskStat = (cx, cy, rr) => statDisk(mask, hsv.H, w, h, cx, cy, rr);
    circles.forEach(c => { const s0 = diskStat(c.x, c.y, c.r * 0.8); c.hue = s0.hue; c.cover = s0.cover; });

    if (circles.length >= 8) {
      circles = dropHueOutliers(circles);
      circles = dropOddEdge(circles, r0);
      let d = spacing(circles, r0);
      circles = dropLoners(circles, d);
      if (opt.fill !== false) {
        for (let pass = 0; pass < 6; pass++) {
          d = spacing(circles, r0);
          const add = fillGaps(circles, d, r0, E, rmin, rmax, diskStat);
          if (!add.length) break;
          circles = circles.concat(add);
        }
      }
    }

    // dengan area dibatasi: hanya pipa yang pusatnya di dalam area
    const B = E.B;
    circles = circles.filter(c => c.x >= B.x0 && c.x <= B.x1 && c.y >= B.y0 && c.y <= B.y1);

    return {
      circles: circles.map(c => ({ x: c.x, y: c.y, r: c.r, fill: !!c.fill })),
      radius: r0, mask
    };
  }

  global.PipaDetector = { detect, colorMask, sampleColor, rgbToHsv };
})(typeof window !== 'undefined' ? window : globalThis);
