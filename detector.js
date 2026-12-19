/* detector.js: mendeteksi ujung pipa pada foto. Murni JavaScript, tanpa library.
 *
 * Alur:
 *   foto -> abu-abu -> blur -> tepi (Sobel) -> pemungutan suara lingkaran (Hough gradien)
 *   -> cocokkan jari-jari tiap pusat -> (mode berpelindung) saring dengan mask warna
 *
 * PipaDetector.detect(imageData, opsi) mengembalikan { circles: [{x, y, r}], radius } atau { error }.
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

  /* Mask warna: 1 = piksel yang mirip warna pelindung. */
  function maskAuto(hsv, n, sMin, vMin) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = hsv.S[i] >= sMin && hsv.V[i] >= vMin ? 1 : 0;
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
  function buildEdges(gx, gy, mag, w, h, frac, roi) {
    const x0 = Math.max(1, roi.x), y0 = Math.max(1, roi.y);
    const x1 = Math.min(w - 1, roi.x + roi.w), y1 = Math.min(h - 1, roi.y + roi.h);
    let mx = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const m = mag[y * w + x]; if (m > mx) mx = m; }
    const E = { n: 0, x: null, y: null, dx: null, dy: null, w, h, G: 16 };
    if (mx === 0) { E.x = E.y = new Float32Array(0); E.dx = E.dy = E.x; E.cellStart = new Int32Array(1); E.cellList = new Int32Array(0); E.gw = 1; E.gh = 1; return E; }

    const BINS = 512, hist = new Uint32Array(BINS);
    let total = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[Math.min(BINS - 1, (mag[y * w + x] / mx * BINS) | 0)]++; total++; }
    let cum = 0, tb = BINS - 1;
    for (let b = BINS - 1; b >= 0; b--) { cum += hist[b]; if (cum >= frac * total) { tb = b; break; } }
    const thr = Math.max(tb / BINS * mx, mx * 0.06);

    // penipisan tepi: piksel harus lebih kuat dari kedua tetangganya searah gradien
    const keep = new Uint8Array(w * h);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (m < thr) continue;
        const nx = Math.round(gx[i] / m), ny = Math.round(gy[i] / m);
        if (m >= mag[i + ny * w + nx] && m >= mag[i - ny * w - nx]) { keep[i] = 1; n++; }
      }
    }
    E.n = n;
    E.x = new Float32Array(n); E.y = new Float32Array(n); E.dx = new Float32Array(n); E.dy = new Float32Array(n);
    let k = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x, m = mag[i];
        if (keep[i]) { E.x[k] = x; E.y[k] = y; E.dx[k] = gx[i] / m; E.dy[k] = gy[i] / m; k++; }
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
    return { r, support: best / (TAU * r) };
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
      : maskAuto(hsv, n, opt.satMin || 0.30, opt.valMin || 0.15);
  }

  function colorMask(imageData, opt) {
    return buildMask(imageData.data, imageData.width * imageData.height, opt || {});
  }


  function estimateRadius(E, w, h, filter) {
    const rmin = Math.max(4, Math.round(0.008 * w)), rmax = Math.round(0.05 * w);
    const found = houghPass(E, w, h, rmin, rmax, {
      voteMin: 0.2 * TAU * rmin, minSupport: 0.42, minDist: rmin * 1.6, filter, maxOut: 600
    });
    if (found.length < 8) return null;
    const rs = found.map(c => c.r).sort((a, b) => a - b);
    return rs[rs.length >> 1];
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
    const w = imageData.width, h = imageData.height, n = w * h, data = imageData.data;
    const roi = opt.roi ? {
      x: Math.max(0, Math.round(opt.roi.x)), y: Math.max(0, Math.round(opt.roi.y)),
      w: Math.min(w, Math.round(opt.roi.w)), h: Math.min(h, Math.round(opt.roi.h))
    } : { x: 0, y: 0, w, h };

    const blurred = gaussBlur(toGray(data, n), w, h, 1.4);
    const { gx, gy, mag } = sobel(blurred, w, h);
    const E = buildEdges(gx, gy, mag, w, h, opt.edgeFrac || 0.10, roi);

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

    return { circles: circles.map(c => ({ x: c.x, y: c.y, r: c.r })), radius: r0, mask };
  }

  global.PipaDetector = { detect, colorMask, sampleColor, rgbToHsv };
})(typeof window !== 'undefined' ? window : globalThis);
