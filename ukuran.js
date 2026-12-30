/* ukuran.js: membagi pipa yang sudah terhitung ke beberapa ukuran (inci) yang ditulis pengguna.
   Foto tidak menunjukkan ukuran sebenarnya, tapi perbandingan antar pipanya bisa diukur: pipa 4 inci
   selalu sekitar 1,9 kali garis tengah pipa 2 inci. Yang dicari adalah satu skala untuk seluruh foto
   (boleh mengecil ke satu arah, untuk foto miring) yang paling cocok dengan semua ukuran tadi. */
(function (root) {
  'use strict';

  // garis tengah luar pipa baja (mm) menurut ukuran nominal, ASME B36.10. Pipa "1 inci" sebenarnya 33,4 mm
  const LUAR = [[0.125, 10.3], [0.25, 13.7], [0.375, 17.1], [0.5, 21.3], [0.75, 26.7], [1, 33.4], [1.25, 42.2], [1.5, 48.3], [2, 60.3], [2.5, 73],
    [3, 88.9], [3.5, 101.6], [4, 114.3], [5, 141.3], [6, 168.3], [8, 219.1], [10, 273], [12, 323.8], [14, 355.6]];
  function luar(inci) {
    if (inci >= 14) return inci * 25.4;
    if (inci <= LUAR[0][0]) return inci / LUAR[0][0] * LUAR[0][1];
    let i = 1; while (LUAR[i][0] < inci) i++;
    const [a, p] = LUAR[i - 1], [b, q] = LUAR[i];
    return p + (q - p) * (inci - a) / (b - a);
  }

  /* ---------- membaca tulisan pengguna ---------- */

  const PECAHAN = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
  /* "1, 2, 3 dan 4 inch", "1 1/2; 2", "1½ 2", "1.5 2 3". Koma tanpa spasi dibaca pemisah ("1,2,3"),
     kecuali ada pemisah lain di tulisan yang sama: "1,5 2 3" atau "1,5; 2" berarti satu setengah. */
  function baca(teks) {
    let t = ' ' + String(teks || '').toLowerCase().replace(/inches|inch|inci|in\b|["″”]/g, ' ').replace(/\bdan\b|&|\+/g, ' ; ') + ' ';
    t = t.replace(/(\d*)\s*([¼½¾⅛⅜⅝⅞])/g, (m, a, b) => ' ' + (+(a || 0) + PECAHAN[b]) + ' ');
    t = t.replace(/(?:(\d+)[ -]+)?(\d+)\s*\/\s*(\d+)/g, (m, a, b, c) => +c ? ' ' + (+(a || 0) + b / c) + ' ' : ' ');
    const lain = /[;\n]|,\s|\d\s+\d/.test(t.trim());
    t = lain ? t.replace(/(\d),(\d)/g, '$1.$2') : t.replace(/,/g, ' ');
    const n = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((v) => v > 0 && v <= 100);
    return [...new Set(n)].sort((a, b) => a - b);
  }
  // 1.5 -> "1½", 2 -> "2"
  function tulis(v) {
    const b = Math.floor(v), s = v - b, k = Object.keys(PECAHAN).find((q) => Math.abs(PECAHAN[q] - s) < 1e-6);
    return s < 1e-6 ? String(b) : k ? (b || '') + k : String(+v.toFixed(3)).replace('.', ',');
  }

  /* ---------- membagi ---------- */

  const AWAL = 260;                                // pipa yang dipakai saat mencari skala awal, supaya ribuan pipa tetap cepat

  /* Seberapa miring fotonya, dari pipa yang bersebelahan saja: d ~ 1 + b u + c v. Pipa sebelah biasanya
     berukuran sama; yang berbeda (campuran, atau batas dua blok) selisihnya besar dan diabaikan. */
  function kemiringan(Q) {
    const n = Q.length, urut = Q.map((_, i) => i).sort((a, b) => Q[a].u - Q[b].u), pas = [];
    for (let a = 0; a < n; a++) {
      const p = Q[urut[a]], dekat = [];
      for (let b = a + 1; b < n; b++) {
        const q = Q[urut[b]], batas = dekat.length < 4 ? Infinity : dekat[3].j; if (q.u - p.u > batas) break;
        const j = Math.hypot(q.u - p.u, q.v - p.v); if (j < 0.35 * (p.k + q.k) || j >= batas) continue;      // pipa di dalam pipa bukan tetangga
        dekat.push({ j, q }); dekat.sort((x, y) => x.j - y.j); if (dekat.length > 4) dekat.pop();
      }
      for (const { q } of dekat) pas.push([p, q, q.l - p.l]);
    }
    let b = 0, c = 0, galat = 1;
    for (let it = 0; it < 24; it++) {
      const lebar = Math.max(0.05, 0.2 * Math.pow(0.85, it)); let A = 1e-6, B = 0, C = 1e-6, p = 0, q = 0, ss = 0, sw = 0;
      for (const [i, j, dl] of pas) {
        const si = Math.max(0.1, 1 + b * i.u + c * i.v), sj = Math.max(0.1, 1 + b * j.u + c * j.v), e = dl - Math.log(sj / si), w = 1 / Math.pow(1 + (e / lebar) ** 2, 2);
        const gu = j.u / sj - i.u / si, gv = j.v / sj - i.v / si;
        A += w * gu * gu; B += w * gu * gv; C += w * gv * gv; p += w * gu * e; q += w * gv * e; ss += w * e * e; sw += w;
      }
      const D = A * C - B * B; if (!(D > 1e-14)) break;
      b += (C * p - B * q) / D; c += (A * q - B * p) / D;
      const m = Math.hypot(b, c); if (m > 0.85) { b *= 0.85 / m; c *= 0.85 / m; }
      galat = Math.sqrt(ss / Math.max(1, sw) * Math.max(A, C) / D);
    }
    return { b, c, galat: Math.max(0.05, galat * 1.5) };
  }

  /* P: [{ x, y, d }] dengan d garis tengah di foto; inci: ukuran terurut dari kecil. Hasil: ukuran = indeks ukuran tiap pipa,
     ragu = bagian pipa (0..1) yang pembagiannya tidak meyakinkan. */
  function bagi(P, inci) {
    const n = P.length, K = inci.length, D = inci.map(luar), L = D.map(Math.log);
    if (!n || K < 2) return { ukuran: P.map(() => 0), ragu: 0, sebar: 0 };
    const X = P.map((p) => p.x), Y = P.map((p) => p.y), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), S = Math.max(x1 - x0, y1 - y0, 1) / 2;
    const Q = P.map((p) => ({ u: (p.x - (x0 + x1) / 2) / S, v: (p.y - (y0 + y1) / 2) / S, d: p.d, l: Math.log(p.d), k: p.d / 2 / S })), M = kemiringan(Q);

    /* Satu kali pencocokan (EM) mulai dari skala w. Kemiringannya dijaga dekat dengan yang terukur dari pipa sebelah.
       Pengukuran yang meleset jauh tidak ikut menarik skala (kelompok "lain"). */
    function cocokkan(data, w, kali) {
      const m = data.length, R = new Float64Array(m * K), pi = new Array(K).fill(1 / K); let sg = 0.12, nilai = -Infinity;
      for (let it = 0; it < kali; it++) {
        nilai = 0; const jum = new Array(K).fill(0), k2 = 1 / (2 * sg * sg); let ss = 0, sw = 0;
        for (let i = 0; i < m; i++) {
          const q = data[i], sk = w[0] + w[1] * q.u + w[2] * q.v; if (!(sk > 1e-9)) return null;
          const ls = Math.log(sk); let tot = 0.02 * 0.4;
          for (let k = 0; k < K; k++) { const e = q.l - ls - L[k]; tot += R[i * K + k] = Math.exp(-e * e * k2) / (sg * 2.5066 * K); }
          nilai += Math.log(tot);
          for (let k = 0; k < K; k++) { const r = R[i * K + k] /= tot, e = q.l - ls - L[k]; jum[k] += r; ss += r * e * e; sw += r; }
        }
        for (let k = 0; k < K; k++) pi[k] = (jum[k] + 0.5) / (m + 0.5 * K);
        sg = Math.min(0.12, Math.max(0.025, Math.sqrt(ss / Math.max(1, sw))));
        const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [0, 0, 0];
        for (let i = 0; i < m; i++) {
          const q = data[i], g = [1, q.u, q.v], sk = w[0] + w[1] * q.u + w[2] * q.v, bb = 1 / (sk * sk);
          for (let k = 0; k < K; k++) {
            const r = R[i * K + k] * bb, t = q.d / D[k]; if (r < 1e-12) continue;
            for (let a = 0; a < 3; a++) { B[a] += r * g[a] * t; for (let b = 0; b < 3; b++) A[a][b] += r * g[a] * g[b]; }
          }
        }
        const lam = Math.pow(sg / M.galat, 2) / (w[0] * w[0]);
        A[1][1] += lam; A[2][2] += lam; B[1] += lam * M.b * w[0]; B[2] += lam * M.c * w[0];
        if (!(w = selesaikan(A, B))) return null;
      }
      // semua ukuran disebut pengguna, jadi skala yang membuat salah satunya kosong kurang mungkin
      const kosong = pi.filter((p) => p * m < 1.2).length, tilt = Math.hypot(w[1] / w[0] - M.b, w[2] / w[0] - M.c) / M.galat;
      return { w, sg, pi, nilai: nilai - kosong * (3 + 0.05 * m) - tilt * tilt / 2 };
    }

    const contoh = n > AWAL ? Q.filter((q, i) => Math.floor(i * AWAL / n) !== Math.floor((i - 1) * AWAL / n)) : Q;
    const ur = contoh.map((q) => q.d).sort((a, b) => a - b), per = (f) => ur[Math.min(ur.length - 1, Math.floor(ur.length * f))];
    const calon = [], mulai = [];
    for (const f of [0.02, 0.2, 0.5, 0.8, 0.98]) for (let k = 0; k < K; k++) mulai.push(per(f) / D[k]);
    mulai.push(Math.sqrt(per(0.03) / D[0] * per(0.97) / D[K - 1]));
    const beda = mulai.sort((a, b) => a - b).filter((s, i, A) => !i || s > A[i - 1] * 1.03);
    for (const s of beda) { const h = cocokkan(contoh, [s, s * M.b, s * M.c], 12); if (h) calon.push(h); }
    calon.sort((a, b) => b.nilai - a.nilai);
    let baik = null;
    for (const c of calon.slice(0, 8)) { const h = cocokkan(Q, c.w, 30); if (h && (!baik || h.nilai > baik.nilai)) baik = h; }
    if (!baik) return { ukuran: P.map(() => 0), ragu: 0, sebar: 0 };
    const { w, sg, pi } = baik; let ragu = 0;
    const ukuran = Q.map((q) => {
      const ls = Math.log(Math.max(1e-9, w[0] + w[1] * q.u + w[2] * q.v)); let bk = 0, bn = -Infinity, bd = -Infinity, em = Infinity;
      for (let k = 0; k < K; k++) {
        const e = (q.l - ls - L[k]) / sg, s = Math.log(pi[k]) * 0.5 - e * e / 2; em = Math.min(em, Math.abs(e));
        if (s > bn) { bd = bn; bn = s; bk = k; } else if (s > bd) bd = s;
      }
      if (bn - bd < 2 || em > 3.5) ragu++;           // hampir sama cocok dengan ukuran lain, atau tidak cocok dengan semuanya
      return bk;
    });
    return { ukuran, ragu: ragu / n, sebar: sg, skala: w, miring: M };
  }

  function selesaikan(A, B) {                      // aturan Cramer 3 x 3
    const d = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const D0 = d(A[0], A[1], A[2]); if (!(Math.abs(D0) > 1e-30)) return null;
    const ganti = (k) => A.map((r, i) => r.map((v, j) => (j === k ? B[i] : v)));
    return [0, 1, 2].map((k) => { const M = ganti(k); return d(M[0], M[1], M[2]) / D0; });
  }

  const api = { bagi, baca, tulis, luar };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.PipaUkuran = api;
})(typeof self !== 'undefined' ? self : this);
