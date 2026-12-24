/* peta.js: menyusun peta tumpukan dari potongan-potongan video. Berjalan di Web Worker.
 *
 * Gagasannya: ujung pipa dalam satu tumpukan terletak di satu bidang dan ukurannya sama.
 * Jadi tumpukan = kumpulan lingkaran berjari-jari 1 di satu bidang, dan tiap frame video
 * = satu homografi (bidang -> gambar). Dari situ:
 *   1. titik ciri (SIFT) di tutup pipa dicocokkan antarframe, termasuk saat kamera kembali,
 *   2. frame disusun satu per satu, dimulai dari yang paling tampak depan,
 *   3. letak pipa dan kamera dirapikan bersama (bundle adjustment),
 *   4. pipa yang tidak tersambung ke blok utama, atau ukurannya lain, dibuang.
 * Tiap pipa hanya punya satu tempat di peta, jadi tidak terhitung dua kali.
 *
 * Koordinat gambar dinormalkan: (piksel - tengah) / (sisi terpanjang / 2), kira-kira -1..1.
 * Galat dilaporkan dalam piksel gambar 960 (dikali 480).
 */
(function (g) {
  'use strict';

  const CFG = {
    fitur: 700,           // titik ciri per frame
    rasio: 0.75,          // uji rasio pencocokan
    yakin: 0.4,           // ambang keyakinan untuk memunculkan pipa baru
    lemah: 0.15,          // ambang untuk mencocokkan pipa yang sudah ada
    dekatMin: 28, jauhMin: 20,   // titik cocok minimal antara frame berdekatan / berjauhan
    sambung: 3.3,         // jarak pusat (dalam jari-jari) yang masih dianggap satu blok
    minLihat: 3           // pipa harus terlihat di sekian potongan video
  };

  /* ---------- matriks 3x3 (array 9, baris demi baris) ---------- */
  const mul = (a, b) => { const o = new Float64Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]; return o; };
  function inv(m) {
    const [a, b, c, d, e, f, h, i, j] = m, A = e * j - f * i, B = f * h - d * j, C = d * i - e * h, D = a * A + b * B + c * C;
    return Float64Array.from([A / D, (c * i - b * j) / D, (b * f - c * e) / D, B / D, (a * j - c * h) / D, (c * d - a * f) / D, C / D, (b * h - a * i) / D, (a * e - b * d) / D]);
  }
  const ap = (h, x, y) => { const z = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z, z]; };
  const unit = (h) => { let s = 0; for (const v of h) s += v * v; s = Math.sqrt(s); return h.map((v) => v / s); };
  const median = (a) => { if (!a.length) return NaN; const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };

  /* ---------- titik ciri SIFT ---------- */

  function blur(src, w, h, sg) {
    const r = Math.max(1, Math.ceil(sg * 3)), k = new Float32Array(2 * r + 1);
    let s = 0;
    for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-0.5 * i * i / sg / sg);
    for (let i = 0; i <= 2 * r; i++) k[i] /= s;
    const t = new Float32Array(w * h), o = new Float32Array(w * h), row = new Float32Array(w + 2 * r);
    for (let y = 0; y < h; y++) {
      const p = y * w;
      for (let x = 0; x < w; x++) row[x + r] = src[p + x];
      for (let x = 0; x < r; x++) { row[x] = src[p]; row[w + r + x] = src[p + w - 1]; }
      for (let x = 0; x < w; x++) { let v = 0; for (let i = 0; i <= 2 * r; i++) v += k[i] * row[x + i]; t[p + x] = v; }
    }
    for (let i = -r; i <= r; i++) {
      const kk = k[i + r];
      for (let y = 0; y < h; y++) {
        const q = Math.min(h - 1, Math.max(0, y + i)) * w, p = y * w;
        for (let x = 0; x < w; x++) o[p + x] += kk * t[q + x];
      }
    }
    return o;
  }

  /* gray: Uint8Array; mask(x, y) -> boleh dipakai. Hasil: { n, xy (ternormalkan), d (Uint8 n x 128) } */
  function sift(gray, w, h, maxN, mask) {
    const S = 3, s0 = 1.6, kk = Math.pow(2, 1 / S), thr = 0.02 / S;
    let base = new Float32Array(w * h);
    for (let i = 0; i < base.length; i++) base[i] = gray[i] / 255;
    base = blur(base, w, h, Math.sqrt(s0 * s0 - 0.25));
    const oct = [], K = [];
    for (let o = 0, W = w, H = h; o < 5 && Math.min(W, H) >= 32; o++) {
      const G = [base];
      for (let i = 1; i < S + 3; i++) { const sp = s0 * Math.pow(kk, i - 1); G.push(blur(G[i - 1], W, H, sp * Math.sqrt(kk * kk - 1))); }
      const D = [];
      for (let i = 0; i < S + 2; i++) { const a = G[i], b = G[i + 1], d = new Float32Array(W * H); for (let j = 0; j < d.length; j++) d[j] = b[j] - a[j]; D.push(d); }
      oct.push({ G, W, H });
      for (let s = 1; s <= S; s++) {
        const d = D[s], dp = D[s - 1], dn = D[s + 1];
        for (let y = 6; y < H - 6; y++) for (let x = 6; x < W - 6; x++) {
          const p = y * W + x, v = d[p];
          if (v < 0.5 * thr && v > -0.5 * thr) continue;
          let ok = true;
          if (v > 0) {
            for (let a = -1; a <= 1 && ok; a++) { const q = p + a * W; if ((a && (d[q] >= v)) || d[q - 1] >= v || d[q + 1] >= v || dp[q] >= v || dp[q - 1] >= v || dp[q + 1] >= v || dn[q] >= v || dn[q - 1] >= v || dn[q + 1] >= v) ok = false; }
          } else {
            for (let a = -1; a <= 1 && ok; a++) { const q = p + a * W; if ((a && (d[q] <= v)) || d[q - 1] <= v || d[q + 1] <= v || dp[q] <= v || dp[q - 1] <= v || dp[q + 1] <= v || dn[q] <= v || dn[q - 1] <= v || dn[q + 1] <= v) ok = false; }
          }
          if (!ok) continue;
          const gx = (d[p + 1] - d[p - 1]) / 2, gy = (d[p + W] - d[p - W]) / 2;
          const xx = d[p + 1] + d[p - 1] - 2 * v, yy = d[p + W] + d[p - W] - 2 * v, xy = (d[p + W + 1] - d[p + W - 1] - d[p - W + 1] + d[p - W - 1]) / 4;
          const det = xx * yy - xy * xy, tr = xx + yy;
          if (det <= 0 || tr * tr * 10 >= 121 * det) continue;                 // tepi, bukan titik
          const dx = Math.max(-0.6, Math.min(0.6, -(yy * gx - xy * gy) / det)), dy = Math.max(-0.6, Math.min(0.6, -(xx * gy - xy * gx) / det));
          const c = Math.abs(v + 0.5 * (gx * dx + gy * dy));
          if (c < thr) continue;
          const f = 1 << o, X = (x + dx) * f, Y = (y + dy) * f;
          if (mask && !mask(X, Y)) continue;
          K.push({ o, s, x: x + dx, y: y + dy, X, Y, c, lap: v > 0 ? 1 : 0, sg: s0 * Math.pow(kk, s) });
        }
      }
      const g2 = G[S], W2 = W >> 1, H2 = H >> 1; base = new Float32Array(W2 * H2);
      for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) base[y * W2 + x] = g2[2 * y * W + 2 * x];
      W = W2; H = H2;
    }
    K.sort((a, b) => b.c - a.c);
    if (K.length > maxN) K.length = maxN;
    const F = [], hist = new Float32Array(36), hs = new Float32Array(36);
    for (const k of K) {
      const { G, W, H } = oct[k.o], im = G[k.s], sw = 1.5 * k.sg, r = Math.round(3 * sw), cx = Math.round(k.x), cy = Math.round(k.y);
      hist.fill(0);
      for (let j = -r; j <= r; j++) {
        const y = cy + j; if (y < 1 || y >= H - 1) continue;
        for (let i = -r; i <= r; i++) {
          const x = cx + i; if (x < 1 || x >= W - 1) continue;
          const p = y * W + x, a = im[p + 1] - im[p - 1], b = im[p + W] - im[p - W];
          let t = Math.atan2(b, a) * 18 / Math.PI; if (t < 0) t += 36;
          hist[Math.round(t) % 36] += Math.exp(-(i * i + j * j) / (2 * sw * sw)) * Math.sqrt(a * a + b * b);
        }
      }
      let mx = 0;
      for (let i = 0; i < 36; i++) { hs[i] = (hist[(i + 34) % 36] + hist[(i + 2) % 36]) / 16 + (hist[(i + 35) % 36] + hist[(i + 1) % 36]) / 4 + hist[i] * 0.375; if (hs[i] > mx) mx = hs[i]; }
      let np = 0;
      for (let i = 0; i < 36 && np < 2; i++) {
        const l = hs[(i + 35) % 36], c = hs[i], q = hs[(i + 1) % 36];
        if (c > l && c > q && c >= 0.8 * mx) { np++; F.push({ k, a: (i + 0.5 * (l - q) / (l - 2 * c + q)) * Math.PI / 18 }); }
      }
    }
    const n = F.length, d = new Uint8Array(n * 128), xy = new Float64Array(2 * n), lap = new Uint8Array(n), sc = Math.max(w, h) / 2, v = new Float32Array(128);
    for (let q = 0; q < n; q++) {
      const { k, a } = F[q], { G, W, H } = oct[k.o], im = G[k.s], hw = 3 * k.sg, ct = Math.cos(a) / hw, st = Math.sin(a) / hw;
      const r = Math.min(Math.round(hw * 1.4142 * 2.5), 40), cx = Math.round(k.x), cy = Math.round(k.y);
      v.fill(0);
      for (let j = -r; j <= r; j++) {
        const y = cy + j; if (y < 1 || y >= H - 1) continue;
        for (let i = -r; i <= r; i++) {
          const x = cx + i; if (x < 1 || x >= W - 1) continue;
          const u = i * ct + j * st, t = -i * st + j * ct, bx = u + 1.5, by = t + 1.5;
          if (bx <= -1 || bx >= 4 || by <= -1 || by >= 4) continue;
          const p = y * W + x, gx = im[p + 1] - im[p - 1], gy = im[p + W] - im[p - W];
          let an = (Math.atan2(gy, gx) - a) * 4 / Math.PI; an -= Math.floor(an / 8) * 8;
          const m = Math.sqrt(gx * gx + gy * gy) * Math.exp(-(u * u + t * t) / 8);
          const x0 = Math.floor(bx), y0 = Math.floor(by), o0 = Math.floor(an) & 7, fx = bx - x0, fy = by - y0, fo = an - Math.floor(an), o1 = (o0 + 1) & 7;
          for (let yy = 0; yy < 2; yy++) {
            const Y = y0 + yy; if (Y < 0 || Y > 3) continue;
            const my = m * (yy ? fy : 1 - fy);
            for (let xx = 0; xx < 2; xx++) {
              const X = x0 + xx; if (X < 0 || X > 3) continue;
              const mm = my * (xx ? fx : 1 - fx), b = (Y * 4 + X) * 8;
              v[b + o0] += mm * (1 - fo); v[b + o1] += mm * fo;
            }
          }
        }
      }
      let s = 0; for (let i = 0; i < 128; i++) s += v[i] * v[i];
      const lim = 0.2 * Math.sqrt(s); s = 0;
      for (let i = 0; i < 128; i++) { if (v[i] > lim) v[i] = lim; s += v[i] * v[i]; }
      s = 512 / Math.max(1e-9, Math.sqrt(s));
      for (let i = 0; i < 128; i++) d[q * 128 + i] = Math.min(255, v[i] * s);
      xy[2 * q] = (k.X - w / 2) / sc; xy[2 * q + 1] = (k.Y - h / 2) / sc; lap[q] = k.lap;
    }
    return { n, xy, d, lap };
  }

  /* Cocokkan dua frame. Hasil: daftar pasangan indeks [a0, b0, a1, b1, ...]. */
  function match(A, B) {
    const R2 = CFG.rasio * CFG.rasio, da = A.d, db = B.d, bestOf = new Map();
    for (let i = 0; i < A.n; i++) {
      let b1 = 1e9, b2 = 1e9, bi = -1;
      const p = i * 128, L = A.lap[i];
      for (let j = 0; j < B.n; j++) {
        if (B.lap[j] !== L) continue;
        let s = 0, q = j * 128;
        for (let c = 0; c < 128 && s < b2; c += 16) for (let e = c; e < c + 16; e++) { const t = da[p + e] - db[q + e]; s += t * t; }
        if (s < b1) { b2 = b1; b1 = s; bi = j; } else if (s < b2) b2 = s;
      }
      if (bi >= 0 && b1 < R2 * b2) { const o = bestOf.get(bi); if (!o || b1 < o[1]) bestOf.set(bi, [i, b1]); }
    }
    const out = [];
    for (const [j, [i]] of bestOf) out.push(i, j);
    return out;
  }

  /* ---------- homografi ---------- */

  let seed = 1;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

  function solve(M, n) {               // eliminasi Gauss, M: n baris x (n + 1)
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      const t = M[c]; M[c] = M[p]; M[p] = t;
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = M[i][n] / M[i][i];
    return x;
  }

  function fitH(P, idx, wt) {          // P: [x, y, u, v, ...]; kuadrat terkecil, h33 = 1
    const n = 8, M = []; for (let i = 0; i < n; i++) M.push(new Float64Array(9));
    const r = new Float64Array(9);
    const add = (w) => { for (let a = 0; a < 8; a++) if (r[a]) for (let b = 0; b < 9; b++) M[a][b] += w * r[a] * r[b]; };
    for (let q = 0; q < idx.length; q++) {
      const i = 4 * idx[q], x = P[i], y = P[i + 1], u = P[i + 2], v = P[i + 3], w = wt ? wt[q] : 1;
      r[0] = x; r[1] = y; r[2] = 1; r[3] = r[4] = r[5] = 0; r[6] = -u * x; r[7] = -u * y; r[8] = u; add(w);
      r[0] = r[1] = r[2] = 0; r[3] = x; r[4] = y; r[5] = 1; r[6] = -v * x; r[7] = -v * y; r[8] = v; add(w);
    }
    const h = solve(M, 8); return h && Float64Array.from([...h, 1]);
  }

  function ransac(P, tol, maxIt) {
    const n = P.length / 4, t2 = tol * tol; if (n < 8) return null;
    let best = null, bc = 0, lim = maxIt;
    const err2 = (h, i) => { const [a, b, z] = ap(h, P[i], P[i + 1]); if (z <= 0.02) return 1e9; const dx = a - P[i + 2], dy = b - P[i + 3]; return dx * dx + dy * dy; };
    for (let it = 0; it < lim; it++) {
      const s = []; while (s.length < 4) { const k = Math.floor(rnd() * n) % n; if (s.indexOf(k) < 0) s.push(k); }
      const h = fitH(P, s); if (!h) continue;
      let c = 0; for (let i = 0; i < n; i++) { if (err2(h, 4 * i) < t2) c++; else if (c + n - i <= bc) break; }
      if (c > bc) { bc = c; best = h; lim = Math.min(maxIt, Math.ceil(Math.log(0.002) / Math.log(1 - Math.pow(Math.min(0.999, c / n), 4) + 1e-12))+ 20); }
    }
    if (!best) return null;
    let inl = [];
    for (let k = 0; k < 4; k++) {
      inl = []; const w = [];
      for (let i = 0; i < n; i++) { const e = err2(best, 4 * i); if (e < t2 * (k < 2 ? 2 : 1)) { inl.push(i); w.push(1 / (1 + e / t2 * 4)); } }
      if (inl.length < 6) return null;
      const h = fitH(P, inl, w); if (!h) break; best = h;
    }
    inl = []; for (let i = 0; i < n; i++) if (err2(best, 4 * i) < t2) inl.push(i);
    return { H: best, inl };
  }

  /* Kotak pembatas lingkaran berjari-jari 1 di (x, y) setelah diproyeksikan (konik dual, persis). */
  function bbox(h, x, y, o, p) {
    const c0 = h[0] * x + h[1] * y + h[2], c1 = h[3] * x + h[4] * y + h[5], c2 = h[6] * x + h[7] * y + h[8];
    let q = c2 * c2 - h[6] * h[6] - h[7] * h[7]; if (Math.abs(q) < 1e-9) q = 1e-9;
    const mx = (c0 * c2 - h[0] * h[6] - h[1] * h[7]) / q, my = (c1 * c2 - h[3] * h[6] - h[4] * h[7]) / q;
    const sx = Math.sqrt(Math.max(1e-8, mx * mx - (c0 * c0 - h[0] * h[0] - h[1] * h[1]) / q)), sy = Math.sqrt(Math.max(1e-8, my * my - (c1 * c1 - h[3] * h[3] - h[4] * h[4]) / q));
    o[p] = mx - sx; o[p + 1] = my - sy; o[p + 2] = mx + sx; o[p + 3] = my + sy;
    return q > 1e-6 ? c2 : -1;            // > 0: di depan kamera dan seluruh lingkaran terlihat wajar
  }

  /* ---------- merapikan letak kamera dan pipa bersama-sama ---------- */

  function chol(A, n) {                  // A (segitiga bawah) -> L, di tempat
    for (let i = 0; i < n; i++) {
      const ri = i * n;
      for (let j = 0; j <= i; j++) {
        const rj = j * n; let s = A[ri + j];
        for (let k = 0; k < j; k++) s -= A[ri + k] * A[rj + k];
        if (i === j) { if (s <= 1e-14) return false; A[ri + i] = Math.sqrt(s); } else A[ri + j] = s / A[rj + j];
      }
    }
    return true;
  }

  const WT = [0.5, 1, 0.5, 1];           // sisi kiri/kanan kotak kurang tepat (badan pipa ikut terlihat)

  function rapikan(M, cams, fs, maxIt, opt) {
    opt = opt || {};
    const { H, X, obs, tie } = M, at = new Int32Array(H.length).fill(-1); cams.forEach((c, i) => { at[c] = i; });
    const nc = cams.length, n = 9 * nc, np = X.length, U = 480, O = obs.filter((o) => at[o.c] >= 0), T = tie.filter((t) => at[t.a] >= 0 && at[t.b] >= 0);
    const fs2 = fs * fs, b0 = new Float64Array(4), b1 = new Float64Array(4);
    const cost = (H, X) => {
      let s = 0;
      for (const o of O) {
        bbox(H[o.c], X[o.k][0], X[o.k][1], b0, 0);
        for (let e = 0; e < 4; e++) { const r = Math.max(-2e3, Math.min(2e3, (b0[e] - o.b[e]) * U)) * WT[e] * o.w; s += fs2 * Math.log1p(r * r / fs2); }
      }
      for (const t of T) {
        const R = mul(H[t.b], inv(H[t.a])), P = t.p;
        for (let i = 0; i < P.length; i += 4) { const [x, y] = ap(R, P[i], P[i + 1]); for (const v of [x - P[i + 2], y - P[i + 3]]) { const r = Math.max(-2e3, Math.min(2e3, v * U)); s += t.w * fs2 * Math.log1p(r * r / fs2); } }
      }
      return s;
    };
    let lam = 1e-3, c0 = cost(H, X);
    const J = new Float64Array(4 * 11), ja = new Float64Array(18), jb = new Float64Array(18);
    for (let it = 0; it < maxIt; it++) {
      const A = new Float64Array(n * n), gc = new Float64Array(n), V = new Float64Array(np * 3), gx = new Float64Array(np * 2), W = new Map();
      for (const o of O) {
        const h = H[o.c], x = X[o.k][0], y = X[o.k][1], ci = 9 * at[o.c];
        bbox(h, x, y, b0, 0);
        for (let q = 0; q < 11; q++) {
          const e = 1e-6; let d;
          if (q < 9) { const v = h[q]; h[q] = v + e; bbox(h, x, y, b1, 0); h[q] = v; } else bbox(h, x + (q === 9 ? e : 0), y + (q === 10 ? e : 0), b1, 0);
          for (d = 0; d < 4; d++) J[d * 11 + q] = (b1[d] - b0[d]) / e * U * WT[d] * o.w;
        }
        const key = at[o.c] * np + o.k; let w = W.get(key); if (!w) W.set(key, w = new Float64Array(18));
        for (let e = 0; e < 4; e++) {
          const r = (b0[e] - o.b[e]) * U * WT[e] * o.w; if (Math.abs(r) > 2e3) continue;
          const ww = 1 / (1 + r * r / fs2), j = e * 11;
          for (let a = 0; a < 9; a++) {
            const v = ww * J[j + a]; gc[ci + a] += v * r;
            for (let b = 0; b <= a; b++) A[(ci + a) * n + ci + b] += v * J[j + b];
            w[2 * a] += v * J[j + 9]; w[2 * a + 1] += v * J[j + 10];
          }
          const p = J[j + 9], q = J[j + 10]; V[3 * o.k] += ww * p * p; V[3 * o.k + 1] += ww * p * q; V[3 * o.k + 2] += ww * q * q; gx[2 * o.k] += ww * p * r; gx[2 * o.k + 1] += ww * q * r;
        }
      }
      for (const t of T) {
        const Ia = inv(H[t.a]), Hb = H[t.b], ca = 9 * at[t.a], cb = 9 * at[t.b], P = t.p, Rm = mul(Hb, Ia);
        for (let i = 0; i < P.length; i += 4) {
          const px = P[i], py = P[i + 1];
          const Y = [Ia[0] * px + Ia[1] * py + Ia[2], Ia[3] * px + Ia[4] * py + Ia[5], Ia[6] * px + Ia[7] * py + Ia[8]];
          const zx = Hb[0] * Y[0] + Hb[1] * Y[1] + Hb[2] * Y[2], zy = Hb[3] * Y[0] + Hb[4] * Y[1] + Hb[5] * Y[2], z = Hb[6] * Y[0] + Hb[7] * Y[1] + Hb[8] * Y[2], x = zx / z, y = zy / z;
          for (let e = 0; e < 2; e++) {
            const r = ((e ? y : x) - P[i + 2 + e]) * U; if (!(Math.abs(r) < 2e3)) continue;
            const s = -(e ? y : x) / z * U, d = U / z, ww = t.w / (1 + r * r / fs2);
            for (let q = 0; q < 9; q++) { const row = (q / 3) | 0; jb[q] = (row === e ? d : row === 2 ? s : 0) * Y[q % 3]; }
            // d/dHa: -K Rm dHa Y
            for (let q = 0; q < 9; q++) { const row = (q / 3) | 0; ja[q] = -(d * Rm[3 * e + row] + s * Rm[6 + row]) * Y[q % 3]; }
            for (let a = 0; a < 9; a++) {
              const va = ww * ja[a], vb = ww * jb[a]; gc[ca + a] += va * r; gc[cb + a] += vb * r;
              for (let b = 0; b <= a; b++) { A[(ca + a) * n + ca + b] += va * ja[b]; A[(cb + a) * n + cb + b] += vb * jb[b]; }
              if (cb > ca) for (let b = 0; b < 9; b++) A[(cb + a) * n + ca + b] += vb * ja[b]; else for (let b = 0; b < 9; b++) A[(ca + a) * n + cb + b] += va * jb[b];
            }
          }
        }
      }
      // kelompokkan per pipa untuk eliminasi
      const by = Array.from({ length: np }, () => []); for (const [k, w] of W) by[k % np].push([Math.floor(k / np), w]);
      let done = true;
      for (let tr = 0; tr < 7; tr++) {
        const S = Float64Array.from(A), r = Float64Array.from(gc);
        for (let i = 0; i < n; i++) S[i * n + i] += lam * (A[i * n + i] + 1e-3);
        for (let c = 0; c < nc; c++) { const h = H[cams[c]]; for (let a = 0; a < 9; a++) for (let b = 0; b <= a; b++) S[(9 * c + a) * n + 9 * c + b] += 1e4 * h[a] * h[b]; }   // panjang H tetap 1
        const VI = [];
        for (let k = 0; k < np; k++) {
          const a = V[3 * k] * (1 + lam) + 1e-6, b = V[3 * k + 1], c = V[3 * k + 2] * (1 + lam) + 1e-6, d = a * c - b * b, I = [c / d, -b / d, a / d]; VI.push(I);
          for (const [ci, w] of by[k]) {
            const Y = new Float64Array(18); for (let q = 0; q < 9; q++) { Y[2 * q] = w[2 * q] * I[0] + w[2 * q + 1] * I[1]; Y[2 * q + 1] = w[2 * q] * I[1] + w[2 * q + 1] * I[2]; }
            for (let q = 0; q < 9; q++) r[9 * ci + q] -= Y[2 * q] * gx[2 * k] + Y[2 * q + 1] * gx[2 * k + 1];
            for (const [cj, u] of by[k]) if (cj <= ci) for (let q = 0; q < 9; q++) { const rr = (9 * ci + q) * n + 9 * cj; for (let e = 0; e < 9; e++) S[rr + e] -= Y[2 * q] * u[2 * e] + Y[2 * q + 1] * u[2 * e + 1]; }
          }
        }
        if (!chol(S, n)) { lam = Math.max(lam * 10, 1e-6); done = false; continue; }
        for (let i = 0; i < n; i++) { let s = -r[i]; for (let k = 0; k < i; k++) s -= S[i * n + k] * r[k]; r[i] = s / S[i * n + i]; }
        for (let i = n - 1; i >= 0; i--) { let s = r[i]; for (let k = i + 1; k < n; k++) s -= S[k * n + i] * r[k]; r[i] = s / S[i * n + i]; }
        const H2 = H.slice(), X2 = X.map((v) => v.slice());
        for (let c = 0; c < nc; c++) { const h = Float64Array.from(H[cams[c]]); for (let q = 0; q < 9; q++) h[q] += r[9 * c + q]; H2[cams[c]] = unit(h); }
        for (let k = 0; k < np; k++) {
          let a = -gx[2 * k], b = -gx[2 * k + 1]; for (const [ci, w] of by[k]) for (let q = 0; q < 9; q++) { a -= w[2 * q] * r[9 * ci + q]; b -= w[2 * q + 1] * r[9 * ci + q]; }
          if (by[k].length) { X2[k][0] += VI[k][0] * a + VI[k][1] * b; X2[k][1] += VI[k][1] * a + VI[k][2] * b; }
        }
        const c1 = cost(H2, X2);
        if (c1 < c0) { for (const c of cams) H[c] = H2[c]; for (let k = 0; k < np; k++) X[k] = X2[k]; done = (c0 - c1) / c0 < (opt.tol || 2e-3); c0 = c1; lam = Math.max(lam / 6, 1e-9); break; }
        lam *= 8; done = true;
      }
      if (done) break;
    }
  }

  const iou = (a, b, o) => { const w = Math.min(a[2], b[o + 2]) - Math.max(a[0], b[o]), h = Math.min(a[3], b[o + 3]) - Math.max(a[1], b[o + 1]); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[o + 2] - b[o]) * (b[o + 3] - b[o + 1]) - i); };

  /* ---------- menyusun peta ---------- */

  /* frames: [{ gray, w, h, det: [[x1, y1, x2, y2, skor], ...] (piksel) }]
     opsi: { onProgress(tahap, 0..1), titik: { f, x, y } (piksel, pipa di blok yang dipilih) } */
  function susun(frames, opt) {
    opt = opt || {}; seed = 1;
    const log = opt.log || (() => {}), prog = opt.onProgress || (() => {}), N = frames.length;
    const D = frames.map((f) => {
      const s = Math.max(f.w, f.h) / 2, mx = f.w / 2, my = f.h / 2, e = 0.006 * s;
      return f.det.filter((d) => d[4] >= CFG.lemah && d[3] - d[1] >= 0.06 * 2 * s && d[0] > e && d[1] > e && d[2] < f.w - e && d[3] < f.h - e)
        .map((d) => ({ b: [(d[0] - mx) / s, (d[1] - my) / s, (d[2] - mx) / s, (d[3] - my) / s], s: d[4] }));
    });

    // 1. titik ciri di dalam kotak pipa
    const F = frames.map((f, i) => {
      const B = f.det.filter((d) => d[4] >= 0.3), m = B.length >= 3 ? new Uint8Array(f.w * f.h) : null;
      if (m) for (const d of B) { const x0 = Math.max(0, d[0] | 0), x1 = Math.min(f.w - 1, d[2] | 0); for (let y = Math.max(0, d[1] | 0); y <= Math.min(f.h - 1, d[3] | 0); y++) m.fill(1, y * f.w + x0, y * f.w + x1 + 1); }
      const r = sift(f.gray, f.w, f.h, CFG.fitur, m && ((x, y) => m[(y | 0) * f.w + (x | 0)]));
      prog('ciri', (i + 1) / N); return r;
    });

    // 2. pasangan frame: yang berdekatan semuanya, yang berjauhan tiap 3 frame (untuk kamera yang kembali)
    const near = [], far = [];
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) { if (b - a <= 3) near.push([a, b]); else if (a % 3 === 0 && b % 3 === 0) far.push([a, b]); }
    const pairs = near.concat(far), E = [], tol = 5 / 480;
    pairs.forEach(([a, b], q) => {
      if (q % 8 === 0) prog('cocok', q / pairs.length);
      const m = match(F[a], F[b]); if (m.length < 2 * CFG.jauhMin) return;
      const P = new Float64Array(m.length * 2); for (let i = 0; i < m.length; i += 2) { P[2 * i] = F[a].xy[2 * m[i]]; P[2 * i + 1] = F[a].xy[2 * m[i] + 1]; P[2 * i + 2] = F[b].xy[2 * m[i + 1]]; P[2 * i + 3] = F[b].xy[2 * m[i + 1] + 1]; }
      const r = ransac(P, tol, 1200); if (!r || r.inl.length < (b - a <= 3 ? CFG.dekatMin : CFG.jauhMin)) return;
      const k = Math.min(12, r.inl.length), p = new Float64Array(4 * k), s = r.inl.length / k; for (let i = 0; i < k; i++) p.set(P.subarray(4 * r.inl[Math.floor(i * s)], 4 * r.inl[Math.floor(i * s)] + 4), 4 * i);
      E.push({ a, b, H: r.H, n: r.inl.length, p, w: 1 });
    });
    log('pasangan', E.length, 'jauh', E.filter((e) => e.b - e.a > 3).length);

    // 3. frame awal: banyak pipa, kotak paling bulat, ukuran paling seragam
    let ref = -1, rs = -1;
    D.forEach((d, i) => {
      const q = d.filter((x) => x.s >= CFG.yakin); if (q.length < 4) return;
      const as = median(q.map((x) => Math.min((x.b[2] - x.b[0]) / (x.b[3] - x.b[1]), (x.b[3] - x.b[1]) / (x.b[2] - x.b[0])))), hh = q.map((x) => x.b[3] - x.b[1]).sort((a, b) => a - b), u = hh[Math.floor(hh.length * 0.15)] / hh[Math.floor(hh.length * 0.85)];
      const v = as * as * u * Math.sqrt(Math.min(20, q.length)) * (E.some((e) => e.a === i || e.b === i) ? 1 : 0.3); if (v > rs) { rs = v; ref = i; }
    });
    if (ref < 0) return { error: 'sedikit' };
    const M = { H: new Array(N).fill(null), X: [], obs: [], tie: E }, box = new Float64Array(4);
    {
      const q = D[ref].filter((x) => x.s >= CFG.yakin), r = median(q.map((x) => (x.b[2] - x.b[0] + x.b[3] - x.b[1]) / 4));
      M.H[ref] = unit(Float64Array.from([r, 0, 0, 0, r, 0, 0, 0, 1]));
    }
    log('frame awal', ref, D[ref].length);
    const cams = [ref];

    function assign(list) {                        // kotak -> pipa, satu lawan satu, menurut tumpang tindih
      M.obs = M.obs.filter((o) => list.indexOf(o.c) < 0);
      for (const c of list) {
        const d = D[c], h = M.H[c], C = [];
        for (let k = 0; k < M.X.length; k++) {
          if (bbox(h, M.X[k][0], M.X[k][1], box, 0) <= 0) continue;
          if (box[0] > 1.3 || box[2] < -1.3 || box[1] > 1.3 || box[3] < -1.3) continue;
          for (let i = 0; i < d.length; i++) { const u = iou(d[i].b, box, 0) * (0.6 + 0.4 * d[i].s); if (u > 0.36) C.push([u, i, k]); }
        }
        C.sort((a, b) => b[0] - a[0]); const ud = new Set(), uk = new Set();
        for (const [, i, k] of C) { if (ud.has(i) || uk.has(k)) continue; ud.add(i); uk.add(k); M.obs.push({ c, k, i, b: d[i].b, w: Math.sqrt(d[i].s) }); }
      }
    }
    function calon(c, minS) {                      // kotak yang belum punya pipa dan muat di tempat kosong
      const used = new Set(); for (const o of M.obs) if (o.c === c) used.add(o.i);
      const hi = inv(M.H[c]), out = [];
      D[c].forEach((d, i) => {
        if (used.has(i) || d.s < minS) return;
        const [x, y] = ap(hi, (d.b[0] + d.b[2]) / 2, (d.b[1] + d.b[3]) / 2); if (!isFinite(x) || bbox(M.H[c], x, y, box, 0) <= 0) return;
        const qy = (d.b[3] - d.b[1]) / (box[3] - box[1]), qx = (d.b[2] - d.b[0]) / (box[2] - box[0]); if (qy < 0.72 || qy > 1.4 || qx < 0.6 || qx > 1.7) return;
        let m = 1e9; for (const p of M.X) m = Math.min(m, Math.hypot(p[0] - x, p[1] - y)); out.push({ c, i, x, y, m, s: d.s });
      });
      return out;
    }
    const tambah = (c) => { for (const q of calon(c, CFG.yakin).sort((a, b) => b.s - a.s)) { if (M.X.every((p) => Math.hypot(p[0] - q.x, p[1] - q.y) > 1.45)) M.X.push([q.x, q.y]); } };
    function gabung(lim) {                         // pipa yang berimpit dan tidak pernah terlihat bersamaan = pipa yang sama
      let any = 0;
      for (;;) {
        const fr = M.X.map(() => new Set()); for (const o of M.obs) fr[o.k].add(o.c);
        let b = null;
        for (let p = 0; p < M.X.length; p++) for (let q = p + 1; q < M.X.length; q++) {
          const d = Math.hypot(M.X[p][0] - M.X[q][0], M.X[p][1] - M.X[q][1]); if (d >= lim || (b && d >= b.d)) continue;
          let both = 0; for (const c of fr[p]) if (fr[q].has(c)) both++;
          if (both > Math.max(1, 0.15 * Math.min(fr[p].size, fr[q].size))) continue; b = { d, p, q };
        }
        if (!b) return any;
        const w1 = fr[b.p].size + 0.01, w2 = fr[b.q].size + 0.01, P = M.X[b.p], Q = M.X[b.q]; P[0] = (P[0] * w1 + Q[0] * w2) / (w1 + w2); P[1] = (P[1] * w1 + Q[1] * w2) / (w1 + w2); hapus(new Set([b.q]), b.p); any++;
      }
    }
    function hapus(S, ke) {
      if (!S.size) return; const map = [], X = []; M.X.forEach((p, k) => { if (S.has(k)) map[k] = -1; else { map[k] = X.length; X.push(p); } }); M.X.length = 0; X.forEach((p) => M.X.push(p));
      M.obs = M.obs.filter((o) => { o.k = map[o.k] < 0 && ke != null ? map[ke] : map[o.k]; return o.k >= 0; });
    }
    function lepas() { const n = new Int32Array(M.X.length); for (const o of M.obs) n[o.k]++; return n; }

    tambah(ref); assign([ref]); rapikan(M, cams, 20, 25); assign([ref]);
    // 4. tambah frame satu per satu lewat sambungan terkuat
    let sejak = 0;
    for (;;) {
      let b = null;
      for (const e of E) { const ia = !!M.H[e.a], ib = !!M.H[e.b]; if (ia === ib || e.gagal) continue; const v = e.n * (e.b - e.a <= 3 ? 1 : 0.7); if (!b || v > b.v) b = { e, v, dari: ia ? e.a : e.b, ke: ia ? e.b : e.a }; }
      if (!b) break;
      const { e, dari, ke } = b; M.H[ke] = unit(mul(ke === e.b ? e.H : inv(e.H), M.H[dari]));
      { const [x, y] = ap(inv(M.H[ke]), 0, 0); if (ap(M.H[ke], x, y)[2] < 0) M.H[ke] = M.H[ke].map((v) => -v); }
      assign([ke]); const n = M.obs.filter((o) => o.c === ke).length;
      if (n < Math.min(3, 0.3 * D[ke].length) && D[ke].length >= 4) { M.obs = M.obs.filter((o) => o.c !== ke); M.H[ke] = null; e.gagal = true; continue; }
      cams.push(ke); rapikanSatu(ke); assign([ke]); tambah(ke); assign([ke]); prog('susun', 0.6 * cams.length / N);
      if (++sejak >= Math.max(6, cams.length / 5)) { sejak = 0; rapikan(M, cams, 15, 6); gabung(0.6); assign(cams); }
    }
    function rapikanSatu(c) {                      // hanya kamera c yang bergerak: ikat ke tetangganya lewat titik cocok
      const sub = { H: M.H, X: M.X.map((p) => p.slice()), obs: M.obs.filter((o) => o.c === c).map((o) => ({ ...o, w: o.w * 0.7 })), tie: [] };
      if (sub.obs.length >= 5) { const H0 = M.H[c]; rapikan({ ...sub, X: sub.X }, [c], 15, 4, {}); const a = ap(inv(H0), 0, 0), p = ap(M.H[c], a[0], a[1]); if (!(Math.hypot(p[0], p[1]) < 0.12)) M.H[c] = H0; }
    }
    log('tersusun', cams.length, 'dari', N, 'pipa', M.X.length);
    if (cams.length < 2 && N > 3) return { error: 'gerak' };

    // 5. rapikan, buang kembaran, cari pipa yang belum masuk, ulangi
    const RT = 8;
    for (let it = 0; it < RT; it++) {
      prog('susun', 0.6 + 0.4 * it / RT);
      rapikan(M, cams, it < 3 ? 20 : 8, it < 3 ? 10 : 8); gabung(it < 4 ? 0.6 : 0.85); assign(cams);
      if (it < RT - 1) {
        let U = []; for (const c of cams) U = U.concat(calon(c, CFG.lemah).filter((q) => q.m > 1.45 && q.m < 2.9));
        while (U.length) {
          let bs = -1, bi = 0; U.forEach((a, i) => { let s = 0; for (const b of U) if (Math.hypot(a.x - b.x, a.y - b.y) < 0.55) s += b.s; if (s > bs) { bs = s; bi = i; } });
          const G = U.filter((b) => Math.hypot(U[bi].x - b.x, U[bi].y - b.y) < 0.55); if (new Set(G.map((b) => b.c)).size < 3 || bs < 1) break;
          const p = [median(G.map((b) => b.x)), median(G.map((b) => b.y))]; M.X.push(p); U = U.filter((b) => Math.hypot(p[0] - b.x, p[1] - b.y) > 1.45);
        }
        assign(cams);
      }
      const n = lepas(), S = new Set(); n.forEach((v, k) => { if (v < 2) S.add(k); });
      for (let p = 0; p < M.X.length; p++) for (let q = p + 1; q < M.X.length; q++) if (!S.has(p) && !S.has(q) && Math.hypot(M.X[p][0] - M.X[q][0], M.X[p][1] - M.X[q][1]) < 1.25) S.add(n[p] < n[q] ? p : q);
      hapus(S); assign(cams); log('putaran', it, 'pipa', M.X.length, 'pengamatan', M.obs.length);
    }
    { const n = lepas(), min = Math.min(CFG.minLihat, Math.max(1, cams.length >> 2)), S = new Set(); n.forEach((v, k) => { if (v < min) S.add(k); }); hapus(S); }

    // 6. pilih blok: kelompok pipa yang saling menempel
    const grup = kelompok(M.X); let pilih = 0;
    if (opt.titik) { const t = opt.titik, f = frames[t.f], h = M.H[t.f]; if (h) { const s = Math.max(f.w, f.h) / 2, p = ap(inv(h), (t.x - f.w / 2) / s, (t.y - f.h / 2) / s); let m = 1.3; M.X.forEach((q, k) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < m) { m = d; pilih = grup.findIndex((a) => a.indexOf(k) >= 0); } }); } }
    const buang = new Set(); grup.forEach((a, i) => { if (i !== pilih) a.forEach((k) => buang.add(k)); }); log('blok', grup.map((a) => a.length).join(' '), 'dipilih', pilih); hapus(buang);
    ratakan(M);
    prog('susun', 1);
    return { M, cams: cams.slice().sort((a, b) => a - b), D, lain: buang.size };
  }

  /* Putar bidang supaya baris pipa mendatar (kamera sering agak miring). */
  function ratakan(M) {
    const A = []; M.X.forEach((p, i) => M.X.forEach((q, j) => { const dx = q[0] - p[0], dy = q[1] - p[1]; if (i !== j && dx > 0 && Math.hypot(dx, dy) < 2.5 && Math.abs(dy) < 0.45 * dx) A.push(Math.atan2(dy, dx)); }));
    if (A.length < 4) return;
    const a = median(A), c = Math.cos(a), s = Math.sin(a), Q = Float64Array.from([c, -s, 0, s, c, 0, 0, 0, 1]);      // bidang baru -> bidang lama
    M.X.forEach((p) => { const x = c * p[0] + s * p[1], y = -s * p[0] + c * p[1]; p[0] = x; p[1] = y; });
    M.H.forEach((h, i) => { if (h) M.H[i] = mul(h, Q); });
  }

  function kelompok(X) {
    const seen = new Uint8Array(X.length), out = [];
    for (let i = 0; i < X.length; i++) { if (seen[i]) continue; const a = [i]; seen[i] = 1; for (let q = 0; q < a.length; q++) for (let j = 0; j < X.length; j++) if (!seen[j] && Math.hypot(X[j][0] - X[a[q]][0], X[j][1] - X[a[q]][1]) < CFG.sambung) { seen[j] = 1; a.push(j); } out.push(a); }
    return out.sort((a, b) => b.length - a.length);
  }

  /* ---------- gambar peta tampak depan ---------- */

  /* frames[i].rgb (3 byte per piksel) boleh kosong untuk sebagian frame.
     cara 'isi'  : tiap petak diambil dari frame terbaiknya (untuk mencari pipa yang terlewat)
     cara 'akhir': tiap pipa diambil utuh dari satu frame terbaiknya (untuk ditampilkan) */
  function lukis(R, frames, cara, maxW) {
    const { M, cams } = R, X = M.X, box = new Float64Array(4), pad = 1.6;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of X) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad; if (cara === 'isi') { x0 -= 1.6; x1 += 1.6; y0 -= 1.6; y1 += 1.6; }
    const sc = Math.min(46, maxW / (x1 - x0), maxW / (y1 - y0)), W = Math.max(8, Math.round((x1 - x0) * sc)), Hh = Math.max(8, Math.round((y1 - y0) * sc)), out = new Uint8ClampedArray(W * Hh * 4);
    const C = cams.filter((c) => frames[c].rgb).map((c) => { const f = frames[c], h = M.H[c]; return { c, f, h, s: Math.max(f.w, f.h) / 2, ax: f.w / Math.max(f.w, f.h), ay: f.h / Math.max(f.w, f.h), d: Math.abs(h[0] * (h[4] * h[8] - h[5] * h[7]) - h[1] * (h[3] * h[8] - h[5] * h[6]) + h[2] * (h[3] * h[7] - h[4] * h[6])) }; });
    const nilai = (k, x, y) => { const [u, v, z] = ap(k.h, x, y); if (z <= 1e-3) return 0; const e = 1 - Math.max(Math.abs(u) / k.ax, Math.abs(v) / k.ay); if (e <= 0.01) return 0; return Math.sqrt(e) * Math.sqrt(Math.min(k.d / (z * z * z) * 40, 6)); };
    const B = 8, bw = Math.ceil(W / B), bh = Math.ceil(Hh / B), best = new Int32Array(bw * bh).fill(-1);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) { let m = 0; const x = x0 + (i + 0.5) * B / sc, y = y0 + (j + 0.5) * B / sc; C.forEach((k, q) => { const v = nilai(k, x, y); if (v > m) { m = v; best[j * bw + i] = q; } }); }
    // frame terbaik per pipa, plus geseran kecil supaya lingkarannya pas dengan kotak yang terdeteksi
    const PF = [];
    if (cara === 'akhir') {
      const ob = X.map(() => []); for (const o of M.obs) ob[o.k].push(o);
      X.forEach((p, k) => {
        let b = null;
        for (const o of ob[k]) { const q = C.findIndex((a) => a.c === o.c); if (q < 0) continue; const w = o.b[2] - o.b[0], h = o.b[3] - o.b[1], v = Math.min(w, h) * Math.sqrt(Math.min(w, h) / Math.max(w, h)) * Math.min(1, 0.4 + 0.6 * o.w * o.w) * (nilai(C[q], p[0], p[1]) > 0 ? 1 : 0); if (!b || v > b.v) b = { v, q, o }; }
        if (b && b.v > 0 && bbox(C[b.q].h, p[0], p[1], box, 0) > 0) {
          const o = b.o.b, sx = Math.max(0.85, Math.min(1.18, (o[2] - o[0]) / (box[2] - box[0]))), sy = Math.max(0.85, Math.min(1.18, (o[3] - o[1]) / (box[3] - box[1])));
          PF[k] = { q: b.q, sx, sy, tx: (o[0] + o[2]) / 2 - sx * (box[0] + box[2]) / 2, ty: (o[1] + o[3]) / 2 - sy * (box[1] + box[3]) / 2 };
        }
      });
    }
    // pipa terdekat per petak dipercepat dengan daftar kandidat
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const cx = x0 + (i + 0.5) * B / sc, cy = y0 + (j + 0.5) * B / sc, near = [], q0 = best[j * bw + i];
      if (cara === 'akhir') X.forEach((p, k) => { if (PF[k] && Math.hypot(p[0] - cx, p[1] - cy) < 1.5 + B / sc) near.push(k); });
      for (let py = j * B; py < Math.min(Hh, (j + 1) * B); py++) for (let px = i * B; px < Math.min(W, (i + 1) * B); px++) {
        const x = x0 + (px + 0.5) / sc, y = y0 + (py + 0.5) / sc, t = 4 * (py * W + px); let bk = -1, bd = 1.5;
        for (const k of near) { const d = Math.hypot(X[k][0] - x, X[k][1] - y); if (d < bd) { bd = d; bk = k; } }
        out[t + 3] = 255; const pf = bk >= 0 ? PF[bk] : null, k = pf ? C[pf.q] : q0 >= 0 ? C[q0] : null; if (!k) { out[t] = out[t + 1] = out[t + 2] = 42; continue; }
        let [u, v] = ap(k.h, x, y); if (pf) { u = u * pf.sx + pf.tx; v = v * pf.sy + pf.ty; }
        const X_ = u * k.s + k.f.w / 2 - 0.5, Y_ = v * k.s + k.f.h / 2 - 0.5, xi = Math.floor(X_), yi = Math.floor(Y_);
        if (xi < 0 || yi < 0 || xi >= k.f.w - 1 || yi >= k.f.h - 1) { out[t] = out[t + 1] = out[t + 2] = 42; continue; }
        const fx = X_ - xi, fy = Y_ - yi, r = k.f.rgb, a = 3 * (yi * k.f.w + xi), b = a + 3 * k.f.w;
        for (let c = 0; c < 3; c++) out[t + c] = (r[a + c] * (1 - fx) + r[a + 3 + c] * fx) * (1 - fy) + (r[b + c] * (1 - fx) + r[b + 3 + c] * fx) * fy;
      }
    }
    return { data: out, W, H: Hh, sc, x0, y0 };
  }

  /* Pipa yang terlihat di peta tapi belum bernomor. kotak: hasil model pada gambar peta (piksel peta). */
  function isi(R, L, kotak) {
    const X = R.M.X, baru = [], n0 = X.length;
    for (const b of kotak.slice().sort((p, q) => q[4] - p[4])) {
      if (b[4] < CFG.yakin) continue;
      const x = L.x0 + (b[0] + b[2]) / 2 / L.sc, y = L.y0 + (b[1] + b[3]) / 2 / L.sc, r = Math.max(b[2] - b[0], b[3] - b[1]) / 2 / L.sc;
      if (r < 0.62 || r > 1.45) continue;
      const d = X.map((p) => Math.hypot(p[0] - x, p[1] - y)).sort((p, q) => p - q);
      if (d[0] < 1.05 || d[1] > 3.4) continue;
      // harus tampak utuh di sedikitnya satu frame
      X.push([x, y]); baru.push([x, y]);
    }
    return { baru: baru.length, n0 };
  }

  /* Kotak tiap pipa di tiap frame (piksel frame), nomor, dan saat pertama kali cukup dekat. */
  function hasil(R, frames) {
    const { M, cams } = R, X = M.X, np = X.length, box = new Float64Array(4), nf = frames.length, K = new Float32Array(nf * np * 4).fill(NaN), dz = new Map();
    const ada = new Map(); for (const o of M.obs) ada.set(o.c * np + o.k, o);
    // selisih kotak terdeteksi terhadap proyeksi, dihaluskan terhadap waktu
    for (const [key, o] of ada) { bbox(M.H[o.c], X[o.k][0], X[o.k][1], box, 0); const w = box[2] - box[0], h = box[3] - box[1]; dz.set(key, [(o.b[0] - box[0]) / w, (o.b[1] - box[1]) / h, (o.b[2] - box[2]) / w, (o.b[3] - box[3]) / h]); }
    const lahir = new Int32Array(np).fill(-1), cad = X.map(() => [0, -1]);
    for (const c of cams) {
      const f = frames[c], s = Math.max(f.w, f.h) / 2;
      for (let k = 0; k < np; k++) {
        if (bbox(M.H[c], X[k][0], X[k][1], box, 0) <= 0) continue;
        const w = box[2] - box[0], h = box[3] - box[1], z = [0, 0, 0, 0]; let sw = 0.4;
        for (let q = -3; q <= 3; q++) { const d = dz.get((c + q) * np + k); if (!d) continue; const e = Math.exp(-0.5 * q * q / 1.2); sw += e; for (let i = 0; i < 4; i++) z[i] += e * d[i]; }
        const b = [box[0] + z[0] / sw * w, box[1] + z[1] / sw * h, box[2] + z[2] / sw * w, box[3] + z[3] / sw * h], p = 4 * (c * np + k);
        const bw = b[2] - b[0], bh = b[3] - b[1], ax = f.w / 2 / s, ay = f.h / 2 / s, vis = Math.max(0, Math.min(ax, b[2]) - Math.max(-ax, b[0])) * Math.max(0, Math.min(ay, b[3]) - Math.max(-ay, b[1])) / (bw * bh);
        if (!(vis > 0.45) || bh < 0.09 || bw > 4 || bh > 4) continue;
        for (let i = 0; i < 4; i += 2) { K[p + i] = b[i] * s + f.w / 2; K[p + i + 1] = b[i + 1] * s + f.h / 2; }
        if (lahir[k] < 0 && vis > 0.98 && bh >= 0.29 && bw >= 0.12) lahir[k] = c;
        const v = vis * Math.min(bh, 0.3); if (v > cad[k][0]) cad[k] = [v, c];
      }
    }
    for (let k = 0; k < np; k++) if (lahir[k] < 0) lahir[k] = cad[k][1];
    return { kotak: K, lahir, np };
  }

  /* Nomor dibaca per baris, dari atas ke bawah lalu kiri ke kanan, supaya mudah dicocokkan di lapangan. */
  function urutBaris(X) {
    const id = X.map((_, k) => k).sort((a, b) => X[a][1] - X[b][1]), baris = [], sisa = new Set(id);
    while (sisa.size) {
      const a = id.find((k) => sisa.has(k)), row = [a]; sisa.delete(a);
      for (const dir of [1, -1]) {                       // ikuti tetangga ke kanan lalu ke kiri supaya baris yang agak miring tetap satu baris
        let c = a;
        for (;;) { let b = -1, bd = 1e9; for (const k of sisa) { const dx = (X[k][0] - X[c][0]) * dir, dy = Math.abs(X[k][1] - X[c][1]); if (dx > 0.9 && dx < 3.6 && dy < 0.75 && dx + 2 * dy < bd) { bd = dx + 2 * dy; b = k; } } if (b < 0) break; row.push(b); sisa.delete(b); c = b; }
      }
      row.sort((p, q) => X[p][0] - X[q][0]); baris.push(row);
    }
    baris.sort((p, q) => median(p.map((k) => X[k][1])) - median(q.map((k) => X[k][1])));
    return baris;
  }

  g.Peta = { CFG, lukis, isi, hasil, urutBaris, susun, kelompok, sift, match, ransac, bbox, inv, mul, ap, median, rapikan, iou };
  if (typeof module !== 'undefined') module.exports = g.Peta;

  /* ---------- pintu masuk Web Worker ---------- */
  if (typeof WorkerGlobalScope !== 'undefined' && g instanceof WorkerGlobalScope) {
    let R = null, F = null, L = null;
    const kirim = (L) => ({ data: L.data.buffer, W: L.W, H: L.H, sc: L.sc, x0: L.x0, y0: L.y0 });
    g.onmessage = (ev) => {
      const m = ev.data;
      try {
        if (m.jenis === 'susun') {
          F = m.frames; if (m.yakin) CFG.yakin = m.yakin;
          R = susun(F, { titik: m.titik, onProgress: (tahap, f) => g.postMessage({ jenis: 'maju', tahap, f }) });
          if (R.error || !R.M.X.length) { g.postMessage({ jenis: 'gagal', kode: R.error || 'sedikit' }); return; }
          L = lukis(R, F, 'isi', 1500); const k = kirim(L); g.postMessage({ jenis: 'peta', peta: k }, [k.data]);
        } else if (m.jenis === 'isi') {
          isi(R, L, m.kotak);
          const A = lukis(R, F, 'akhir', 1500), h = hasil(R, F), baris = urutBaris(R.M.X), no = new Int32Array(R.M.X.length); let n = 0;
          baris.forEach((b) => b.forEach((k) => { no[k] = ++n; }));
          const k = kirim(A);
          g.postMessage({ jenis: 'hasil', peta: k, pipa: R.M.X.map((p, i) => ({ x: (p[0] - A.x0) * A.sc, y: (p[1] - A.y0) * A.sc, r: A.sc * 0.96, no: no[i], lahir: h.lahir[i], id: i })),
            kotak: h.kotak.buffer, np: h.np, baris: baris.map((b) => b.length), lain: R.lain, kamera: R.cams.length }, [k.data, h.kotak.buffer]);
        }
      } catch (e) { g.postMessage({ jenis: 'gagal', kode: 'galat', pesan: String(e && e.message || e) }); }
    };
  }
})(typeof self !== 'undefined' ? self : globalThis);
